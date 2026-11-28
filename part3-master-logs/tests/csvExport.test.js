'use strict';

const bcrypt = require('bcryptjs');
const request = require('supertest');

jest.mock('../src/db/postgres', () => ({
  query: jest.fn(),
  getClient: jest.fn(),
  closePool: jest.fn(),
}));

const db = require('../src/db/postgres');
const { createApp } = require('../src/index');
const { sanitizeCsvCell } = require('../src/routes/activities');

describe('CSV export & formula injection protection', () => {
  const app = createApp();
  const apiKey = 'csv-test-key';
  let keyHash;

  beforeAll(async () => {
    keyHash = await bcrypt.hash(apiKey, 4);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('sanitizeCsvCell prefixes =, +, -, @ with a single quote', () => {
    expect(sanitizeCsvCell('=CMD("calc")')).toBe("'=CMD(\"calc\")");
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-2+3')).toBe("'-2+3");
    expect(sanitizeCsvCell('@SUM(A1:A2)')).toBe("'@SUM(A1:A2)");
    expect(sanitizeCsvCell('Normal Product')).toBe('Normal Product');
  });

  test('GET /api/activities/export returns CSV with Content-Disposition and sanitized cells', async () => {
    db.query
      .mockResolvedValueOnce({
        rows: [{ id: 'user-1', email: 'u@example.com', api_key_hash: keyHash }],
      })
      .mockResolvedValueOnce({
        rows: [
          {
            id: 'act-1',
            shop_domain: 'store.myshopify.com',
            event_timestamp_utc: '2026-11-27T10:00:00Z',
            category: 'product',
            action: 'update',
            resource_type: 'product',
            resource_id: '123',
            resource_name: '=HYPERLINK("http://evil.com","Click")',
            actor_type: 'unknown',
            actor_display: 'Unknown',
            attribution_confidence: 'none',
            source: 'shopify_webhook',
            changed_fields: ['title'],
            is_out_of_order: false,
          },
        ],
      });

    const res = await request(app)
      .get('/api/activities/export')
      .set('X-API-Key', apiKey);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="master-logs-/);
    expect(res.text).toContain("'=HYPERLINK");
  });
});
