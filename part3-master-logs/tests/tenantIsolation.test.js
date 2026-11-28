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

describe('Tenant isolation via user_store_access', () => {
  const app = createApp();
  const userAKey = 'user-a-secret-key';
  let userAHash;

  beforeAll(async () => {
    userAHash = await bcrypt.hash(userAKey, 4);
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('rejects requests without API key with 401', async () => {
    const res = await request(app).get('/api/activities');
    expect(res.status).toBe(401);
  });

  test('queries activities with JOIN user_store_access WHERE usa.user_id = $1', async () => {
    // 1st query: authMiddleware loads users
    db.query
      .mockResolvedValueOnce({
        rows: [{ id: 'user-a-uuid', email: 'a@example.com', api_key_hash: userAHash }],
      })
      // 2nd query: GET /api/activities
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(app)
      .get('/api/activities')
      .set('X-API-Key', userAKey);

    expect(res.status).toBe(200);
    expect(db.query).toHaveBeenCalledTimes(2);
    const [sql, params] = db.query.mock.calls[1];
    expect(sql).toMatch(/JOIN user_store_access usa ON usa\.store_id = s\.id/i);
    expect(sql).toMatch(/usa\.user_id = \$1/i);
    expect(params[0]).toBe('user-a-uuid');
  });

  test('GET /api/activities/:id returns 404 when activity belongs to another tenant', async () => {
    db.query
      .mockResolvedValueOnce({
        rows: [{ id: 'user-a-uuid', email: 'a@example.com', api_key_hash: userAHash }],
      })
      .mockResolvedValueOnce({ rows: [] }); // not accessible to user-a

    const res = await request(app)
      .get('/api/activities/other-tenant-activity-id')
      .set('Authorization', `Bearer ${userAKey}`);

    expect(res.status).toBe(404);
  });
});
