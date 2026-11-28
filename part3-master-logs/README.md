# Part 3 — Centralized Master Logs MVP

Centralized audit-log service for Shopify stores (API version `2026-10`, client credentials grant). Ingests Shopify webhooks (`products/*`, `collections/*`, `discounts/*`, `themes/*`, `app/uninstalled`) and CI/CD theme deployment events, computes field-level snapshot diffs, enriches actor metadata via the Admin GraphQL `events` API, and serves a filterable IST dashboard + CSV export.

## 1. Prerequisites
- Node.js `>= 20`
- PostgreSQL `>= 14` (SQLite fallback documented below)
- Optional: `cloudflared` or `ngrok` for receiving live Shopify webhooks locally

## 2. Install & Configure

```bash
cd part3-master-logs
npm install
cp .env.example .env
```

Generate a 32-byte encryption key for AES-256-GCM token storage:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Set `DATABASE_URL`, `ENCRYPTION_KEY`, `SHOPIFY_CLIENT_SECRET`, and `DEPLOYMENT_WEBHOOK_SECRET` in `.env`.

### PostgreSQL Setup

```bash
createdb master_logs
npm run migrate
```

> **SQLite Fallback Note:** For local-only evaluation without PostgreSQL, the schema in `migrations/001_initial_schema.sql` can be adapted to SQLite by replacing `UUID` / `JSONB` / `TEXT[]` with `TEXT` and `gen_random_uuid()` with application-generated UUIDs (`uuid` package). Production deployments should always use PostgreSQL for `JSONB`, `GIN` trigram search, and transactional `FOR UPDATE SKIP LOCKED` / inbox polling.

## 3. Run

```bash
npm start
# or with auto-reload:
npm run dev
```

Dashboard: `http://localhost:4000/login.html`

## 4. Tunnel Setup & Webhook Registration

```bash
cloudflared tunnel --url http://localhost:4000
# Copy the https://*.trycloudflare.com URL into TUNNEL_URL in .env
SHOP_DOMAIN=your-store.myshopify.com ACCESS_TOKEN=shpat_... npm run register-webhooks
```

## 5. Offline Event Simulation

```bash
npm run simulate
```

Sends HMAC-signed `products/create`, `products/update`, `collections/update`, `discounts/create`, `themes/publish`, and `deployment_pipeline` events to `localhost:4000`.

## 6. Run Tests

```bash
npm test
```
