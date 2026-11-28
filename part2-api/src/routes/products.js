// src/routes/products.js
// Product management routes:
//   GET  /api/products       — paginated product list
//   POST /api/products       — create product
//   PUT  /api/products/:id   — update product
//
// WHY INVENTORY IS SET SEPARATELY (not on productCreate/productVariantsBulkCreate):
//   Shopify's GraphQL Admin API separates product data from inventory data.
//   The productCreate / productVariantsBulkCreate mutations create variant records but
//   do NOT set on-hand inventory quantities — they only create the inventory item.
//   Inventory levels (stock counts) must be set via inventorySetQuantities, which
//   requires a locationId and uses the @idempotent directive so duplicate calls are safe.
//   This is by design: Shopify decouples product catalog from inventory management
//   to allow multi-location inventory, fulfillment services, and third-party WMS
//   integrations without coupling them to product creation.
'use strict';

const express = require('express');
const { z } = require('zod');
const { shopifyGraphQL } = require('../shopify/graphqlClient');
const { validate } = require('../middleware/validate');

const router = express.Router();

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Decode a Shopify GID to its numeric id portion. */
function gidToId(gid) {
  return gid ? gid.split('/').pop() : null;
}

/** Normalize a numeric id or full GID to a full GID. */
function normalizeToGid(idOrGid, type = 'Product') {
  if (!idOrGid) return null;
  if (String(idOrGid).startsWith('gid://')) return idOrGid;
  return `gid://shopify/${type}/${idOrGid}`;
}

/** Map a raw Shopify product node to our API shape. */
function mapProduct(node) {
  return {
    id: gidToId(node.id),
    gid: node.id,
    title: node.title,
    description: node.description,
    status: node.status,
    vendor: node.vendor,
    productType: node.productType,
    tags: node.tags,
    variants: (node.variants?.edges || []).map(({ node: v }) => ({
      id: gidToId(v.id),
      gid: v.id,
      title: v.title,
      sku: v.sku,
      price: v.price,
      compareAtPrice: v.compareAtPrice,
      inventoryItemId: v.inventoryItem?.id ?? null,
      inventoryQuantity: v.inventoryQuantity,
    })),
  };
}

// ─── GraphQL strings ─────────────────────────────────────────────────────────

const PRODUCT_FIELDS = `
  id
  title
  description
  status
  vendor
  productType
  tags
  variants(first: 50) {
    edges {
      node {
        id
        title
        sku
        price
        compareAtPrice
        inventoryQuantity
        inventoryItem {
          id
        }
      }
    }
  }
`;

const PRODUCTS_QUERY = `
  query GetProducts($first: Int!, $after: String, $query: String) {
    products(first: $first, after: $after, query: $query) {
      edges {
        cursor
        node {
          ${PRODUCT_FIELDS}
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

const PRODUCT_CREATE_MUTATION = `
  mutation ProductCreate($input: ProductInput!) {
    productCreate(input: $input) {
      product {
        ${PRODUCT_FIELDS}
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const PRODUCT_UPDATE_MUTATION = `
  mutation ProductUpdate($input: ProductInput!) {
    productUpdate(input: $input) {
      product {
        ${PRODUCT_FIELDS}
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const VARIANTS_BULK_CREATE_MUTATION = `
  mutation ProductVariantsBulkCreate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkCreate(productId: $productId, variants: $variants) {
      productVariants {
        id
        inventoryItem {
          id
        }
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const VARIANTS_BULK_UPDATE_MUTATION = `
  mutation ProductVariantsBulkUpdate($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
        price
        compareAtPrice
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const INVENTORY_SET_QUANTITIES_MUTATION = `
  mutation InventorySetQuantities($input: InventorySetQuantitiesInput!, $idempotencyKey: String!) {
    inventorySetQuantities(input: $input) @idempotent(key: $idempotencyKey) {
      inventoryAdjustmentGroup {
        id
        createdAt
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const GET_PRODUCT_QUERY = `
  query GetProduct($id: ID!) {
    product(id: $id) {
      ${PRODUCT_FIELDS}
    }
  }
`;

// ─── Zod Schemas ─────────────────────────────────────────────────────────────

const VariantInputSchema = z.object({
  title: z.string().optional(),
  sku: z.string().optional(),
  price: z.string().regex(/^\d+(\.\d{1,2})?$/, 'price must be a decimal string like "9.99"'),
  compareAtPrice: z.string().regex(/^\d+(\.\d{1,2})?$/).optional().nullable(),
  inventoryQuantity: z.number().int().min(0).optional(),
});

const CreateProductSchema = z.object({
  title: z.string().min(1),
  descriptionHtml: z.string().optional(),
  vendor: z.string().optional(),
  productType: z.string().optional(),
  tags: z.array(z.string()).optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).optional().default('DRAFT'),
  variants: z.array(VariantInputSchema).min(1).optional(),
});

const UpdateVariantInputSchema = z.object({
  id: z.string().min(1, 'variant id is required for update'),
  price: z.string().regex(/^\d+(\.\d{1,2})?$/).optional(),
  compareAtPrice: z.string().optional().nullable(),
  inventoryQuantity: z.number().int().min(0).optional(),
});

const UpdateProductSchema = z.object({
  title: z.string().optional(),
  descriptionHtml: z.string().optional(),
  vendor: z.string().optional(),
  productType: z.string().optional(),
  tags: z.array(z.string()).optional(),
  status: z.enum(['ACTIVE', 'DRAFT', 'ARCHIVED']).optional(),
  variants: z.array(UpdateVariantInputSchema).optional(),
});

// ─── GET /api/products ───────────────────────────────────────────────────────

router.get('/', async (req, res, next) => {
  try {
    const first = Math.min(parseInt(req.query.first) || 10, 250);
    const after = req.query.after || null;
    const status = req.query.status; // ACTIVE | DRAFT | ARCHIVED
    const searchQuery = req.query.query;

    // Build Shopify query string
    const queryParts = [];
    if (status) queryParts.push(`status:${status}`);
    if (searchQuery) queryParts.push(searchQuery);
    const queryString = queryParts.length > 0 ? queryParts.join(' AND ') : null;

    const data = await shopifyGraphQL(PRODUCTS_QUERY, {
      first,
      after,
      query: queryString,
    });

    const edges = data?.products?.edges || [];
    const pageInfo = data?.products?.pageInfo || {};

    res.json({
      products: edges.map(({ node }) => mapProduct(node)),
      pageInfo: {
        hasNextPage: pageInfo.hasNextPage || false,
        endCursor: pageInfo.endCursor || null,
      },
      nextCursor: pageInfo.hasNextPage ? pageInfo.endCursor : null,
    });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/products ──────────────────────────────────────────────────────

router.post('/', validate(CreateProductSchema), async (req, res, next) => {
  try {
    const { title, descriptionHtml, vendor, productType, tags, status, variants } = req.body;
    const locationId = process.env.DEFAULT_LOCATION_ID;

    // Build input for productCreate
    // Only pass the first variant here; additional variants are added via
    // productVariantsBulkCreate to avoid issues with Shopify's default variant handling.
    const productInput = {
      title,
      descriptionHtml,
      vendor,
      productType,
      tags,
      status,
    };

    // Step 1: Create the product (creates default variant automatically)
    const createData = await shopifyGraphQL(PRODUCT_CREATE_MUTATION, {
      input: productInput,
    });

    const createdProduct = createData?.productCreate?.product;
    if (!createdProduct) {
      return next(new Error('productCreate returned no product'));
    }

    const productId = createdProduct.id;
    // The default variant is always the first (and only) one after productCreate
    const defaultVariantEdge = createdProduct.variants?.edges?.[0];
    const defaultVariant = defaultVariantEdge?.node;

    // Apply price to default variant if provided
    if (variants && variants.length > 0 && defaultVariant) {
      const firstVariant = variants[0];
      if (firstVariant.price) {
        await shopifyGraphQL(VARIANTS_BULK_UPDATE_MUTATION, {
          productId,
          variants: [
            {
              id: defaultVariant.id,
              price: firstVariant.price,
              compareAtPrice: firstVariant.compareAtPrice,
            },
          ],
        });
      }
    }

    // Step 2: Create additional variants (if more than 1 supplied)
    let allInventoryItems = [];
    if (defaultVariant?.inventoryItem?.id) {
      allInventoryItems.push({
        inventoryItemId: defaultVariant.inventoryItem.id,
        quantity: variants?.[0]?.inventoryQuantity ?? 0,
      });
    }

    if (variants && variants.length > 1) {
      const extraVariants = variants.slice(1).map((v) => ({
        price: v.price,
        compareAtPrice: v.compareAtPrice,
        sku: v.sku,
        ...(v.title ? { options: [v.title] } : {}),
      }));

      const bulkCreateData = await shopifyGraphQL(VARIANTS_BULK_CREATE_MUTATION, {
        productId,
        variants: extraVariants,
      });

      const createdVariants =
        bulkCreateData?.productVariantsBulkCreate?.productVariants || [];
      createdVariants.forEach((v, idx) => {
        if (v.inventoryItem?.id) {
          allInventoryItems.push({
            inventoryItemId: v.inventoryItem.id,
            quantity: variants[idx + 1]?.inventoryQuantity ?? 0,
          });
        }
      });
    }

    // WHY INVENTORY IS SET SEPARATELY:
    // See top-of-file comment. TL;DR: Shopify decouples catalog from inventory.
    // inventorySetQuantities with @idempotent + changeFromQuantity:null means
    // "set to this absolute quantity" regardless of previous state — safe for
    // create scenarios and idempotent on retry.

    // Step 3: Set inventory quantities
    if (locationId && allInventoryItems.length > 0) {
      await shopifyGraphQL(INVENTORY_SET_QUANTITIES_MUTATION, {
        idempotencyKey: require('crypto').randomUUID(),
        input: {
          name: 'available',
          reason: 'correction',
          quantities: allInventoryItems.map((item) => ({
            inventoryItemId: item.inventoryItemId,
            locationId,
            quantity: item.quantity,
            changeFromQuantity: null, // bypass optimistic concurrency on initial set
          })),
        },
      });
    }

    // Fetch updated product to return complete data
    const fetchData = await shopifyGraphQL(GET_PRODUCT_QUERY, { id: productId });
    const finalProduct = fetchData?.product;

    return res.status(201).json(finalProduct ? mapProduct(finalProduct) : mapProduct(createdProduct));
  } catch (err) {
    next(err);
  }
});

// ─── PUT /api/products/:id ───────────────────────────────────────────────────

router.put('/:id', validate(UpdateProductSchema), async (req, res, next) => {
  try {
    const rawId = req.params.id;
    const productGid = normalizeToGid(rawId, 'Product');
    const locationId = process.env.DEFAULT_LOCATION_ID;

    const { title, descriptionHtml, vendor, productType, tags, status, variants } = req.body;

    // Check product exists
    const existingData = await shopifyGraphQL(GET_PRODUCT_QUERY, { id: productGid });
    if (!existingData?.product) {
      return res.status(404).json({ error: 'Product not found' });
    }

    // productUpdate for top-level fields
    const productInput = { id: productGid };
    if (title !== undefined) productInput.title = title;
    if (descriptionHtml !== undefined) productInput.descriptionHtml = descriptionHtml;
    if (vendor !== undefined) productInput.vendor = vendor;
    if (productType !== undefined) productInput.productType = productType;
    if (tags !== undefined) productInput.tags = tags;
    if (status !== undefined) productInput.status = status;

    const updateData = await shopifyGraphQL(PRODUCT_UPDATE_MUTATION, {
      input: productInput,
    });

    const updatedProduct = updateData?.productUpdate?.product;
    if (!updatedProduct) {
      return next(new Error('productUpdate returned no product'));
    }

    // productVariantsBulkUpdate — for price changes (if variants provided)
    if (variants && variants.length > 0) {
      const variantPriceUpdates = variants
        .filter((v) => v.price !== undefined || v.compareAtPrice !== undefined)
        .map((v) => ({
          id: normalizeToGid(v.id, 'ProductVariant'),
          ...(v.price !== undefined ? { price: v.price } : {}),
          ...(v.compareAtPrice !== undefined ? { compareAtPrice: v.compareAtPrice } : {}),
        }));

      if (variantPriceUpdates.length > 0) {
        await shopifyGraphQL(VARIANTS_BULK_UPDATE_MUTATION, {
          productId: productGid,
          variants: variantPriceUpdates,
        });
      }

      // inventorySetQuantities — for stock changes
      const inventoryUpdates = variants
        .filter((v) => v.inventoryQuantity !== undefined)
        .map((v) => {
          // Look up inventoryItemId from existing product variants
          const existingVariant = existingData.product.variants?.edges?.find(
            ({ node }) => node.id === normalizeToGid(v.id, 'ProductVariant'),
          )?.node;

          return existingVariant?.inventoryItem?.id
            ? {
                inventoryItemId: existingVariant.inventoryItem.id,
                locationId,
                quantity: v.inventoryQuantity,
                changeFromQuantity: null,
              }
            : null;
        })
        .filter(Boolean);

      if (inventoryUpdates.length > 0 && locationId) {
        await shopifyGraphQL(INVENTORY_SET_QUANTITIES_MUTATION, {
          idempotencyKey: require('crypto').randomUUID(),
          input: {
            name: 'available',
            reason: 'correction',
            quantities: inventoryUpdates,
          },
        });
      }
    }

    // Fetch final state
    const fetchData = await shopifyGraphQL(GET_PRODUCT_QUERY, { id: productGid });
    const finalProduct = fetchData?.product;

    return res.status(200).json(finalProduct ? mapProduct(finalProduct) : mapProduct(updatedProduct));
  } catch (err) {
    next(err);
  }
});

module.exports = router;
