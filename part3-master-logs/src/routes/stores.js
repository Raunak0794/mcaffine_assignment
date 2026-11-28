'use strict';
/**
 * Store management routes (tenant-isolated).
 *
 * POST /api/stores/connect
 *   - Validates { shop_domain, access_token, scopes }
 *   - Encrypts access_token with AES-256-GCM
 *   - Upserts store & grants req.user access in user_store_access
 *   - NEVER returns access_token in response
 *
 * GET /api/stores
 *   - Returns stores accessible to req.user (JOIN user_store_access)
 *   - NEVER returns encrypted_token, iv, tag, or plaintext token
 */

const express = require('express');
const { z } = require('zod');
const { query, getClient } = require('../db/postgres');
const { encryptToken } = require('../services/encryption');

const router = express.Router();

const connectSchema = z.object({
  shop_domain: z
    .string()
    .min(3)
    .regex(/^[a-zA-Z0-9-]+\.myshopify\.com$/, 'shop_domain must be a *.myshopify.com domain'),
  access_token: z.string().min(1, 'access_token is required'),
  scopes: z.string().optional().default(''),
});

router.post('/connect', async (req, res) => {
  const parsed = connectSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: 'Validation failed',
      details: parsed.error.flatten().fieldErrors,
    });
  }

  const { shop_domain, access_token, scopes } = parsed.data;
  const { encrypted_token, encryption_iv, encryption_tag } = encryptToken(access_token);

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const storeRes = await client.query(
      `INSERT INTO stores (shop_domain, encrypted_token, encryption_iv, encryption_tag, scopes, uninstalled_at)
       VALUES ($1, $2, $3, $4, $5, NULL)
       ON CONFLICT (shop_domain)
       DO UPDATE SET
         encrypted_token = EXCLUDED.encrypted_token,
         encryption_iv = EXCLUDED.encryption_iv,
         encryption_tag = EXCLUDED.encryption_tag,
         scopes = EXCLUDED.scopes,
         uninstalled_at = NULL
       RETURNING id, shop_domain, scopes, installed_at, uninstalled_at`,
      [shop_domain, encrypted_token, encryption_iv, encryption_tag, scopes]
    );
    const store = storeRes.rows[0];

    await client.query(
      `INSERT INTO user_store_access (user_id, store_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, store_id) DO NOTHING`,
      [req.user.id, store.id]
    );

    await client.query('COMMIT');
    return res.status(201).json({ store });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[stores] connect error:', err.message);
    return res.status(500).json({ error: 'Failed to connect store' });
  } finally {
    client.release();
  }
});

router.get('/', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT s.id, s.shop_domain, s.scopes, s.installed_at, s.uninstalled_at
       FROM stores s
       JOIN user_store_access usa ON usa.store_id = s.id
       WHERE usa.user_id = $1
       ORDER BY s.installed_at DESC`,
      [req.user.id]
    );
    return res.json({ stores: rows });
  } catch (err) {
    console.error('[stores] list error:', err.message);
    return res.status(500).json({ error: 'Failed to list stores' });
  }
});

module.exports = router;
