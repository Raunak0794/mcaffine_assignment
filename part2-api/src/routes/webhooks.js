// src/routes/webhooks.js
// POST /api/webhooks/products-update
//
// Shopify sends PRODUCTS_UPDATE webhook events here.
// IMPORTANT: This route is mounted AFTER express.raw() in index.js so req.body
// is a Buffer (raw bytes) — required for HMAC verification.
'use strict';

const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const { insertDelivery, findDelivery } = require('../db/sqlite');

const router = express.Router();

// ─── Zod schema for the webhook payload ──────────────────────────────────────

const WebhookPayloadSchema = z.object({
  id: z.number().or(z.string()),
  title: z.string().optional(),
  status: z.string().optional(),
  updated_at: z.string().optional(),
}).passthrough(); // allow extra fields

// ─── HMAC verification helper ────────────────────────────────────────────────

function verifyHmac(rawBody, shopifyHmac) {
  const secret = process.env.SHOPIFY_WEBHOOK_SECRET;
  if (!secret) {
    console.error('[webhook] SHOPIFY_WEBHOOK_SECRET is not set');
    return false;
  }
  const computed = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64');

  // Use timing-safe comparison to prevent timing attacks
  const a = Buffer.from(computed);
  const b = Buffer.from(shopifyHmac || '');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ─── POST /api/webhooks/products-update ──────────────────────────────────────

router.post('/', (req, res) => {
  const rawBody = req.body; // Buffer from express.raw()
  const shopifyHmac = req.headers['x-shopify-hmac-sha256'];
  const webhookId = req.headers['x-shopify-webhook-id'];
  const topic = req.headers['x-shopify-topic'] || 'products/update';
  const shopDomain = req.headers['x-shopify-shop-domain'] || '';

  // ── 1. HMAC verification ────────────────────────────────────────────────
  if (!shopifyHmac || !verifyHmac(rawBody, shopifyHmac)) {
    return res.status(401).json({ error: 'Invalid HMAC signature' });
  }

  // ── 2. Parse JSON body ──────────────────────────────────────────────────
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  // ── 3. Validate payload schema ──────────────────────────────────────────
  const validation = WebhookPayloadSchema.safeParse(payload);
  if (!validation.success) {
    return res.status(400).json({
      error: 'Webhook payload validation failed',
      details: validation.error.errors,
    });
  }

  // ── 4. Idempotency: check for duplicate webhook_id ──────────────────────
  if (webhookId) {
    const existing = findDelivery(webhookId);
    if (existing) {
      // Already processed — acknowledge immediately (Shopify expects 200)
      return res.status(200).json({ received: true, duplicate: true });
    }
  }

  // ── 5. Persist delivery record ──────────────────────────────────────────
  if (webhookId) {
    const inserted = insertDelivery(webhookId, topic, shopDomain, payload);
    if (inserted === null) {
      // Race condition: another concurrent request inserted it first
      return res.status(200).json({ received: true, duplicate: true });
    }
  }

  // ── 6. Acknowledge immediately (Shopify requires < 5s response) ─────────
  res.status(200).json({ received: true });

  // ── 7. Process asynchronously after responding ──────────────────────────
  setImmediate(() => {
    try {
      const resourceId = payload.id;
      const action = topic.split('/')[1] || 'update';
      console.log(`[webhook] topic=${topic} resource=${resourceId} action=${action} shop=${shopDomain}`);
      // Future: emit to event bus, update local cache, trigger sync, etc.
    } catch (err) {
      console.error('[webhook] Async processing error:', err.message);
    }
  });
});

module.exports = router;
