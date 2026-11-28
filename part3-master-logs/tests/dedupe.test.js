'use strict';

const crypto = require('crypto');
const request = require('supertest');

jest.mock('../src/db/postgres', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
  closePool: jest.fn(),
}));

const db = require('../src/db/postgres');
const { createApp } = require('../src/index');

describe('Webhook deduplication on X-Shopify-Webhook-Id', () => {
  const secret = 'dedupe-secret';
  const app = createApp();

  beforeEach(() => {
    process.env.SHOPIFY_CLIENT_SECRET = secret;
    jest.clearAllMocks();
  });

  test('returns 200 duplicate no-op when webhook_id already exists', async () => {
    const payload = JSON.stringify({ id: 202, title: 'Coffee Wash' });
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64');

    db.query
      .mockResolvedValueOnce({
        rows: [{ id: 'store-1', shop_domain: 'test.myshopify.com', encrypted_token: 'simulated' }],
      })
      .mockResolvedValueOnce({
        rows: [{ id: 'existing-delivery-uuid' }],
      });

    const res = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'products/update')
      .set('X-Shopify-Shop-Domain', 'test.myshopify.com')
      .set('X-Shopify-Webhook-Id', 'wh-duplicate-999')
      .set('X-Shopify-Hmac-Sha256', sig)
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'duplicate', webhook_id: 'wh-duplicate-999' });
    expect(db.getClient).not.toHaveBeenCalled();
  });
});
