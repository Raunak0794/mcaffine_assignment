'use strict';
/**
 * Shopify Webhook Ingestion Route — POST /api/webhooks/shopify
 *
 * IMPORTANT: Mounted with `express.raw({ type: 'application/json' })` BEFORE
 * `express.json()` so HMAC verification runs against the exact raw body bytes.
 *
 * Flow:
 *   1. Extract headers: X-Shopify-Hmac-Sha256, X-Shopify-Topic,
 *      X-Shopify-Shop-Domain, X-Shopify-Webhook-Id, X-Shopify-Event-Created-At
 *   2. Verify HMAC-SHA256 (base64, timingSafeEqual) using SHOPIFY_CLIENT_SECRET
 *   3. Look up store by shop_domain (if app/uninstalled, mark uninstalled_at)
 *   4. Deduplicate on X-Shopify-Webhook-Id → 200 no-op if already recorded
 *   5. Insert into webhook_deliveries & events_inbox (status='pending')
 *   6. Respond 200 immediately (async processing happens in worker loop)
 */

const crypto = require('crypto');
const express = require('express');
const { query, getClient } = require('../db/postgres');
const { decryptToken } = require('../services/encryption');
const { isSupported } = require('../services/classifier');

const router = express.Router();

const ACCEPTED_TOPICS = new Set([
  'products/create',
  'products/update',
  'products/delete',
  'collections/create',
  'collections/update',
  'collections/delete',
  'discounts/create',
  'discounts/update',
  'discounts/delete',
  'themes/create',
  'themes/update',
  'themes/delete',
  'themes/publish',
  'app/uninstalled',
]);

/**
 * Verify Shopify X-Shopify-Hmac-Sha256 signature against raw request Buffer.
 * @param {Buffer} rawBody
 * @param {string} hmacHeader
 * @param {string} secret
 * @returns {boolean}
 */
function verifyShopifyHmac(rawBody, hmacHeader, secret) {
  if (!rawBody || !hmacHeader || !secret) return false;
  const computed = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64');

  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(String(hmacHeader), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

router.post('/shopify', async (req, res) => {
  const hmacHeader = req.headers['x-shopify-hmac-sha256'];
  const topic = req.headers['x-shopify-topic'];
  const shopDomain = req.headers['x-shopify-shop-domain'];
  const webhookId = req.headers['x-shopify-webhook-id'];
  const triggeredAt = req.headers['x-shopify-event-created-at'] || null;

  const rawBody = Buffer.isBuffer(req.body)
    ? req.body
    : Buffer.from(typeof req.body === 'string' ? req.body : JSON.stringify(req.body || ''));

  const secret = process.env.SHOPIFY_CLIENT_SECRET;
  if (!verifyShopifyHmac(rawBody, hmacHeader, secret)) {
    return res.status(401).json({ error: 'Invalid HMAC signature' });
  }

  if (!topic || !shopDomain || !webhookId) {
    return res.status(400).json({
      error: 'Missing required Shopify headers (X-Shopify-Topic, X-Shopify-Shop-Domain, X-Shopify-Webhook-Id)',
    });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  try {
    // Look up store by shop_domain
    const storeRes = await query(
      'SELECT * FROM stores WHERE shop_domain = $1',
      [shopDomain]
    );
    const store = storeRes.rows[0];
    if (!store) {
      return res.status(404).json({ error: 'Unknown store' });
    }

    // Attempt to decrypt store token (validates key health; never logged)
    if (store.encrypted_token && store.encrypted_token !== 'simulated') {
      try {
        decryptToken(store);
      } catch (err) {
        console.warn('[webhooks] store token decrypt warning:', err.message);
      }
    }

    // Handle app/uninstalled lifecycle webhook immediately
    if (topic === 'app/uninstalled') {
      await query(
        'UPDATE stores SET uninstalled_at = NOW() WHERE id = $1',
        [store.id]
      );
      return res.status(200).json({ status: 'uninstalled' });
    }

    // Check deduplication via X-Shopify-Webhook-Id
    const existing = await query(
      'SELECT id FROM webhook_deliveries WHERE webhook_id = $1',
      [webhookId]
    );
    if (existing.rows.length > 0) {
      return res.status(200).json({ status: 'duplicate', webhook_id: webhookId });
    }

    // Insert delivery & enqueue inbox item atomically
    const client = await getClient();
    try {
      await client.query('BEGIN');

      const safeHeaders = {
        'x-shopify-topic': topic,
        'x-shopify-shop-domain': shopDomain,
        'x-shopify-webhook-id': webhookId,
        'x-shopify-event-created-at': triggeredAt,
        ...(req.headers['x-simulated-event'] ? { 'x-simulated-event': 'true' } : {}),
      };

      const delivRes = await client.query(
        `INSERT INTO webhook_deliveries (webhook_id, store_id, topic, shop_domain, raw_payload, headers, triggered_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (webhook_id) DO NOTHING
         RETURNING id`,
        [
          webhookId,
          store.id,
          topic,
          shopDomain,
          JSON.stringify(payload),
          JSON.stringify(safeHeaders),
          triggeredAt ? new Date(triggeredAt) : null,
        ]
      );

      if (delivRes.rows.length === 0) {
        // Concurrent duplicate race condition
        await client.query('ROLLBACK');
        return res.status(200).json({ status: 'duplicate', webhook_id: webhookId });
      }

      const deliveryId = delivRes.rows[0].id;

      if (ACCEPTED_TOPICS.has(topic) && isSupported(topic)) {
        await client.query(
          `INSERT INTO events_inbox (delivery_id, status) VALUES ($1, 'pending')`,
          [deliveryId]
        );
      }

      await client.query('COMMIT');
      return res.status(200).json({ status: 'accepted', delivery_id: deliveryId });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[webhooks] error:', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
module.exports.verifyShopifyHmac = verifyShopifyHmac;
module.exports.ACCEPTED_TOPICS = ACCEPTED_TOPICS;
