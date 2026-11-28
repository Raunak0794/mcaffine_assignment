'use strict';
/**
 * API-key authentication middleware.
 *
 * Accepts:
 *   Authorization: Bearer <api_key>
 *   X-API-Key: <api_key>
 *
 * Flow:
 *   1. Extract key from header.
 *   2. Load all users from DB (bcrypt compare is O(n users) — acceptable for
 *      typical usage; replace with indexed lookup if user count grows > 10k).
 *   3. bcrypt.compare against stored hash.
 *   4. Attach req.user = { id, email } on success.
 *   5. All subsequent queries MUST join user_store_access to enforce tenant
 *      isolation — never query stores/activities without filtering by user_id.
 */

const bcrypt = require('bcryptjs');
const { query } = require('../db/postgres');

/**
 * Extract the raw API key from the request.
 * @param {import('express').Request} req
 * @returns {string|null}
 */
function extractKey(req) {
  const authHeader = req.headers['authorization'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const xApiKey = req.headers['x-api-key'];
  if (xApiKey) return xApiKey.trim();
  return null;
}

/**
 * authMiddleware — attach to any route that requires authentication.
 * @type {import('express').RequestHandler}
 */
async function authMiddleware(req, res, next) {
  const apiKey = extractKey(req);
  if (!apiKey) {
    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Provide Authorization: Bearer <api_key> or X-API-Key header.',
    });
  }

  try {
    // Fetch all users (hash comparison must be done in JS with bcrypt)
    const { rows: users } = await query(
      'SELECT id, email, api_key_hash FROM users'
    );

    let matchedUser = null;
    for (const user of users) {
      const match = await bcrypt.compare(apiKey, user.api_key_hash);
      if (match) {
        matchedUser = user;
        break;
      }
    }

    if (!matchedUser) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Invalid API key.' });
    }

    // Attach user context — routes use this for tenant isolation
    req.user = { id: matchedUser.id, email: matchedUser.email };
    next();
  } catch (err) {
    console.error('[auth] middleware error', err.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

/**
 * Helper used by store & activity routes to verify a store belongs to the
 * authenticated user. Returns the store row or null.
 *
 * IMPORTANT: Every query on stores/activities MUST call this or embed an
 * equivalent JOIN to prevent cross-tenant data leakage.
 *
 * @param {string} userId
 * @param {string} storeDomain
 * @returns {Promise<object|null>}
 */
async function getAuthorisedStore(userId, storeDomain) {
  const { rows } = await query(
    `SELECT s.id, s.shop_domain, s.scopes, s.installed_at, s.uninstalled_at
     FROM stores s
     JOIN user_store_access usa ON usa.store_id = s.id
     WHERE usa.user_id = $1
       AND s.shop_domain = $2`,
    [userId, storeDomain]
  );
  return rows[0] || null;
}

module.exports = { authMiddleware, getAuthorisedStore, extractKey };
