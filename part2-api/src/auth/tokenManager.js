// src/auth/tokenManager.js
// OAuth 2.0 client credentials token cache with 24h expiry and 5-min pre-expiry buffer.
//
// Flow:
//   1. If SHOPIFY_ADMIN_ACCESS_TOKEN env var is set, use it directly (dev shortcut).
//   2. Otherwise POST to Shopify's OAuth token endpoint with client_credentials grant.
//   3. Cache the token in-memory; consider it expired 5 minutes before the actual
//      expiry to guard against clock skew and in-flight requests.
//
// SECURITY: The token is NEVER logged. Only error codes/statuses are logged.
'use strict';

const https = require('https');

const TOKEN_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours
const PRE_EXPIRY_BUFFER_MS = 5 * 60 * 1000;   // 5 minutes

let _cachedToken = null;
let _tokenExpiresAt = 0;

/**
 * Fetch a new access token from Shopify's OAuth endpoint.
 * @returns {Promise<{access_token: string, expires_in?: number}>}
 */
async function fetchNewToken() {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  const clientId = process.env.SHOPIFY_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CLIENT_SECRET;

  if (!domain || !clientId || !clientSecret) {
    throw new Error(
      'Missing required env vars: SHOPIFY_STORE_DOMAIN, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET',
    );
  }

  const body = JSON.stringify({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'client_credentials',
  });

  const url = `https://${domain}/admin/oauth/access_token`;

  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          if (res.statusCode !== 200) {
            // Log status code only — never log response body which may contain secrets
            reject(new Error(`Token endpoint returned HTTP ${res.statusCode}`));
            return;
          }
          try {
            resolve(JSON.parse(data));
          } catch {
            reject(new Error('Failed to parse token response JSON'));
          }
        });
      },
    );
    req.on('error', (err) => reject(new Error(`Token request failed: ${err.message}`)));
    req.write(body);
    req.end();
  });
}

/**
 * Returns a valid access token. Fetches and caches a new one when expired.
 * Falls back to SHOPIFY_ADMIN_ACCESS_TOKEN env var (dev shortcut).
 * NEVER logs the token value.
 * @returns {Promise<string>}
 */
async function getAccessToken() {
  // Dev shortcut: use static admin access token if provided
  if (process.env.SHOPIFY_ADMIN_ACCESS_TOKEN) {
    return process.env.SHOPIFY_ADMIN_ACCESS_TOKEN;
  }

  const now = Date.now();
  if (_cachedToken && now < _tokenExpiresAt - PRE_EXPIRY_BUFFER_MS) {
    return _cachedToken;
  }

  const tokenData = await fetchNewToken();
  _cachedToken = tokenData.access_token;

  // Shopify may return expires_in (seconds); default to 24h
  const expiresInMs = tokenData.expires_in
    ? tokenData.expires_in * 1000
    : TOKEN_EXPIRY_MS;

  _tokenExpiresAt = now + expiresInMs;
  // Log only that a new token was obtained, never the token value
  console.log('[tokenManager] New access token obtained, expires in', Math.round(expiresInMs / 1000), 's');
  return _cachedToken;
}

/** For testing: reset the in-memory cache. */
function _resetCache() {
  _cachedToken = null;
  _tokenExpiresAt = 0;
}

module.exports = { getAccessToken, _resetCache };
