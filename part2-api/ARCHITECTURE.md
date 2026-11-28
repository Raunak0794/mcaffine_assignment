# Architecture — Part 2 Shopify Product Management API

## Overview

`part2-api` is an Express service that exposes clean REST endpoints for product management and webhook ingestion while communicating exclusively with Shopify's **GraphQL Admin API (`2026-10`)**.

```
Client / Postman
   │
   ├── GET/POST/PUT /api/products ──► validate (Zod) ──► products.js ──► graphqlClient.js ──► Shopify GraphQL
   │                                                                           │
   │                                                                     tokenManager.js (OAuth 24h cache)
   │
   └── POST /api/webhooks/products-update ──► express.raw() ──► HMAC-SHA256 ──► SQLite dedup ──► 200 OK + async log
```

## Key Design Decisions

### 1. OAuth 2.0 Token Caching (`src/auth/tokenManager.js`)
- Exchanges `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET` at `https://{store}/admin/oauth/access_token` with `grant_type=client_credentials`.
- Caches the token in memory with a **24-hour** TTL and a **5-minute pre-expiry buffer** to refresh proactively before expiration.
- Supports `SHOPIFY_ADMIN_ACCESS_TOKEN` as a local development shortcut.
- Never logs token values.

### 2. Cost-Aware GraphQL Client (`src/shopify/graphqlClient.js`)
- Uses `AbortController` with a **15s timeout** per request.
- Inspects `extensions.cost.throttleStatus` (`currentlyAvailable`, `maximumAvailable`, `restoreRate`) and proactively sleeps when remaining budget drops below 20%.
- Retries up to **5 times** with exponential backoff + jitter (max **32s**) on network errors, HTTP `429`, HTTP `5xx`, `requestedQueryCost > currentlyAvailable`, and top-level `THROTTLED` GraphQL errors.
- Throws structured HTTP `422` errors whenever `userErrors` is non-empty.

### 3. Decoupled Product, Variant, and Inventory Mutations (`src/routes/products.js`)
- Shopify's GraphQL Admin API separates catalog data from inventory levels.
- `POST /api/products` runs:
  1. `productCreate` (creates product + default variant).
  2. `productVariantsBulkUpdate` (sets price on default variant) and `productVariantsBulkCreate` (adds extra variants if `variants.length > 1`).
  3. `inventorySetQuantities` with `@idempotent` and `compareQuantity: null` (`changeFromQuantity: null`) against `DEFAULT_LOCATION_ID`.

### 4. Raw-Body HMAC & Idempotent Webhook Handling (`src/index.js`, `src/routes/webhooks.js`, `src/db/sqlite.js`)
- `express.raw({ type: 'application/json' })` is mounted specifically on `/api/webhooks/products-update` **before** `express.json()` so the exact byte buffer is preserved for `crypto.timingSafeEqual` HMAC-SHA256 verification.
- `X-Shopify-Webhook-Id` is checked against SQLite (`webhook_deliveries` table with a `UNIQUE` constraint). Duplicates return `200 OK` immediately as a no-op.
- Validated webhooks respond `200 OK` immediately and process asynchronously via `setImmediate`.
