// tests/hmac.test.js
// Tests for HMAC verification on the webhook endpoint.
// Valid HMAC → 200, invalid HMAC → 401, body tampered → 401
'use strict';

const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/index');

const SECRET = process.env.SHOPIFY_WEBHOOK_SECRET || 'test-webhook-secret';

function computeHmac(body, secret = SECRET) {
  return crypto.createHmac('sha256', secret).update(body).digest('base64');
}

const VALID_PAYLOAD = JSON.stringify({
  id: 123456789,
  title: 'Test Product',
  status: 'active',
  updated_at: new Date().toISOString(),
});

describe('Webhook HMAC verification', () => {
  it('responds 200 for a valid HMAC signature', async () => {
    const hmac = computeHmac(VALID_PAYLOAD);
    const res = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', hmac)
      .set('X-Shopify-Webhook-Id', `hmac-test-${Date.now()}-valid`)
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', 'test-store.myshopify.com')
      .send(VALID_PAYLOAD);

    expect(res.status).toBe(200);
    expect(res.body.received).toBe(true);
  });

  it('responds 401 for a completely wrong HMAC', async () => {
    const res = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', 'totally-invalid-hmac')
      .set('X-Shopify-Webhook-Id', `hmac-test-${Date.now()}-bad`)
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', 'test-store.myshopify.com')
      .send(VALID_PAYLOAD);

    expect(res.status).toBe(401);
    expect(res.body.error).toMatch(/hmac/i);
  });

  it('responds 401 when HMAC header is missing', async () => {
    const res = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Webhook-Id', `hmac-test-${Date.now()}-missing`)
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', 'test-store.myshopify.com')
      .send(VALID_PAYLOAD);

    expect(res.status).toBe(401);
  });

  it('responds 401 when body is tampered after HMAC is computed', async () => {
    // Compute HMAC for original payload, then modify the body
    const originalPayload = JSON.stringify({ id: 999, title: 'Original', updated_at: new Date().toISOString() });
    const hmac = computeHmac(originalPayload);
    // Tampered body: different content
    const tamperedPayload = JSON.stringify({ id: 999, title: 'TAMPERED', updated_at: new Date().toISOString() });

    const res = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', hmac)
      .set('X-Shopify-Webhook-Id', `hmac-test-${Date.now()}-tampered`)
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', 'test-store.myshopify.com')
      .send(tamperedPayload); // Send different body than what HMAC was computed for

    expect(res.status).toBe(401);
  });

  it('responds 401 when HMAC uses a wrong secret', async () => {
    const wrongHmac = computeHmac(VALID_PAYLOAD, 'wrong-secret');

    const res = await request(app)
      .post('/api/webhooks/products-update')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Hmac-Sha256', wrongHmac)
      .set('X-Shopify-Webhook-Id', `hmac-test-${Date.now()}-wrong-secret`)
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', 'test-store.myshopify.com')
      .send(VALID_PAYLOAD);

    expect(res.status).toBe(401);
  });
});
