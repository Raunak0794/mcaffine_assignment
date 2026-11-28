# Shopify Full-Stack Assignment

A 3-part Shopify engineering assignment covering Dawn theme customization, GraphQL Admin API product & inventory management, and centralized webhook-driven Master Logs with IST timezone normalization and diff tracking.

---

## Project Overview

| Part | Directory | Stack | Summary |
|------|-----------|-------|---------|
| **Part 1 — Theme Section** | [`part1-theme/`](./part1-theme/) | Shopify Liquid (Dawn-compatible), CSS Scroll-Snap, Vanilla JS Custom Element | Multi-purpose listing section (`multi-listing.liquid`) supporting **Products**, **Collections**, **Blog Articles**, and **Pages** with responsive horizontal slider, multi-instance scoping, metafield badges, and accessibility support. |
| **Part 2 — Product Management API** | [`part2-api/`](./part2-api/) | Node.js, Express, Zod, SQLite, Shopify Admin GraphQL API (`2026-10`) | REST wrapper over Shopify GraphQL Admin API (`GET /api/products`, `POST /api/products`, `PUT /api/products/:id`) with OAuth 2.0 Client Credentials token management, separate `inventorySetQuantities` (`@idempotent`), and HMAC-verified `products/update` webhook ingestion. |
| **Part 3 — Master Logs MVP** | [`part3-master-logs/`](./part3-master-logs/) | Node.js, Express, PostgreSQL, AES-256-GCM, Web UI | Centralized audit & change-log service capturing Shopify webhooks (products, collections, discounts, themes) and CI/CD deployment events, enriching actor info via Shopify Events API, computing field-level diffs, and rendering timestamps in **IST (UTC+5:30)**. |

---

## Submission Checklist

Legend: ✅ Code built & locally verifiable | ⬜ Built, requires external service / DB | 🔲 Requires live Shopify Development Store

| Item | Status | Notes |
|------|--------|-------|
| Part 1: `multi-listing.liquid` + 5 card/placeholder snippets | ✅ | Built in `part1-theme/sections/` and `part1-theme/snippets/` |
| Part 1: Scroll-snap CSS & multi-instance JS (`section-multi-listing.css/js`) | ✅ | Scoped per `data-section-id`, handles `shopify:section:load` / `unload` |
| Part 1: Dawn JSON templates (`index`, `collection`, `product`, `page`) & i18n | ✅ | Built in `part1-theme/templates/` and `part1-theme/locales/` |
| Part 1: Theme architecture & Q&A notes | ✅ | See [`part1-theme/NOTES.md`](./part1-theme/NOTES.md) |
| Part 1: `shopify theme check` | ✅ | `11 files inspected with no offenses found` |
| Part 1: `shopify theme dev` & visual screenshots | ✅ | Verified via `local-harness.html` (4 content types, 2 instances, 1280px & 320px no-overflow screenshots in `docs/screenshots/`) |
| Part 2: OAuth Client Credentials `tokenManager.js` + `graphqlClient.js` | ✅ | Built & verified live against `mcaffine-assignment-dev.myshopify.com` |
| Part 2: Product CRUD routes (`GET`, `POST`, `PUT /api/products`) + Zod | ✅ | Built in `part2-api/src/routes/products.js` |
| Part 2: HMAC-verified `POST /api/webhooks/products-update` + SQLite dedup | ✅ | Built in `part2-api/src/routes/webhooks.js` and `part2-api/src/db/sqlite.js` |
| Part 2: Metafield setup & seed data scripts | ✅ | Seeded 10 products, 4 collections, 6 articles, 4 pages, 4 metafields on dev store |
| Part 2: Automated unit/integration tests (mocked with `nock`) | ✅ | `cd part2-api && npm test` (4/4 suites, 22/22 tests passed) |
| Part 2: Live verification against dev store | ✅ | `GET` 200, `POST` 201, `PUT` 200 — saved in `docs/screenshots/part2-live-api-results.txt` |
| Part 3: PostgreSQL schema migrations & AES-256-GCM token encryption | ✅ | Applied `001` & `002` migrations on local PostgreSQL 18; store token encrypted & stored |
| Part 3: Webhook ingestion, Events API enrichment, diff engine, IST UI | ✅ | Built in `part3-master-logs/src/` and `part3-master-logs/public/` |
| Part 3: Live webhook delivery via tunnel & dashboard screenshots | ✅ | Live `products/update` webhooks via `cloudflared` tunnel + `deployment_pipeline` event; screenshots in `docs/screenshots/` |
| Top-level docs (`README.md`, `docs/API.md`, `docs/LIMITATIONS.md`, `.env.example`, `.gitignore`) | ✅ | Complete |

---

## Per-Part Documentation

- **Part 1 (Theme):** [`part1-theme/NOTES.md`](./part1-theme/NOTES.md) — Section schema, template JSON wiring, unpublished item handling, image optimization.
- **Part 2 (API):** [`docs/API.md`](./docs/API.md) — Full endpoint reference, Zod schemas, error codes, webhook HMAC verification, cursor pagination.
- **Part 3 (Master Logs):** [`part3-master-logs/`](./part3-master-logs/) — Migrations, webhook registration script, dashboard UI.
- **API Research Notes:** [`docs/API_NOTES.md`](./docs/API_NOTES.md) — Verified Shopify `2026-10` Admin API behaviors and breaking changes.
- **Limitations:** [`docs/LIMITATIONS.md`](./docs/LIMITATIONS.md) — Honest breakdown of Shopify API constraints and proposed/simulated features.
- **Screenshots:** [`docs/screenshots/README.md`](./docs/screenshots/README.md) — Required store verification screenshots checklist.

---

## Human-Only Steps (§7) — Dev Store & Live Verification

These steps require a browser, your Shopify Partner account, and cannot be automated offline:

1. **Create a Shopify Partner account & Development Store**
   - Go to [partners.shopify.com](https://partners.shopify.com) → click **"Create account"** → verify your email.
   - Open the **Dev Dashboard** → click **"Stores"** → **"Add store"** → select **"Development store"**.
   - Fill in a store name → click **"Save"** → note down your store domain (`yourstorename.myshopify.com`).

2. **Create & install the Custom App**
   - In the **Dev Dashboard** → click **"Apps"** → **"Create app"** → choose **"Custom app"** → name it → save.
   - Go to **"API access"** → configure the following Admin API scopes:
     `read_products`, `write_products`, `read_inventory`, `write_inventory`, `read_locations`, `read_discounts`, `write_discounts`, `read_themes`, `read_orders`
   - Click **"Install app"** on your development store.
   - Copy the **Client ID** and **Client Secret** → paste them into `part2-api/.env` and `part3-master-logs/.env` (**NEVER** commit `.env` files to git).

3. **Install Shopify CLI & preview Part 1 theme**
   ```bash
   npm install -g @shopify/cli @shopify/theme
   shopify auth login
   cd part1-theme
   shopify theme dev --store yourstorename.myshopify.com
   ```

4. **Start a tunnel & register Part 3 webhooks**
   ```bash
   npx cloudflared tunnel --url http://localhost:4000
   ```
   - Copy the generated `https://*.trycloudflare.com` URL and paste it as `TUNNEL_URL` in `part3-master-logs/.env`.
   - From `part3-master-logs/`, run:
   ```bash
   node scripts/register-webhooks.js
   ```

5. **Run metafield setup & seed data (Part 2)**
   ```bash
   cd part2-api
   node scripts/setup-metafields.js
   node scripts/seed-data.js
   ```
   - Open **Shopify Admin** and verify the seeded products, collections, blog articles, and pages appear.

6. **Record screen demo**
   - Open **Shopify Admin** → edit a product's price and save.
   - Watch the **Part 3 Master Logs dashboard** (`http://localhost:4000`) display the incoming webhook event with its **IST timestamp** and **before/after diff**.

7. **Push to Git**
   ```bash
   git add .
   git commit -m "Complete Shopify assignment"
   git push
   ```
   - Verify `git status` confirms all `.env` files and `*.sqlite` / `*.db` files are excluded by `.gitignore`.

---

## Quick Start

### Part 1 — Theme Section
Requires Shopify CLI and a development store:
```bash
cd part1-theme
shopify theme dev --store yourstorename.myshopify.com
```

### Part 2 — Product Management API
```bash
cd part2-api
npm install
cp .env.example .env   # Fill in SHOPIFY_STORE_DOMAIN, CLIENT_ID, CLIENT_SECRET, etc.
npm test               # Run mocked Jest + Supertest suite
npm start              # Starts API on http://localhost:3000
```

### Part 3 — Master Logs MVP
Requires Node.js >= 20 and PostgreSQL:
```bash
cd part3-master-logs
npm install
cp .env.example .env   # Fill in DATABASE_URL, ENCRYPTION_KEY, Shopify credentials
npm run migrate        # Run PostgreSQL migrations
npm test               # Run Jest test suite
npm start              # Starts Master Logs server & UI
```

---

## 10-Question Technical Walkthrough

1. **How does `multi-listing.liquid` stay safe when multiple instances are placed on the same page?**  
   Every CSS selector and JS initialization is scoped to the section wrapper's unique `data-section-id` (`{{ section.id }}`). In [`part1-theme/assets/section-multi-listing.js`](./part1-theme/assets/section-multi-listing.js), the custom element / initializer binds listeners only to its own root element and cleans up `ResizeObserver` and listeners on `shopify:section:unload`, re-initializing on `shopify:section:load`.

2. **How are all 4 content types (products, collections, articles, pages) handled without hardcoded data?**  
   [`part1-theme/sections/multi-listing.liquid`](./part1-theme/sections/multi-listing.liquid) uses a `content_type` schema setting (`products`, `collections`, `articles`, `pages`) and dispatches to dedicated snippets: [`ml-card-product.liquid`](./part1-theme/snippets/ml-card-product.liquid), [`ml-card-collection.liquid`](./part1-theme/snippets/ml-card-collection.liquid), [`ml-card-article.liquid`](./part1-theme/snippets/ml-card-article.liquid), and [`ml-card-page.liquid`](./part1-theme/snippets/ml-card-page.liquid). Pages use section blocks because Shopify schemas do not have a `page_list` picker type.

3. **How does Part 2 authenticate with Shopify without a static `shpat_` token?**  
   [`part2-api/src/auth/tokenManager.js`](./part2-api/src/auth/tokenManager.js) implements the OAuth 2.0 `client_credentials` grant against `https://{shop}.myshopify.com/admin/oauth/access_token`, caches the 24-hour token in memory, and proactively refreshes it with a 5-minute buffer before expiry (or on `401`).

4. **Why isn't `inventoryQuantity` set directly inside `productCreate` or `productVariantsBulkCreate`?**  
   Shopify decouples product catalog data from multi-location inventory. As documented in [`part2-api/src/routes/products.js`](./part2-api/src/routes/products.js), `POST /api/products` creates the product and variants first, collects each variant's `inventoryItem.id`, and then calls `inventorySetQuantities` with `locationId`, `@idempotent`, and `changeFromQuantity: null` (`compareQuantity: null` in older schemas; see [`docs/API_NOTES.md`](./docs/API_NOTES.md)).

5. **How does `GET /api/products` handle pagination?**  
   [`part2-api/src/routes/products.js`](./part2-api/src/routes/products.js) forwards `first` (capped at `250`) and `after` to Shopify's `products(first: $first, after: $after, query: $query)` GraphQL query and returns `pageInfo` (`hasNextPage`, `endCursor`) plus a convenience `nextCursor` field.

6. **How is Shopify webhook HMAC verification implemented without Express corrupting the body?**  
   In [`part2-api/src/index.js`](./part2-api/src/index.js), `express.raw({ type: 'application/json' })` is mounted specifically on `/api/webhooks/products-update` **before** `express.json()`. [`part2-api/src/routes/webhooks.js`](./part2-api/src/routes/webhooks.js) then computes HMAC-SHA256 over the raw `Buffer` and compares it with `X-Shopify-Hmac-Sha256` using `crypto.timingSafeEqual()`.

7. **How are duplicate webhook deliveries prevented?**  
   [`part2-api/src/routes/webhooks.js`](./part2-api/src/routes/webhooks.js) extracts `X-Shopify-Webhook-Id` and checks/inserts it into SQLite via [`part2-api/src/db/sqlite.js`](./part2-api/src/db/sqlite.js). Duplicate deliveries immediately return `200 OK` (`{ received: true, duplicate: true }`) without re-running downstream processing.

8. **How does Part 3 protect stored store credentials at rest?**  
   [`part3-master-logs/src/services/encryption.js`](./part3-master-logs/src/services/encryption.js) encrypts sensitive tokens using AES-256-GCM with `ENCRYPTION_KEY` before persisting to PostgreSQL via [`part3-master-logs/src/db/postgres.js`](./part3-master-logs/src/db/postgres.js).

9. **Why does Part 3 show `"Staff (name unavailable)"` for admin edits instead of a staff member's name?**  
   Shopify's GraphQL `Event` interface only exposes `attributeToUser` (Boolean) and `attributeToApp` / `appTitle` — it never exposes the staff user's name or ID. See [`docs/LIMITATIONS.md`](./docs/LIMITATIONS.md) and [`docs/API_NOTES.md`](./docs/API_NOTES.md).

10. **What happens if a Shopify `userErrors` array or GraphQL error is returned?**  
    [`part2-api/src/shopify/graphqlClient.js`](./part2-api/src/shopify/graphqlClient.js) inspects GraphQL responses for rate limits (`429`), upstream failures (`502`/`503`), and `userErrors` (`422`), forwarding structured errors to the global error handler in [`part2-api/src/index.js`](./part2-api/src/index.js) without ever logging secrets or tokens.
