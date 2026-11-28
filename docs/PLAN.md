# Project Plan — Shopify Technical Assignment

**Due:** 2026-11-28 10:00 PM IST  
**Evaluator priority:** Accuracy and honesty over coverage. Verified facts only.

---

## Repo Layout

```
/
├── part1-theme/
│   ├── sections/
│   │   └── multi-listing.liquid          # Main multipurpose listing section
│   ├── snippets/
│   │   ├── ml-card-product.liquid        # Product card
│   │   ├── ml-card-collection.liquid     # Collection card
│   │   ├── ml-card-article.liquid        # Article card
│   │   ├── ml-card-page.liquid           # Page card
│   │   └── ml-placeholder-svg.liquid     # SVG placeholder
│   ├── assets/
│   │   ├── section-multi-listing.css
│   │   └── section-multi-listing.js
│   ├── templates/
│   │   ├── index.json                    # Home page — includes multi-listing
│   │   ├── collection.json
│   │   ├── product.json
│   │   └── page.json
│   ├── locales/
│   │   └── en.default.json
│   ├── config/
│   │   └── settings_schema.json
│   └── NOTES.md
│
├── part2-api/
│   ├── src/
│   │   ├── index.js                      # Express entry point
│   │   ├── auth/
│   │   │   └── tokenManager.js           # Client-credentials token caching
│   │   ├── shopify/
│   │   │   └── graphqlClient.js          # Central wrapper with retry/throttle
│   │   ├── routes/
│   │   │   ├── products.js               # GET/POST/PUT /api/products
│   │   │   └── webhooks.js               # POST /api/webhooks/products-update
│   │   ├── middleware/
│   │   │   └── validate.js               # Zod validation middleware
│   │   └── db/
│   │       └── sqlite.js                 # SQLite for webhook idempotency
│   ├── graphql/
│   │   ├── products.graphql
│   │   ├── productCreate.graphql
│   │   ├── productUpdate.graphql
│   │   ├── productVariantsBulkCreate.graphql
│   │   ├── productVariantsBulkUpdate.graphql
│   │   ├── inventorySetQuantities.graphql
│   │   ├── locations.graphql
│   │   └── metafieldDefinitionCreate.graphql
│   ├── scripts/
│   │   ├── setup-metafields.js           # Creates metafield definitions via GraphQL
│   │   └── seed-data.js                  # Creates ≥8 products, 4 collections, 6 articles, 4 pages
│   ├── tests/
│   │   ├── hmac.test.js
│   │   ├── products.test.js
│   │   ├── webhooks.test.js
│   │   └── pagination.test.js
│   ├── postman/
│   │   ├── collection.json
│   │   └── environment.example.json
│   ├── .env.example
│   ├── package.json
│   └── README.md
│
├── part3-master-logs/
│   ├── src/
│   │   ├── index.js                      # Express entry point
│   │   ├── auth/
│   │   │   └── authMiddleware.js         # API key auth + user-store permissions
│   │   ├── routes/
│   │   │   ├── stores.js                 # POST /api/stores/connect, GET /api/stores
│   │   │   ├── webhooks.js               # POST /api/webhooks/shopify
│   │   │   ├── activities.js             # GET /api/activities + summary + export
│   │   │   └── integrations.js           # POST /api/integrations/deployments
│   │   ├── workers/
│   │   │   └── eventProcessor.js         # Job queue worker loop
│   │   ├── services/
│   │   │   ├── classifier.js             # Categorize/normalize events
│   │   │   ├── snapshotDiff.js           # Compare current vs last snapshot
│   │   │   ├── actorEnricher.js          # Events API enrichment step
│   │   │   └── encryption.js             # AES-256-GCM for stored tokens
│   │   └── db/
│   │       └── postgres.js               # pg connection pool
│   ├── migrations/
│   │   ├── 001_initial_schema.sql
│   │   └── 002_snapshot_tables.sql
│   ├── public/
│   │   ├── index.html                    # Dashboard SPA
│   │   ├── login.html
│   │   ├── app.js
│   │   └── styles.css
│   ├── scripts/
│   │   ├── simulate-event.js             # Sends HMAC-signed sample events
│   │   └── register-webhooks.js          # Registers webhooks via GraphQL
│   ├── tests/
│   │   ├── hmac.test.js
│   │   ├── dedupe.test.js
│   │   ├── outOfOrder.test.js
│   │   ├── diff.test.js
│   │   ├── tenantIsolation.test.js
│   │   ├── csvExport.test.js
│   │   └── classifier.test.js
│   ├── .env.example
│   ├── package.json
│   └── README.md
│
├── docs/
│   ├── API_NOTES.md                      # Verified Shopify API facts
│   ├── PLAN.md                           # This file
│   ├── API.md                            # Part 2 endpoint documentation
│   ├── ARCHITECTURE.md                   # System architecture + Mermaid diagram
│   ├── LIMITATIONS.md                    # Verified vs assumed vs proposed
│   ├── screenshots/                      # Test evidence
│   └── sample-payloads/                  # Redacted webhook payloads
│
├── .github/
│   └── workflows/
│       └── deploy-notify.yml             # Sample GitHub Actions → Part 3 integration
│
├── .gitignore
├── .env.example                          # Top-level combined placeholders
└── README.md                             # Submission checklist + per-part links
```

---

## API Scopes Required

| Scope | Used By |
|-------|---------|
| `read_products` | Part 2 GET, Part 3 webhooks, seed script |
| `write_products` | Part 2 POST/PUT |
| `read_inventory` | Part 2 GET |
| `write_inventory` | Part 2 POST/PUT |
| `read_locations` | Part 2 (resolve locationId) |
| `read_discounts` | Part 3 webhooks |
| `write_discounts` | Part 3 (optional, for creating test discounts) |
| `read_themes` | Part 3 webhooks |
| `read_orders` | Part 3 Events API enrichment |

---

## Endpoints

### Part 2
| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/products` | List with cursor pagination, status/query filter |
| POST | `/api/products` | Create product + variants + inventory |
| PUT | `/api/products/:id` | Update product fields, variants, stock |
| POST | `/api/webhooks/products-update` | Verified webhook receiver |

### Part 3
| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/stores/connect` | Onboard store (save encrypted token) |
| GET | `/api/stores` | List connected stores for current user |
| POST | `/api/webhooks/shopify` | Unified webhook receiver (all topics) |
| GET | `/api/activities` | Filtered, paginated activity log |
| GET | `/api/activities/:id` | Single activity with diff + raw payload |
| GET | `/api/activities/summary` | Aggregate tiles |
| GET | `/api/activities/export` | CSV export (CSV-injection-safe) |
| POST | `/api/integrations/deployments` | Simulated CI/CD deploy events |

---

## Database Schema (Part 3)

### `stores`
```sql
id UUID PK, shop_domain TEXT UNIQUE, encrypted_token TEXT,
encryption_iv TEXT, encryption_tag TEXT, scopes TEXT,
installed_at TIMESTAMPTZ, uninstalled_at TIMESTAMPTZ
```

### `users`
```sql
id UUID PK, email TEXT UNIQUE, api_key_hash TEXT, created_at TIMESTAMPTZ
```

### `user_store_access`
```sql
user_id UUID FK, store_id UUID FK, granted_at TIMESTAMPTZ
-- Tenant isolation: every query filters on this join
```

### `webhook_deliveries`
```sql
id UUID PK, webhook_id TEXT UNIQUE, -- X-Shopify-Webhook-Id for dedup
store_id UUID FK, topic TEXT, shop_domain TEXT,
raw_payload JSONB, headers JSONB,
received_at TIMESTAMPTZ, triggered_at TIMESTAMPTZ
```

### `events_inbox`
```sql
id UUID PK, delivery_id UUID FK,
status TEXT CHECK(status IN ('pending','processing','done','failed','dead')),
retry_count INT DEFAULT 0, next_retry_at TIMESTAMPTZ,
error TEXT, created_at TIMESTAMPTZ, processed_at TIMESTAMPTZ
```

### `resource_snapshots`
```sql
id UUID PK, store_id UUID FK, resource_type TEXT, resource_id TEXT,
snapshot JSONB, snapshot_at TIMESTAMPTZ,
source_webhook_id TEXT, updated_at_shopify TIMESTAMPTZ,
UNIQUE(store_id, resource_type, resource_id)
```

### `actors`
```sql
id UUID PK, store_id UUID FK, actor_type TEXT, identifier TEXT,
display_name TEXT, attribution_confidence TEXT
```

### `activities`
```sql
id UUID PK, store_id UUID FK, delivery_id UUID FK,
category TEXT, action TEXT, resource_type TEXT, resource_id TEXT,
resource_name TEXT, actor_id UUID FK NULLABLE,
actor_type TEXT, actor_display TEXT, attribution_confidence TEXT,
source TEXT, surface TEXT,
event_timestamp_utc TIMESTAMPTZ, received_at_utc TIMESTAMPTZ,
changed_fields TEXT[], previous_values JSONB, updated_values JSONB,
is_out_of_order BOOLEAN DEFAULT false,
raw_payload_ref UUID FK, -- points to webhook_deliveries
created_at TIMESTAMPTZ
```

---

## Test Matrix

### Part 1 — Theme
| Test | Method | Status |
|------|--------|--------|
| Products content type renders | shopify theme dev + screenshot | Requires store |
| Collections content type renders | shopify theme dev + screenshot | Requires store |
| Articles content type renders | shopify theme dev + screenshot | Requires store |
| Pages content type renders | shopify theme dev + screenshot | Requires store |
| Mobile 320px no overflow | Chrome DevTools responsive | Requires store |
| Two instances on one page | shopify theme dev | Requires store |
| theme check clean | shopify theme check | Requires CLI |
| Fallback placeholder shown | Local HTML harness | Done |
| Slider arrows/disabled states | Local HTML harness | Done |
| Reduced motion respected | Local HTML harness | Done |
| Multi-instance isolation | Local HTML harness | Done |

### Part 2 — API
| Test | Type | Framework |
|------|------|-----------|
| HMAC valid signature | Unit | Jest + supertest |
| HMAC invalid signature | Unit | Jest + supertest |
| HMAC tampered body | Unit | Jest + supertest |
| Duplicate webhook delivery | Unit | Jest + supertest |
| Pagination cursor loop | Unit | Jest + nock |
| Throttle retry backoff | Unit | Jest + nock |
| userErrors mapping | Unit | Jest + nock |
| Zod validation failures | Unit | Jest + supertest |
| Token never logged | Unit | Jest (log spy) |
| Live GET /api/products | Live (dev store) | curl / Postman |
| Live POST /api/products | Live (dev store) | curl / Postman |
| Live PUT /api/products/:id | Live (dev store) | curl / Postman |

### Part 3 — Master Logs
| Test | Type | Framework |
|------|------|-----------|
| HMAC verification | Unit | Jest |
| Duplicate delivery dedup | Unit | Jest |
| Out-of-order event handling | Unit | Jest |
| Field-level diff computation | Unit | Jest |
| Tenant isolation (user A ≠ store B) | Unit | Jest |
| CSV export injection-safe | Unit | Jest |
| Event classifier | Unit | Jest |
| Simulated event → dashboard row | Integration | simulate-event.js |
| Live Shopify edit → dashboard | Live (dev store + tunnel) | Manual + screenshot |

---

## Human-Only Steps (Checklist)

See README.md §7 for the exact click-by-click instructions. Steps requiring human action:
1. Create Shopify Partner account + Dev Store
2. Create app in Dev Dashboard, configure scopes, install on store, copy credentials to `.env`
3. Install Shopify CLI, `shopify auth login`, `shopify theme dev`
4. Start tunnel (cloudflared/ngrok), register webhooks to tunnel URL
5. Record screen demo, push public repo
