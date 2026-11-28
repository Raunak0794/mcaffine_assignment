# Part 2 — Product Management API Documentation

Base URL (local): `http://localhost:3000`  
Shopify Admin GraphQL API Version: `2026-10`

All endpoints communicate with Shopify's GraphQL Admin API using an OAuth 2.0 Client Credentials token managed by [`part2-api/src/auth/tokenManager.js`](../part2-api/src/auth/tokenManager.js).

---

## Endpoints Overview

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health check |
| `GET` | `/api/products` | List products with cursor-based pagination and optional filters |
| `POST` | `/api/products` | Create a product, its variants, and initial inventory quantities |
| `PUT` | `/api/products/:id` | Update a product's fields, variant prices, and/or inventory quantities |
| `POST` | `/api/webhooks/products-update` | Receive, HMAC-verify, and deduplicate Shopify `products/update` webhooks |

---

## 1. Health Check

### `GET /health`

Returns service liveness status.

**Response (`200 OK`):**
```json
{
  "status": "ok"
}
```

---

## 2. List Products

### `GET /api/products`

Fetches a paginated list of products from Shopify Admin GraphQL API.

#### Query Parameters

| Parameter | Type | Default | Description |
|-----------|------|---------|-------------|
| `first` | integer | `10` | Number of products per page (clamped to max `250`) |
| `after` | string | `null` | Cursor from a previous response's `nextCursor` / `pageInfo.endCursor` |
| `status` | string | — | Filter by product status: `ACTIVE`, `DRAFT`, or `ARCHIVED` |
| `query` | string | — | Shopify search query string (e.g., `title:Coffee`, `vendor:mCaffeine`) |

#### Pagination (`nextCursor`)

Shopify GraphQL uses Relay-style cursor pagination:
- `pageInfo.hasNextPage` (`boolean`) indicates whether more products exist after this page.
- `pageInfo.endCursor` (`string | null`) is the opaque cursor of the last returned product.
- `nextCursor` is a convenience top-level field equal to `pageInfo.endCursor` when `hasNextPage` is `true`, or `null` when you have reached the last page.

To fetch the next page, pass `?after=<nextCursor>` on your next request.

#### Example Request

```bash
curl "http://localhost:3000/api/products?first=2&status=ACTIVE"
```

#### Response (`200 OK`)

```json
{
  "products": [
    {
      "id": "8472910384712",
      "gid": "gid://shopify/Product/8472910384712",
      "title": "Naked & Raw Coffee Body Scrub",
      "description": "Exfoliating coffee body scrub.",
      "status": "ACTIVE",
      "vendor": "mCaffeine",
      "productType": "Body Scrub",
      "tags": ["coffee", "skincare"],
      "variants": [
        {
          "id": "45829103847120",
          "gid": "gid://shopify/ProductVariant/45829103847120",
          "title": "Default Title",
          "sku": "MC-SCRUB-100",
          "price": "449.00",
          "compareAtPrice": "499.00",
          "inventoryItemId": "gid://shopify/InventoryItem/4792018374612",
          "inventoryQuantity": 50
        }
      ]
    }
  ],
  "pageInfo": {
    "hasNextPage": true,
    "endCursor": "eyJsYXN0X2lkIjo4NDcyOTEwMzg0NzEyLCJsYXN0X3ZhbHVlIjoiODQ3MjkxMDM4NDcxMiJ9"
  },
  "nextCursor": "eyJsYXN0X2lkIjo4NDcyOTEwMzg0NzEyLCJsYXN0X3ZhbHVlIjoiODQ3MjkxMDM4NDcxMiJ9"
}
```

---

## 3. Create Product

### `POST /api/products`

Creates a product via `productCreate`, updates/creates variants via `productVariantsBulkUpdate` / `productVariantsBulkCreate`, and sets on-hand inventory via `inventorySetQuantities` (`@idempotent`) when `DEFAULT_LOCATION_ID` is configured.

> **Why inventory is set in a separate step:** Shopify decouples catalog data (`Product` / `ProductVariant`) from stock levels (`InventoryItem` × `Location`). Stock quantities cannot be passed on `productCreate` and must be set with `inventorySetQuantities`.

#### Request Body Schema (Zod)

| Field | Type | Required | Constraints / Default |
|-------|------|----------|-----------------------|
| `title` | `string` | **Yes** | `min(1)` |
| `descriptionHtml` | `string` | No | — |
| `vendor` | `string` | No | — |
| `productType` | `string` | No | — |
| `tags` | `string[]` | No | — |
| `status` | `enum` | No | `'ACTIVE' \| 'DRAFT' \| 'ARCHIVED'`, defaults to `'DRAFT'` |
| `variants` | `array` | No | If provided, `min(1)` items |
| `variants[].title` | `string` | No | Option/variant label |
| `variants[].sku` | `string` | No | — |
| `variants[].price` | `string` | **Yes** (per variant) | Regex `/^\d+(\.\d{1,2})?$/` (e.g. `"449.00"`) |
| `variants[].compareAtPrice` | `string \| null` | No | Regex `/^\d+(\.\d{1,2})?$/` |
| `variants[].inventoryQuantity` | `integer` | No | `min(0)` |

#### Example Request

```bash
curl -X POST http://localhost:3000/api/products \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Espresso Coffee Body Wash",
    "descriptionHtml": "<p>Energizing coffee body wash.</p>",
    "vendor": "mCaffeine",
    "productType": "Body Wash",
    "tags": ["coffee", "body-wash"],
    "status": "ACTIVE",
    "variants": [
      {
        "title": "300ml",
        "sku": "MC-BW-300",
        "price": "399.00",
        "compareAtPrice": "449.00",
        "inventoryQuantity": 40
      }
    ]
  }'
```

#### Response (`201 Created`)

```json
{
  "id": "8472910999123",
  "gid": "gid://shopify/Product/8472910999123",
  "title": "Espresso Coffee Body Wash",
  "description": "Energizing coffee body wash.",
  "status": "ACTIVE",
  "vendor": "mCaffeine",
  "productType": "Body Wash",
  "tags": ["coffee", "body-wash"],
  "variants": [
    {
      "id": "45829109991230",
      "gid": "gid://shopify/ProductVariant/45829109991230",
      "title": "Default Title",
      "sku": null,
      "price": "399.00",
      "compareAtPrice": "449.00",
      "inventoryItemId": "gid://shopify/InventoryItem/4792018999123",
      "inventoryQuantity": 40
    }
  ]
}
```

---

## 4. Update Product

### `PUT /api/products/:id`

Updates top-level product fields (`productUpdate`), variant prices (`productVariantsBulkUpdate`), and/or inventory quantities (`inventorySetQuantities`).

`:id` may be either a numeric Shopify ID (`8472910999123`) or a full GID (`gid://shopify/Product/8472910999123`).

#### Request Body Schema (Zod)

All fields are optional:

| Field | Type | Constraints |
|-------|------|-------------|
| `title` | `string` | — |
| `descriptionHtml` | `string` | — |
| `vendor` | `string` | — |
| `productType` | `string` | — |
| `tags` | `string[]` | — |
| `status` | `enum` | `'ACTIVE' \| 'DRAFT' \| 'ARCHIVED'` |
| `variants` | `array` | Array of variant update objects |
| `variants[].id` | `string` | **Required** per variant object (`min(1)`), numeric ID or GID |
| `variants[].price` | `string` | Regex `/^\d+(\.\d{1,2})?$/` |
| `variants[].compareAtPrice` | `string \| null` | — |
| `variants[].inventoryQuantity` | `integer` | `min(0)` |

#### Example Request

```bash
curl -X PUT http://localhost:3000/api/products/8472910999123 \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Espresso Coffee Body Wash (Updated)",
    "variants": [
      {
        "id": "45829109991230",
        "price": "349.00",
        "inventoryQuantity": 25
      }
    ]
  }'
```

#### Response (`200 OK`)

Returns the updated mapped product object (same shape as `POST /api/products`).

---

## 5. Product Update Webhook

### `POST /api/webhooks/products-update`

Receives Shopify `products/update` webhook deliveries. Mounted with `express.raw({ type: 'application/json' })` **before** `express.json()` so the exact raw request bytes are preserved for HMAC-SHA256 verification.

#### Expected Headers

| Header | Required | Description |
|--------|----------|-------------|
| `X-Shopify-Hmac-Sha256` | **Yes** | Base64-encoded HMAC-SHA256 of raw request body using `SHOPIFY_WEBHOOK_SECRET` |
| `X-Shopify-Webhook-Id` | Recommended | Unique delivery ID used for SQLite-backed idempotency/deduplication |
| `X-Shopify-Topic` | Recommended | Defaults to `products/update` if omitted |
| `X-Shopify-Shop-Domain` | Recommended | Source store domain |

#### Payload Schema (Zod)

```js
z.object({
  id: z.number().or(z.string()),
  title: z.string().optional(),
  status: z.string().optional(),
  updated_at: z.string().optional(),
}).passthrough()
```

#### Verification & Delivery Flow

1. **HMAC Verification:** Computes `crypto.createHmac('sha256', SHOPIFY_WEBHOOK_SECRET).update(rawBody).digest('base64')` and compares using `crypto.timingSafeEqual()`. Returns `401` if missing or mismatched.
2. **JSON Parse & Zod Validation:** Parses raw buffer as JSON and validates against `WebhookPayloadSchema`. Returns `400` on invalid JSON or schema failure.
3. **Deduplication:** Checks SQLite (`findDelivery(webhookId)` / `insertDelivery(...)`). If already seen, immediately returns `200 OK` with `{ "received": true, "duplicate": true }`.
4. **Immediate Ack:** Responds `200 OK` (`{ "received": true }`) well within Shopify's 5-second timeout, then processes asynchronously via `setImmediate()`.

#### Responses

- **First delivery (`200 OK`):**
  ```json
  { "received": true }
  ```
- **Duplicate delivery (`200 OK`):**
  ```json
  { "received": true, "duplicate": true }
  ```

---

## Error Codes

| Status | Meaning | When Returned | Example Body |
|--------|---------|---------------|--------------|
| `400` | Validation Error | Invalid JSON body or Zod schema validation failure | `{ "error": "Validation failed", "details": [...] }` |
| `401` | Unauthorized / Bad HMAC | Missing or invalid `X-Shopify-Hmac-Sha256` signature on webhook | `{ "error": "Invalid HMAC signature" }` |
| `404` | Not Found | Unknown route, or `PUT /api/products/:id` where product does not exist | `{ "error": "Product not found" }` |
| `409` | Conflict | Resource state conflict (e.g., concurrent modification / duplicate constraint) | `{ "error": "Conflict" }` |
| `422` | Semantic / User Error | Shopify GraphQL `userErrors` (e.g., invalid field value or business rule rejection) | `{ "error": "...", "details": [...] }` |
| `429` | Rate Limited | Shopify Admin API throttle limit exceeded after retries | `{ "error": "Rate limited by Shopify" }` |
| `502` | Bad Gateway (Shopify Error) | Upstream Shopify GraphQL/OAuth request failed or returned unexpected error | `{ "error": "Shopify upstream error" }` |
| `503` | Service Unavailable | Upstream Shopify service temporarily unavailable or missing configuration | `{ "error": "Service unavailable" }` |
