'use strict';
/**
 * Actor Enricher — Shopify Admin GraphQL Events API (2026-10)
 *
 * ============================================================================
 * IMPORTANT API LIMITATION (Documented Honestly):
 * ============================================================================
 * Shopify's Admin GraphQL `events` query ONLY exposes boolean attribution
 * flags (`attributeToApp`, `attributeToUser`) and `appTitle`. It does NOT
 * expose the individual staff member's name, email, or Shopify user ID for
 * catalog/theme changes via webhooks or the Events API.
 *
 * Therefore:
 *   - If `attributeToApp === true`:
 *       actor_type = 'app'
 *       actor_display = appTitle || 'Unknown App'
 *       attribution_confidence = 'medium'
 *   - If `attributeToUser === true`:
 *       actor_type = 'staff_user'
 *       actor_display = 'Staff (name unavailable — API does not expose)'
 *       attribution_confidence = 'low'
 *   - Otherwise (or if the Events API call fails / store is offline):
 *       actor_type = 'unknown'
 *       actor_display = 'Unknown / not supplied by event source'
 *       attribution_confidence = 'none'
 *
 * Additionally, Shopify creates Event records asynchronously after a mutation,
 * so we wait 2 seconds before querying and retry up to 2 times if needed.
 * ============================================================================
 */

const { decryptToken } = require('./encryption');

const API_VERSION = '2026-10';
const EVENT_DELAY_MS = 2000;

const EVENTS_QUERY = `
  query RecentEvents($query: String!) {
    events(first: 5, query: $query) {
      edges {
        node {
          id
          createdAt
          attributeToApp
          appTitle
          attributeToUser
        }
      }
    }
  }
`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Query Shopify Admin GraphQL API for recent events to enrich actor metadata.
 *
 * @param {object} storeRow - Row from `stores` table (with encrypted_token, iv, tag, shop_domain)
 * @param {Date|string|null} triggeredAt - Timestamp of the webhook event
 * @param {object} [opts] - Optional overrides for testing (e.g. { delayMs: 0, fetchFn })
 * @returns {Promise<{
 *   actor_type: 'app'|'staff_user'|'unknown',
 *   actor_display: string,
 *   attribution_confidence: 'medium'|'low'|'none',
 *   identifier: string|null
 * }>}
 */
async function enrichActor(storeRow, triggeredAt, opts = {}) {
  const fallback = {
    actor_type: 'unknown',
    actor_display: 'Unknown / not supplied by event source',
    attribution_confidence: 'none',
    identifier: null,
  };

  if (!storeRow || !storeRow.encrypted_token || !storeRow.shop_domain) {
    return fallback;
  }

  // Skip real network call for simulated/offline test tokens
  if (storeRow.encrypted_token === 'simulated' || process.env.OFFLINE_MODE === 'true') {
    return fallback;
  }

  let accessToken;
  try {
    accessToken = decryptToken(storeRow);
  } catch (err) {
    console.warn('[actorEnricher] token decryption failed:', err.message);
    return fallback;
  }

  const delayMs = opts.delayMs !== undefined ? opts.delayMs : EVENT_DELAY_MS;
  const fetchFn = opts.fetchFn || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return fallback;
  }

  // Wait 2s for Shopify to index the event in the Events API
  if (delayMs > 0) {
    await sleep(delayMs);
  }

  const sinceIso = triggeredAt
    ? new Date(new Date(triggeredAt).getTime() - 10_000).toISOString()
    : '2026-01-01T00:00:00Z';

  const endpoint = `https://${storeRow.shop_domain}/admin/api/${API_VERSION}/graphql.json`;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Access-Token': accessToken,
        },
        body: JSON.stringify({
          query: EVENTS_QUERY,
          variables: { query: `created_at:>=${sinceIso}` },
        }),
      });

      if (!response.ok) {
        console.warn(`[actorEnricher] HTTP ${response.status} on attempt ${attempt}`);
        if (attempt < 2 && delayMs > 0) await sleep(1000);
        continue;
      }

      const json = await response.json();
      const edges = json?.data?.events?.edges || [];

      if (edges.length === 0) {
        if (attempt < 2 && delayMs > 0) {
          await sleep(1000);
          continue;
        }
        return fallback;
      }

      // Pick the most recent matching event node
      const node = edges[0].node;

      if (node.attributeToApp) {
        return {
          actor_type: 'app',
          actor_display: node.appTitle || 'Unknown App',
          attribution_confidence: 'medium',
          identifier: node.appTitle || node.id || null,
        };
      }

      if (node.attributeToUser) {
        return {
          actor_type: 'staff_user',
          actor_display: 'Staff (name unavailable — API does not expose)',
          attribution_confidence: 'low',
          identifier: node.id || null,
        };
      }

      return fallback;
    } catch (err) {
      console.warn(`[actorEnricher] attempt ${attempt} failed:`, err.message);
      if (attempt < 2 && delayMs > 0) await sleep(1000);
    }
  }

  return fallback;
}

module.exports = { enrichActor, EVENTS_QUERY };
