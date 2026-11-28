'use strict';
/**
 * Offline Event Simulator for Part 3 Master Logs.
 *
 * Sends HMAC-signed sample Shopify webhook events to:
 *   POST http://localhost:4000/api/webhooks/shopify
 * and a sample CI/CD deployment event to:
 *   POST http://localhost:4000/api/integrations/deployments
 *
 * Can run completely offline (no real Shopify store needed).
 */

require('dotenv').config();
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');

const BASE_URL = process.env.MASTER_LOGS_URL || `http://localhost:${process.env.PORT || 4000}`;
const SHOPIFY_SECRET = process.env.SHOPIFY_CLIENT_SECRET || 'dev-shopify-secret';
const DEPLOY_SECRET = process.env.DEPLOYMENT_WEBHOOK_SECRET || 'dev-deploy-secret';
const SHOP_DOMAIN = process.env.SIMULATE_SHOP_DOMAIN || 'mcaffeine-dev.myshopify.com';

function signShopifyHmac(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
}

function signDeployHmac(rawBody, secret) {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function sendShopifyEvent(topic, payload) {
  const rawBody = JSON.stringify(payload);
  const hmac = signShopifyHmac(rawBody, SHOPIFY_SECRET);
  const webhookId = uuidv4();

  const res = await fetch(`${BASE_URL}/api/webhooks/shopify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Topic': topic,
      'X-Shopify-Shop-Domain': SHOP_DOMAIN,
      'X-Shopify-Webhook-Id': webhookId,
      'X-Shopify-Hmac-Sha256': hmac,
      'X-Shopify-Event-Created-At': new Date().toISOString(),
      'X-Simulated-Event': 'true',
    },
    body: rawBody,
  });

  const data = await res.json().catch(() => ({}));
  console.log(`[simulate] ${topic} → HTTP ${res.status}`, data);
  console.log('Simulated event sent — marked as source=simulated in UI');
}

async function sendDeploymentEvent() {
  const payload = {
    repo: 'mcaffeine/dawn-theme',
    commit_sha: crypto.randomBytes(20).toString('hex'),
    author: 'ci-bot@mcaffeine.com',
    branch: 'main',
    store: SHOP_DOMAIN,
    theme_id: '14059283712',
    environment: 'production',
  };
  const rawBody = JSON.stringify(payload);
  const sig = signDeployHmac(rawBody, DEPLOY_SECRET);

  const res = await fetch(`${BASE_URL}/api/integrations/deployments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Deploy-Signature': sig,
    },
    body: rawBody,
  });

  const data = await res.json().catch(() => ({}));
  console.log(`[simulate] deployment_pipeline → HTTP ${res.status}`, data);
  console.log('Simulated event sent — marked as source=simulated in UI');
}

async function main() {
  const now = new Date().toISOString();

  await sendShopifyEvent('products/create', {
    id: 9001001,
    title: 'Coffee Body Scrub 100g',
    vendor: 'mCaffeine',
    product_type: 'Body Care',
    status: 'active',
    updated_at: now,
  });

  await sendShopifyEvent('products/update', {
    id: 9001001,
    title: 'Coffee Body Scrub 100g (Updated)',
    vendor: 'mCaffeine',
    product_type: 'Body Care',
    status: 'active',
    updated_at: new Date(Date.now() + 1000).toISOString(),
  });

  await sendShopifyEvent('collections/update', {
    id: 4002001,
    title: 'Bestsellers',
    handle: 'bestsellers',
    updated_at: now,
  });

  await sendShopifyEvent('discounts/create', {
    id: 7003001,
    title: 'COFFEE20',
    code: 'COFFEE20',
    value: '-20.0',
    value_type: 'percentage',
    updated_at: now,
  });

  await sendShopifyEvent('themes/publish', {
    id: 14059283712,
    name: 'Dawn Production v2.4',
    role: 'main',
    updated_at: now,
  });

  await sendDeploymentEvent();
}

main().catch((err) => {
  console.error('[simulate] failed:', err.message);
  process.exit(1);
});
