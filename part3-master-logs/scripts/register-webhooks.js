'use strict';
/**
 * Register Shopify Webhook Subscriptions via Admin GraphQL API (2026-10).
 *
 * Usage:
 *   SHOP_DOMAIN=your-store.myshopify.com ACCESS_TOKEN=shpat_... node scripts/register-webhooks.js
 *
 * Registers all supported topics to `${TUNNEL_URL}/api/webhooks/shopify`.
 */

require('dotenv').config();

const API_VERSION = '2026-10';
const TUNNEL_URL = process.env.TUNNEL_URL;
const SHOP_DOMAIN = process.env.SHOP_DOMAIN;
const ACCESS_TOKEN = process.env.ACCESS_TOKEN;

const TOPICS = [
  'PRODUCTS_CREATE',
  'PRODUCTS_UPDATE',
  'PRODUCTS_DELETE',
  'COLLECTIONS_CREATE',
  'COLLECTIONS_UPDATE',
  'COLLECTIONS_DELETE',
  'DISCOUNTS_CREATE',
  'DISCOUNTS_UPDATE',
  'DISCOUNTS_DELETE',
  'THEMES_CREATE',
  'THEMES_UPDATE',
  'THEMES_DELETE',
  'THEMES_PUBLISH',
  'APP_UNINSTALLED',
];

const MUTATION = `
  mutation webhookSubscriptionCreate($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
    webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
      webhookSubscription {
        id
        topic
      }
      userErrors {
        field
        message
      }
    }
  }
`;

async function registerTopic(topic, callbackUrl) {
  const endpoint = `https://${SHOP_DOMAIN}/admin/api/${API_VERSION}/graphql.json`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Access-Token': ACCESS_TOKEN,
    },
    body: JSON.stringify({
      query: MUTATION,
      variables: {
        topic,
        webhookSubscription: {
          callbackUrl,
          format: 'JSON',
        },
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} registering ${topic}`);
  }
  const json = await res.json();
  const result = json?.data?.webhookSubscriptionCreate;
  if (result?.userErrors?.length > 0) {
    console.warn(`[register] ${topic} userErrors:`, result.userErrors);
  } else {
    console.log(`[register] ${topic} → OK (${result?.webhookSubscription?.id})`);
  }
}

async function main() {
  if (!TUNNEL_URL || !SHOP_DOMAIN || !ACCESS_TOKEN) {
    console.error('Missing required env vars: TUNNEL_URL, SHOP_DOMAIN, ACCESS_TOKEN');
    process.exit(1);
  }

  const callbackUrl = `${TUNNEL_URL.replace(/\/$/, '')}/api/webhooks/shopify`;
  console.log(`[register] registering ${TOPICS.length} topics to ${callbackUrl}`);

  for (const topic of TOPICS) {
    await registerTopic(topic, callbackUrl);
  }
}

main().catch((err) => {
  console.error('[register] fatal:', err.message);
  process.exit(1);
});
