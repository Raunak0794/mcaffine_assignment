'use strict';

const crypto = require('crypto');
const request = require('supertest');

// Mock postgres so no real DB is needed for unit/route tests
jest.mock('../src/db/postgres', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
  closePool: jest.fn(),
}));

const db = require('../src/db/postgres');
const { createApp } = require('../src/index');
const { verifyShopifyHmac } = require('../src/routes/webhooks');

describe('Webhook HMAC verification', () => {
  const secret = 'test-shopify-secret-123';
  const app = createApp();

  beforeEach(() => {
    process.env.SHOPIFY_CLIENT_SECRET = secret;
    jest.clearAllMocks();
  });

  test('verifyShopifyHmac returns true for valid signature', () => {
    const body = Buffer.from(JSON.stringify({ id: 1, title: 'Test' }));
    const sig = crypto.createHmac('sha256', secret).update(body).digest('base64');
    expect(verifyShopifyHmac(body, sig, secret)).toBe(true);
  });

  test('verifyShopifyHmac returns false for tampered body', () => {
    const body = Buffer.from(JSON.stringify({ id: 1, title: 'Test' }));
    const sig = crypto.createHmac('sha256', secret).update(body).digest('base64');
    const tampered = Buffer.from(JSON.stringify({ id: 1, title: 'Hacked' }));
    expect(verifyShopifyHmac(tampered, sig, secret)).toBe(false);
  });

  test('POST /api/webhooks/shopify rejects missing/invalid HMAC with 401', async () => {
    const res = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'products/create')
      .set('X-Shopify-Shop-Domain', 'test.myshopify.com')
      .set('X-Shopify-Webhook-Id', 'wh-1')
      .set('X-Shopify-Hmac-Sha256', 'invalid-hmac')
      .send(JSON.stringify({ id: 101 }));

    expect(res.status).toBe(401);
    expect(db.query).not.toHaveBeenCalled();
  });

  test('POST /api/webhooks/shopify accepts valid HMAC', async () => {
    const payload = JSON.stringify({ id: 101, title: 'Valid Product' });
    const sig = crypto.createHmac('sha256', secret).update(payload).digest('base64');

    const mockClient = {
      query: jest
        .fn()
        .mockResolvedValueOnce({}) // BEGIN
        .mockResolvedValueOnce({ rows: [{ id: 'deliv-1' }] }) // INSERT delivery
        .mockResolvedValueOnce({ rows: [] }) // INSERT inbox
        .mockResolvedValueOnce({}), // COMMIT
      release: jest.fn(),
    };

    db.query
      .mockResolvedValueOnce({ rows: [{ id: 'store-1', shop_domain: 'test.myshopify.com', encrypted_token: 'simulated' }] }) // store lookup
      .mockResolvedValueOnce({ rows: [] }); // dedupe check
    db.getClient.mockResolvedValueOnce(mockClient);

    const res = await request(app)
      .post('/api/webhooks/shopify')
      .set('Content-Type', 'application/json')
      .set('X-Shopify-Topic', 'products/create')
      .set('X-Shopify-Shop-Domain', 'test.myshopify.com')
      .set('X-Shopify-Webhook-Id', 'wh-valid-1')
      .set('X-Shopify-Hmac-Sha256', sig)
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('accepted');
  });
});
