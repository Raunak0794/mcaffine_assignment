# Part 2 — Shopify Product Management API

Node.js (v20+) & Express REST facade over the **Shopify GraphQL Admin API (`2026-10`)**, with OAuth 2.0 client credentials caching, cost-aware throttling & exponential backoff, Zod request validation, and an HMAC-verified, idempotent Shopify webhook receiver backed by SQLite.

## Prerequisites

- Node.js `>= 20.0.0`
- npm

## Installation

```bash
cd part2-api
npm install
```

## Configuration

Copy `.env.example` to `.env` and fill in your Shopify app credentials:

```bash
cp .env.example .env
```

| Variable | Description |
| --- | --- |
| `SHOPIFY_STORE_DOMAIN` | Your store domain (e.g. `your-store.myshopify.com`) |
| `SHOPIFY_CLIENT_ID` | App Client ID for OAuth 2.0 `client_credentials` grant |
| `SHOPIFY_CLIENT_SECRET` | App Client Secret |
| `SHOPIFY_ADMIN_ACCESS_TOKEN` | Optional dev shortcut static token (bypasses OAuth when set) |
| `SHOPIFY_API_VERSION` | Pinned to `2026-10` |
| `SHOPIFY_WEBHOOK_SECRET` | Webhook signing secret for HMAC-SHA256 verification |
| `DEFAULT_LOCATION_ID` | Shopify Location GID (`gid://shopify/Location/...`) for inventory updates |
| `PORT` | HTTP server port (default `3000`) |

## Required Shopify API Scopes

- `read_products`, `write_products`
- `read_inventory`, `write_inventory`
- `read_locations`
- `write_content` / `read_content` (if running Part 1 seed scripts)

## API Version Decision

Pinned to **`2026-10`** across all GraphQL Admin API calls (`/admin/api/2026-10/graphql.json`). Using GraphQL exclusively avoids Shopify's deprecated REST product/variant endpoints and aligns with Shopify's modern `productCreate`, `productVariantsBulkCreate`, `productVariantsBulkUpdate`, and `@idempotent` `inventorySetQuantities` mutations.

## Running the Server

```bash
# Production
npm start

# Development (nodemon auto-reload)
npm run dev
```

## Running Tests

```bash
npm test
```

All tests use `nock` and an in-memory SQLite database (`:memory:`) so no live Shopify store is required.

## Endpoints

- `GET /api/products?first=10&after=<cursor>&status=ACTIVE&query=<search>`
- `POST /api/products`
- `PUT /api/products/:id`
- `POST /api/webhooks/products-update`
- `GET /health`

See `postman/collection.json` and `postman/environment.example.json` for ready-to-import Postman examples.
