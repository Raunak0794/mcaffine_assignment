// tests/products.test.js
// Tests for /api/products endpoints:
//   - GET pagination params (first, after, status, query)
//   - POST body Zod validation (missing title, invalid price, valid payload)
//   - PUT 404 when product does not exist
'use strict';

const nock = require('nock');
const request = require('supertest');
const app = require('../src/index');

const STORE_URL = `https://${process.env.SHOPIFY_STORE_DOMAIN}`;
const GRAPHQL_PATH = `/admin/api/${process.env.SHOPIFY_API_VERSION}/graphql.json`;

function mockProductNode(id = '1001', title = 'Test Coffee Scrub') {
  return {
    id: `gid://shopify/Product/${id}`,
    title,
    description: 'Exfoliating coffee scrub',
    status: 'ACTIVE',
    vendor: 'mCaffeine',
    productType: 'Body Scrub',
    tags: ['coffee', 'skincare'],
    variants: {
      edges: [
        {
          node: {
            id: `gid://shopify/ProductVariant/${id}1`,
            title: '100g',
            sku: `MC-${id}`,
            price: '449.00',
            compareAtPrice: '499.00',
            inventoryQuantity: 25,
            inventoryItem: {
              id: `gid://shopify/InventoryItem/${id}9`,
            },
          },
        },
      ],
    },
  };
}

describe('Products API (/api/products)', () => {
  afterEach(() => {
    nock.cleanAll();
  });

  describe('GET /api/products', () => {
    it('returns mapped products and pagination info with default params', async () => {
      nock(STORE_URL)
        .post(GRAPHQL_PATH, (body) => {
          expect(body.variables.first).toBe(10);
          expect(body.variables.after).toBeNull();
          expect(body.variables.query).toBeNull();
          return true;
        })
        .reply(200, {
          data: {
            products: {
              edges: [{ cursor: 'cursor-1', node: mockProductNode('1001') }],
              pageInfo: { hasNextPage: true, endCursor: 'cursor-1' },
            },
          },
          extensions: {
            cost: { throttleStatus: { currentlyAvailable: 900, maximumAvailable: 1000, restoreRate: 50 } },
          },
        });

      const res = await request(app).get('/api/products');
      expect(res.status).toBe(200);
      expect(res.body.products).toHaveLength(1);
      expect(res.body.products[0]).toMatchObject({
        id: '1001',
        gid: 'gid://shopify/Product/1001',
        title: 'Test Coffee Scrub',
        status: 'ACTIVE',
      });
      expect(res.body.pageInfo).toEqual({ hasNextPage: true, endCursor: 'cursor-1' });
      expect(res.body.nextCursor).toBe('cursor-1');
    });

    it('caps first at 250 and passes status, query, and after cursor', async () => {
      nock(STORE_URL)
        .post(GRAPHQL_PATH, (body) => {
          expect(body.variables.first).toBe(250);
          expect(body.variables.after).toBe('cursor-abc');
          expect(body.variables.query).toBe('status:ACTIVE AND coffee');
          return true;
        })
        .reply(200, {
          data: {
            products: {
              edges: [],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        });

      const res = await request(app).get('/api/products?first=999&after=cursor-abc&status=ACTIVE&query=coffee');
      expect(res.status).toBe(200);
      expect(res.body.products).toEqual([]);
      expect(res.body.nextCursor).toBeNull();
    });
  });

  describe('POST /api/products (Zod validation)', () => {
    it('returns 400 when title is missing', async () => {
      const res = await request(app)
        .post('/api/products')
        .send({ vendor: 'mCaffeine', status: 'ACTIVE' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'title' })]),
      );
    });

    it('returns 400 when variant price format is invalid', async () => {
      const res = await request(app)
        .post('/api/products')
        .send({
          title: 'Invalid Price Product',
          variants: [{ price: 'abc' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
      expect(res.body.details).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: 'variants.0.price' })]),
      );
    });

    it('returns 400 when status is not ACTIVE/DRAFT/ARCHIVED', async () => {
      const res = await request(app)
        .post('/api/products')
        .send({
          title: 'Invalid Status',
          status: 'PUBLISHED',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation failed');
    });

    it('creates product and sets inventory quantities, returning 201', async () => {
      const createdNode = mockProductNode('2002', 'New Face Wash');

      // 1. productCreate
      nock(STORE_URL)
        .post(GRAPHQL_PATH, (body) => body.query.includes('productCreate'))
        .reply(200, { data: { productCreate: { product: createdNode, userErrors: [] } } });

      // 2. productVariantsBulkUpdate (price on default variant)
      nock(STORE_URL)
        .post(GRAPHQL_PATH, (body) => body.query.includes('productVariantsBulkUpdate'))
        .reply(200, { data: { productVariantsBulkUpdate: { productVariants: [{ id: createdNode.variants.edges[0].node.id }], userErrors: [] } } });

      // 3. inventorySetQuantities
      nock(STORE_URL)
        .post(GRAPHQL_PATH, (body) => body.query.includes('inventorySetQuantities'))
        .reply(200, { data: { inventorySetQuantities: { inventoryAdjustmentGroup: { id: 'gid://shopify/InventoryAdjustmentGroup/1' }, userErrors: [] } } });

      // 4. final GetProduct
      nock(STORE_URL)
        .post(GRAPHQL_PATH, (body) => body.query.includes('query GetProduct'))
        .reply(200, { data: { product: createdNode } });

      const res = await request(app)
        .post('/api/products')
        .send({
          title: 'New Face Wash',
          vendor: 'mCaffeine',
          status: 'ACTIVE',
          variants: [{ title: '100ml', sku: 'MC-2002', price: '299.00', inventoryQuantity: 25 }],
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toBe('2002');
      expect(res.body.title).toBe('New Face Wash');
    });
  });

  describe('PUT /api/products/:id', () => {
    it('returns 404 when product is not found', async () => {
      nock(STORE_URL)
        .post(GRAPHQL_PATH, (body) => {
          expect(body.variables.id).toBe('gid://shopify/Product/999999');
          return true;
        })
        .reply(200, { data: { product: null } });

      const res = await request(app)
        .put('/api/products/999999')
        .send({ title: 'Updated Title' });

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('Product not found');
    });
  });
});
