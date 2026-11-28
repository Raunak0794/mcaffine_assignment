'use strict';
/**
 * CI/CD Deployment Pipeline Integration Route
 *
 * POST /api/integrations/deployments
 *   - Verifies HMAC-SHA256 signature (X-Deploy-Signature: sha256=<hex>)
 *     using DEPLOYMENT_WEBHOOK_SECRET
 *   - Accepts: { repo, commit_sha, author, branch, store, theme_id, environment }
 *   - Creates an activity row with:
 *       category = 'theme'
 *       action = 'deployment'
 *       source = 'deployment_pipeline'
 *       actor_type = 'deployment_system'
 *       actor_display = author
 *       attribution_confidence = 'high'
 */

const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const { query, getClient } = require('../db/postgres');

const router = express.Router();

const deploySchema = z.object({
  repo: z.string().min(1),
  commit_sha: z.string().min(4),
  author: z.string().min(1),
  branch: z.string().min(1),
  store: z.string().min(3),
  theme_id: z.union([z.string(), z.number()]).transform(String),
  environment: z.string().optional().default('production'),
});

/**
 * Verify X-Deploy-Signature (hex HMAC-SHA256, optional `sha256=` prefix).
 */
function verifyDeployHmac(rawBody, signatureHeader, secret) {
  if (!rawBody || !signatureHeader || !secret) return false;
  const provided = String(signatureHeader).replace(/^sha256=/i, '').trim();
  const computed = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');

  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

router.post('/deployments', async (req, res) => {
  const sigHeader = req.headers['x-deploy-signature'] || req.headers['x-hub-signature-256'];
  const secret = process.env.DEPLOYMENT_WEBHOOK_SECRET;
  const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}));

  if (!verifyDeployHmac(rawBody, sigHeader, secret)) {
    return res.status(401).json({ error: 'Invalid deployment HMAC signature' });
  }

  const parsed = deploySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten().fieldErrors,
    });
  }

  const { repo, commit_sha, author, branch, store: shopDomain, theme_id, environment } = parsed.data;

  try {
    const storeRes = await query(
      'SELECT id FROM stores WHERE shop_domain = $1',
      [shopDomain]
    );
    const storeRow = storeRes.rows[0];
    if (!storeRow) {
      return res.status(404).json({ error: `Store not found: ${shopDomain}` });
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');

      const actorRes = await client.query(
        `INSERT INTO actors (store_id, actor_type, identifier, display_name, attribution_confidence)
         VALUES ($1, 'deployment_system', $2, $3, 'high')
         RETURNING id`,
        [storeRow.id, `${repo}:${author}`, author]
      );
      const actorId = actorRes.rows[0].id;

      const updatedValues = {
        repo,
        commit_sha,
        author,
        branch,
        theme_id,
        environment,
      };

      const actRes = await client.query(
        `INSERT INTO activities (
          store_id, category, action, resource_type, resource_id, resource_name,
          actor_id, actor_type, actor_display, attribution_confidence,
          source, surface, event_timestamp_utc, changed_fields, updated_values
        ) VALUES (
          $1, 'theme', 'deployment', 'theme', $2, $3,
          $4, 'deployment_system', $5, 'high',
          'deployment_pipeline', 'ci', NOW(), $6, $7
        )
        RETURNING *`,
        [
          storeRow.id,
          theme_id,
          `${repo}@${branch} (${commit_sha.slice(0, 7)})`,
          actorId,
          author,
          ['commit_sha', 'branch', 'environment'],
          JSON.stringify(updatedValues),
        ]
      );

      await client.query('COMMIT');
      return res.status(201).json({ activity: actRes.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[integrations] deployment error:', err.message);
    return res.status(500).json({ error: 'Failed to record deployment activity' });
  }
});

module.exports = router;
module.exports.verifyDeployHmac = verifyDeployHmac;
