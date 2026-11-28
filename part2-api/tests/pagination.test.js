// tests/pagination.test.js
// Tests for GraphQL client throttle/retry logic and cursor-based pagination.
'use strict';

const nock = require('nock');
const request = require('supertest');
const app = require('../src/index');
const { shopifyGraphQL } = require('../src/shopify/graphqlClient');

const STORE_URL = `https://${process.env.SHOPIFY_STORE_DOMAIN}`;
const GRAPHQL_PATH = `/admin/api/${process.env.SHOPIFY_API_VERSION}/graphql.json`;

describe('GraphQL client throttle retry & cursor pagination', () => {
  afterEach(() => {
    nock.cleanAll();
    jest.restoreAllMocks();
  });

  it('retries on HTTP 429 and succeeds on subsequent attempt', async () => {
    // Speed up setTimeout in tests so backoff doesn't stall Jest
    const realSetTimeout = global.setTimeout;
    jest.spyOn(global, 'setTimeout').mockImplementation((fn) => realSetTimeout(fn, 5));

    nock(STORE_URL)
      .post(GRAPHQL_PATH)
      .reply(429, { errors: 'Too Many Requests' });

    nock(STORE_URL)
      .post(GRAPHQL_PATH)
      .reply(200, {
        data: { shop: { name: 'Test Store' } },
        extensions: {
          cost: {
            throttleStatus: {
              currentlyAvailable: 950,
              maximumAvailable: 1000,
              restoreRate: 50,
            },
          },
        },
      });

    const data = await shopifyGraphQL('{ shop { name } }');
    expect(data).toEqual({ shop: { name: 'Test Store' } });
  });

  it('retries on top-level THROTTLED GraphQL error', async () => {
    const realSetTimeout = global.setTimeout;
    jest.spyOn(global, 'setTimeout').mockImplementation((fn) => realSetTimeout(fn, 5));

    nock(STORE_URL)
      .post(GRAPHQL_PATH)
      .reply(200, {
        errors: [
          {
            message: 'Throttled',
            extensions: { code: 'THROTTLED' },
          },
        ],
      });

    nock(STORE_URL)
      .post(GRAPHQL_PATH)
      .reply(200, {
        data: { shop: { name: 'Test Store' } },
      });

    const data = await shopifyGraphQL('{ shop { name } }');
    expect(data).toEqual({ shop: { name: 'Test Store' } });
  });

  it('retries on HTTP 503 server error', async () => {
    const realSetTimeout = global.setTimeout;
    jest.spyOn(global, 'setTimeout').mockImplementation((fn) => realSetTimeout(fn, 5));

    nock(STORE_URL).post(GRAPHQL_PATH).reply(503, 'Service Unavailable');
    nock(STORE_URL).post(GRAPHQL_PATH).reply(200, { data: { ok: true } });

    const data = await shopifyGraphQL('{ ok }');
    expect(data).toEqual({ ok: true });
  });

  it('passes endCursor as after parameter across paginated GET /api/products calls', async () => {
    // Page 1
    nock(STORE_URL)
      .post(GRAPHQL_PATH, (body) => body.variables.after === null && body.variables.first === 2)
      .reply(200, {
        data: {
          products: {
            edges: [
              { cursor: 'c1', node: { id: 'gid://shopify/Product/1', title: 'P1', tags: [], variants: { edges: [] } } },
              { cursor: 'c2', node: { id: 'gid://shopify/Product/2', title: 'P2', tags: [], variants: { edges: [] } } },
            ],
            pageInfo: { hasNextPage: true, endCursor: 'c2' },
          },
        },
      });

    const page1 = await request(app).get('/api/products?first=2');
    expect(page1.status).toBe(200);
    expect(page1.body.nextCursor).toBe('c2');

    // Page 2 using nextCursor
    nock(STORE_URL)
      .post(GRAPHQL_PATH, (body) => body.variables.after === 'c2' && body.variables.first === 2)
      .reply(200, {
        data: {
          products: {
            edges: [
              { cursor: 'c3', node: { id: 'gid://shopify/Product/3', title: 'P3', tags: [], variants: { edges: [] } } },
            ],
            pageInfo: { hasNextPage: false, endCursor: 'c3' },
          },
        },
      });

    const page2 = await request(app).get(`/api/products?first=2&after=${page1.body.nextCursor}`);
    expect(page2.status).toBe(200);
    expect(page2.body.products).toHaveLength(1);
    expect(page2.body.products[0].id).toBe('3');
    expect(page2.body.pageInfo.hasNextPage).toBe(false);
    expect(page2.body.nextCursor).toBeNull();
  });
});
