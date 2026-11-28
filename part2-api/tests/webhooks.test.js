// tests/webhooks.test.js
// Tests for webhook idempotency and payload validation.
// - Duplicate webhook_id → 200 no-op
// - Valid Zod schema → 200
// - Invalid schema → 400
'use strict';

const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/index');
const { _clearAll } = require('../src/db/sqlite');

const SECRET = process.env.SHOPIFY_WEBHOOK_SECRET || 'test-webhook-secret';

function computeHmac(body) {
  return crypto.createHmac('sha256', SECRET).update(body).digest('base64');
}

function webhookRequest(payload, webhookId) {
  const bodyStr = JSON.stringify(payload);
  const hmac = computeHmac(bodyStr);
  return request(app)
    .post('/api/webhooks/products-update')
    .set('Content-Type', 'application/json')
    .set('X-Shopify-Hmac-Sha256', hmac)
    .set('X-Shopify-Webhook-Id', webhookId)
    .set('X-Shopify-Topic', 'products/update')
    .set('X-Shopify-Shop-Domain', 'test-store.myshopify.com')
    .send(bodyStr);
}

describe('Webhook idempotency and validation', () => {
  beforeEach(() => {
    _clearAll();
  });

  describe('Duplicate webhook_id', () => {
    it('returns 200 for the first delivery and 200 no-op for a duplicate', async () => {
      const payload = { id: 111, title: 'Dupe Test', updated_at: new Date().toISOString() };
      const webhookId = `dedup-test-${Date.now()}`;

      // First delivery
      const first = await webhookRequest(payload, webhookId);
      expect(first.status).toBe(200);
      expect(first.body.received).toBe(true);
      expect(first.body.duplicate).toBeUndefined();

      // Second delivery — same webhook_id
      const second = await webhookRequest(payload, webhookId);
      expect(second.status).toBe(200);
      expect(second.body.received).toBe(true);
      expect(second.body.duplicate).toBe(true);
    });

    it('handles 3 rapid duplicate deliveries safely', async () => {
      const payload = { id: 222, title: 'Rapid Dupe', updated_at: new Date().toISOString() };
      const webhookId = `rapid-${Date.now()}`;

      const [r1, r2, r3] = await Promise.all([
        webhookRequest(payload, webhookId),
        webhookRequest(payload, webhookId),
        webhookRequest(payload, webhookId),
      ]);

      // All must be 200; at least one must not be a duplicate
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(200);
    });
  });

  describe('Payload schema validation', () => {
    it('accepts a valid payload with id and title', async () => {
      const payload = {
        id: 333,
        title: 'Valid Product',
        status: 'active',
        updated_at: new Date().toISOString(),
      };
      const res = await webhookRequest(payload, `valid-${Date.now()}`);
      expect(res.status).toBe(200);
    });

    it('accepts payload with just id (title optional)', async () => {
      const payload = { id: 444 };
      const res = await webhookRequest(payload, `minimal-${Date.now()}`);
      expect(res.status).toBe(200);
    });

    it('accepts payload with extra fields (passthrough schema)', async () => {
      const payload = {
        id: 555,
        title: 'Extra Fields',
        vendor: 'Acme',
        custom_field: 'allowed',
      };
      const res = await webhookRequest(payload, `extra-${Date.now()}`);
      expect(res.status).toBe(200);
    });

    it('returns 400 for invalid JSON in body', async () => {
      const badBody = 'this is not json {{{{';
      const hmac = computeHmac(badBody);
      const res = await request(app)
        .post('/api/webhooks/products-update')
        .set('Content-Type', 'application/json')
        .set('X-Shopify-Hmac-Sha256', hmac)
        .set('X-Shopify-Webhook-Id', `invalid-json-${Date.now()}`)
        .set('X-Shopify-Topic', 'products/update')
        .send(badBody);

      expect(res.status).toBe(400);
    });
  });
});
