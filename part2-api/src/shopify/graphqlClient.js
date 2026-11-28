// src/shopify/graphqlClient.js
// Shopify GraphQL Admin API client with:
//   - OAuth token injection via tokenManager
//   - 15-second AbortController timeout
//   - Cost-aware throttling: reads extensions.cost.throttleStatus
//   - Exponential backoff + jitter for network errors, 5xx, 429, THROTTLED
//   - Up to 5 retries, max 32s backoff
//   - Structured error on userErrors
//   - NEVER logs the access token
'use strict';

const https = require('https');
const { getAccessToken } = require('../auth/tokenManager');

const MAX_RETRIES = 5;
const BASE_DELAY_MS = 1000;
const MAX_DELAY_MS = 32000;
const TIMEOUT_MS = 15000;
// If remaining query cost budget falls below this fraction of the max, wait
const COST_THRESHOLD_FRACTION = 0.2;

/**
 * Perform an HTTPS POST using Node's native https module (compatible with nock & AbortController).
 * @param {string} url
 * @param {object} headers
 * @param {string} body
 * @param {AbortSignal} signal
 * @returns {Promise<{status: number, ok: boolean, json: () => Promise<any>}>}
 */
function httpsPost(url, headers, body, signal) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Length': Buffer.byteLength(body),
        },
        signal,
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => {
          const status = res.statusCode || 0;
          resolve({
            status,
            ok: status >= 200 && status < 300,
            json: async () => JSON.parse(data),
          });
        });
      },
    );
    req.on('error', (err) => reject(err));
    req.write(body);
    req.end();
  });
}

/**
 * Sleep for `ms` milliseconds.
 * @param {number} ms
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Compute exponential backoff delay with ±20% jitter.
 * @param {number} attempt  0-indexed retry attempt
 * @returns {number} milliseconds to wait
 */
function backoffDelay(attempt) {
  const exp = Math.min(BASE_DELAY_MS * Math.pow(2, attempt), MAX_DELAY_MS);
  const jitter = exp * 0.2 * (Math.random() - 0.5);
  return Math.round(exp + jitter);
}

/**
 * Execute a Shopify GraphQL query or mutation.
 *
 * @param {string} query      GraphQL query/mutation string
 * @param {object} [variables]  GraphQL variables
 * @returns {Promise<object>}   Parsed `data` from the response
 * @throws On persistent errors, HTTP failures, or userErrors
 */
async function shopifyGraphQL(query, variables = {}) {
  const domain = process.env.SHOPIFY_STORE_DOMAIN;
  const apiVersion = process.env.SHOPIFY_API_VERSION || '2026-10';
  const url = `https://${domain}/admin/api/${apiVersion}/graphql.json`;

  let lastError;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    // Abort controller for 15s timeout
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
      // Get token — NEVER stored in a variable named that leaks to logs
      const token = await getAccessToken();

      const response = await httpsPost(
        url,
        {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': token, // Shopify expects this header
          Authorization: `Bearer ${token}`,
        },
        JSON.stringify({ query, variables }),
        controller.signal,
      );

      clearTimeout(timeoutId);

      // ---- HTTP-level retryable errors ----
      if (response.status === 429 || response.status >= 500) {
        const delay = backoffDelay(attempt);
        console.warn(`[graphql] HTTP ${response.status}, retry ${attempt + 1}/${MAX_RETRIES} in ${delay}ms`);
        lastError = new Error(`HTTP ${response.status}`);
        if (attempt < MAX_RETRIES) {
          await sleep(delay);
          continue;
        }
        throw lastError;
      }

      if (!response.ok) {
        throw new Error(`Shopify GraphQL HTTP error: ${response.status}`);
      }

      const json = await response.json();

      // ---- Cost throttle check ----
      const throttle = json?.extensions?.cost?.throttleStatus;
      if (throttle) {
        const { currentlyAvailable, maximumAvailable, restoreRate } = throttle;
        const threshold = (maximumAvailable || 1000) * COST_THRESHOLD_FRACTION;
        if (currentlyAvailable < threshold) {
          // Calculate how long to wait to restore enough budget
          const deficit = threshold - currentlyAvailable;
          const waitMs = Math.ceil((deficit / restoreRate) * 1000) + 500;
          console.warn(`[graphql] Cost budget low (${currentlyAvailable}/${maximumAvailable}), waiting ${waitMs}ms`);
          await sleep(waitMs);
        }
      }

      // ---- Top-level THROTTLED error ----
      const errors = json?.errors;
      if (Array.isArray(errors) && errors.length > 0) {
        const throttledErr = errors.find(
          (e) => e?.extensions?.code === 'THROTTLED',
        );
        if (throttledErr) {
          const delay = backoffDelay(attempt);
          console.warn(`[graphql] THROTTLED, retry ${attempt + 1}/${MAX_RETRIES} in ${delay}ms`);
          lastError = new Error('Shopify API throttled');
          if (attempt < MAX_RETRIES) {
            await sleep(delay);
            continue;
          }
          throw lastError;
        }

        // Check requestedQueryCost > currentlyAvailable (cost exceeded)
        const requested = json?.extensions?.cost?.requestedQueryCost;
        const available = json?.extensions?.cost?.throttleStatus?.currentlyAvailable;
        if (requested && available !== undefined && requested > available) {
          const restoreRt = json?.extensions?.cost?.throttleStatus?.restoreRate || 50;
          const waitMs = Math.ceil(((requested - available) / restoreRt) * 1000) + 500;
          console.warn(`[graphql] Cost exceeded (${requested} > ${available}), waiting ${waitMs}ms`);
          lastError = new Error('Query cost exceeded available budget');
          if (attempt < MAX_RETRIES) {
            await sleep(waitMs);
            continue;
          }
          throw lastError;
        }

        // Other non-throttled GraphQL errors
        const errorMsg = errors.map((e) => e.message).join('; ');
        throw Object.assign(new Error(`GraphQL errors: ${errorMsg}`), { graphqlErrors: errors });
      }

      // ---- userErrors check ----
      const data = json?.data;
      if (data) {
        for (const key of Object.keys(data)) {
          const field = data[key];
          if (field && Array.isArray(field.userErrors) && field.userErrors.length > 0) {
            const err = new Error(`Shopify userErrors in ${key}`);
            err.status = 422;
            err.details = field.userErrors;
            throw err;
          }
        }
      }

      return data;
    } catch (err) {
      clearTimeout(timeoutId);

      // AbortController timeout
      if (err.name === 'AbortError') {
        lastError = new Error('Shopify GraphQL request timed out after 15s');
        console.warn(`[graphql] Timeout, retry ${attempt + 1}/${MAX_RETRIES}`);
        if (attempt < MAX_RETRIES) {
          await sleep(backoffDelay(attempt));
          continue;
        }
        throw lastError;
      }

      // Network errors (fetch failed)
      if (err.code === 'ECONNRESET' || err.code === 'ENOTFOUND' || err.message?.includes('fetch failed')) {
        lastError = err;
        console.warn(`[graphql] Network error: ${err.message}, retry ${attempt + 1}/${MAX_RETRIES}`);
        if (attempt < MAX_RETRIES) {
          await sleep(backoffDelay(attempt));
          continue;
        }
        throw lastError;
      }

      // All other errors (userErrors, auth failures, etc.) are not retried
      throw err;
    }
  }

  throw lastError || new Error('GraphQL request failed after max retries');
}

module.exports = { shopifyGraphQL };
