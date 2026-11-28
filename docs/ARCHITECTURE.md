# Architecture — Centralized Master Logs (Part 3)

## System Overview

```mermaid
flowchart LR
  Shopify["Shopify Store\n(Webhooks + Events API 2026-10)"] -->|HTTPS POST\nHMAC-SHA256| WebhookRoute["/api/webhooks/shopify\n(express.raw)"]
  GH["GitHub Actions\n(deploy-notify.yml)"] -->|HTTPS POST\nHMAC-SHA256| DeployRoute["/api/integrations/deployments"]
  WebhookRoute -->|Dedupe + Insert| Inbox["PostgreSQL\nwebhook_deliveries + events_inbox"]
  DeployRoute -->|Direct Insert| Activities["PostgreSQL\nactivities"]
  Worker["Event Processor Worker\n(5s Poll + Exponential Backoff)"] -->|Claim Pending| Inbox
  Worker -->|Compute Diff| Snapshots["PostgreSQL\nresource_snapshots"]
  Worker -->|2s Delay + 2 Retries| Shopify
  Worker -->|Write Canonical Log| Activities
  Dashboard["Vanilla JS Dashboard\n(IST + CSV + SSE)"] -->|X-API-Key\nTenant-Isolated JOIN| API["/api/activities & /api/stores"]
  API --> Activities
```

---

## 1. How Stores Onboard, Authenticate & Disconnect

- **Onboarding (`POST /api/stores/connect`)**: Authenticated via API key (`X-API-Key` or `Authorization: Bearer`). Validates `shop_domain` (`*.myshopify.com`), `access_token` (obtained via Shopify client credentials grant for API `2026-10`), and `scopes`.
- **Token Encryption**: The access token is encrypted at rest using **AES-256-GCM** (`src/services/encryption.js`) with a 32-byte `ENCRYPTION_KEY` and a fresh 12-byte random IV per write. Plaintext tokens are never logged or returned by any API endpoint.
- **Tenant Linking**: A row is inserted into `user_store_access(user_id, store_id)`. Every subsequent query on `stores` or `activities` joins `user_store_access` on `req.user.id`.
- **Disconnection (`app/uninstalled`)**: When Shopify sends the `app/uninstalled` webhook, `/api/webhooks/shopify` verifies the HMAC and sets `stores.uninstalled_at = NOW()`. Historical audit logs remain intact for compliance/retention, while active API enrichment is skipped.

## 2. How Events Are Verified, Deduplicated & Processed

1. **Raw Body HMAC Verification**: `/api/webhooks/shopify` is mounted with `express.raw({ type: 'application/json' })` *before* `express.json()`. The HMAC-SHA256 (`X-Shopify-Hmac-Sha256`) is verified using `crypto.timingSafeEqual` against `SHOPIFY_CLIENT_SECRET`.
2. **Idempotency / Deduplication**: `X-Shopify-Webhook-Id` is checked against `webhook_deliveries.webhook_id` (unique constraint). Duplicate deliveries return `200 OK { status: 'duplicate' }` as a safe no-op.
3. **Inbox Pattern**: Valid deliveries are persisted in `webhook_deliveries` and enqueued in `events_inbox(status='pending')` in a single DB transaction, allowing the endpoint to respond `200 OK` immediately within Shopify's 5-second timeout.
4. **Async Worker**: `src/workers/eventProcessor.js` polls `events_inbox` every 5 seconds, classifies the topic (`classifier.js`), computes diffs (`snapshotDiff.js`), enriches the actor (`actorEnricher.js`), and writes to `activities`. Failed jobs retry with exponential backoff (`2^retry_count * 5s`) up to 5 attempts before moving to `status = 'dead'` (surfaced via the `dead_letter_queue` view).

## 3. How Late & Out-of-Order Events Are Handled

- `resource_snapshots` stores the latest known JSON snapshot and `updated_at_shopify` for each `(store_id, resource_type, resource_id)`.
- When an event arrives, `snapshotDiff.computeDiff()` compares the incoming `updated_at` / `X-Shopify-Event-Created-At` against `resource_snapshots.updated_at_shopify`.
- If `snapshotAt >= triggeredAt`, the event is flagged **`is_out_of_order = true`** in `activities` so auditors still see the full event history, **and** `resource_snapshots` is **not** overwritten by the stale payload.

## 4. How Actors Are Identified (Events API Limitations)

- Shopify webhooks do **not** include the staff member or app that triggered a catalog/theme change.
- After a 2-second delay (to allow Shopify to index the event), `actorEnricher.js` queries the Admin GraphQL `events` API (`2026-10`):
  `events(first: 5, query: "created_at:>=...") { edges { node { id createdAt attributeToApp appTitle attributeToUser } } }`
- **Honest Limitation**: The Shopify Events API only exposes boolean flags (`attributeToApp`, `attributeToUser`) and `appTitle`—it does **not** expose staff names, emails, or user IDs.
  - `attributeToApp: true` → `actor_type = 'app'`, `confidence = 'medium'`
  - `attributeToUser: true` → `actor_type = 'staff_user'`, `actor_display = 'Staff (name unavailable — API does not expose)'`, `confidence = 'low'`
  - Otherwise → `actor_type = 'unknown'`, `confidence = 'none'`

## 5. Git/CI vs. Admin Theme Changes Distinction

- **Admin Theme Changes**: Arrive via `themes/create|update|delete|publish` webhooks, recorded with `source = 'shopify_webhook'`, `surface = 'admin'`, and enriched via the Events API.
- **Git / CI Deployments**: Arrive via `POST /api/integrations/deployments` (triggered by `.github/workflows/deploy-notify.yml`), verified with `DEPLOYMENT_WEBHOOK_SECRET`, and recorded with `category = 'theme'`, `action = 'deployment'`, `source = 'deployment_pipeline'`, `surface = 'ci'`, `actor_type = 'deployment_system'`, and `actor_display = author` (`confidence = 'high'`).
- The dashboard renders CI deployments with a distinct `deployment_pipeline` badge and purple row accent.

## 6. Scaling to Many Stores

- **Table Partitioning**: Range-partition `activities` and `webhook_deliveries` monthly by `event_timestamp_utc` / `received_at`.
- **Queue Upgrade**: Replace the 5s PostgreSQL `events_inbox` polling loop with BullMQ/Redis or SQS, keeping `webhook_deliveries` as the idempotency store.
- **Read Replicas**: Route `GET /api/activities`, `/summary`, and `/export` queries to a PostgreSQL read replica while keeping webhook ingestion on the primary.
- **Retention**: Archive partitions older than 90–365 days to cold object storage (S3 Parquet) and drop old partitions cleanly.

## 7. Access & Retention Policy (Including PII Minimisation)

- **Tenant Isolation**: Every `/api/stores` and `/api/activities` query enforces `JOIN user_store_access usa ON usa.store_id = s.id WHERE usa.user_id = $1`.
- **PII Minimisation**:
  - `GET /api/activities/:id` passes `delivery_raw_payload` through `redactPayload()`, stripping `email`, `phone`, `address`, `customer`, `shipping_address`, `billing_address`, `token`, and `secret` fields.
  - CSV exports (`GET /api/activities/export`) sanitize formula-injection prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`).
  - Access tokens are encrypted with AES-256-GCM and never returned in API responses.
