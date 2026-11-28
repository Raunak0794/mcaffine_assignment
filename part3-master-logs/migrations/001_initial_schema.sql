-- ============================================================
-- Migration 001: Initial Schema
-- Part 3 Master Logs — Shopify Event Tracking
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Stores ───────────────────────────────────────────────────
CREATE TABLE stores (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_domain      TEXT UNIQUE NOT NULL,
  encrypted_token  TEXT NOT NULL,
  encryption_iv    TEXT NOT NULL,
  encryption_tag   TEXT NOT NULL,
  scopes           TEXT,
  installed_at     TIMESTAMPTZ DEFAULT NOW(),
  uninstalled_at   TIMESTAMPTZ
);

-- ── Users (API consumers) ─────────────────────────────────────
CREATE TABLE users (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email        TEXT UNIQUE NOT NULL,
  api_key_hash TEXT NOT NULL,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ── User ↔ Store access (tenant isolation) ───────────────────
CREATE TABLE user_store_access (
  user_id    UUID REFERENCES users(id),
  store_id   UUID REFERENCES stores(id),
  granted_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (user_id, store_id)
);

-- ── Incoming webhook deliveries ───────────────────────────────
CREATE TABLE webhook_deliveries (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  webhook_id   TEXT UNIQUE NOT NULL,   -- X-Shopify-Webhook-Id for deduplication
  store_id     UUID REFERENCES stores(id),
  topic        TEXT NOT NULL,
  shop_domain  TEXT NOT NULL,
  raw_payload  JSONB,
  headers      JSONB,
  received_at  TIMESTAMPTZ DEFAULT NOW(),
  triggered_at TIMESTAMPTZ             -- X-Shopify-Event-Created-At
);

-- ── Processing queue (inbox pattern) ─────────────────────────
CREATE TABLE events_inbox (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id   UUID REFERENCES webhook_deliveries(id),
  status        TEXT CHECK(status IN ('pending','processing','done','failed','dead')) DEFAULT 'pending',
  retry_count   INT DEFAULT 0,
  next_retry_at TIMESTAMPTZ DEFAULT NOW(),
  error         TEXT,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  processed_at  TIMESTAMPTZ
);

-- ── Last-known state snapshots ────────────────────────────────
CREATE TABLE resource_snapshots (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id            UUID REFERENCES stores(id),
  resource_type       TEXT NOT NULL,
  resource_id         TEXT NOT NULL,
  snapshot            JSONB NOT NULL,
  snapshot_at         TIMESTAMPTZ NOT NULL,
  source_webhook_id   TEXT,
  updated_at_shopify  TIMESTAMPTZ,
  UNIQUE(store_id, resource_type, resource_id)
);

-- ── Actor registry ────────────────────────────────────────────
CREATE TABLE actors (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id               UUID REFERENCES stores(id),
  actor_type             TEXT NOT NULL,     -- 'staff_user'|'app'|'deployment_system'|'unknown'
  identifier             TEXT,
  display_name           TEXT,
  attribution_confidence TEXT DEFAULT 'none'
);

-- ── Canonical activity log ────────────────────────────────────
CREATE TABLE activities (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id             UUID REFERENCES stores(id),
  delivery_id          UUID REFERENCES webhook_deliveries(id),
  category             TEXT NOT NULL,
  action               TEXT NOT NULL,
  resource_type        TEXT NOT NULL,
  resource_id          TEXT NOT NULL,
  resource_name        TEXT,
  actor_id             UUID REFERENCES actors(id),
  actor_type           TEXT NOT NULL DEFAULT 'unknown',
  actor_display        TEXT NOT NULL DEFAULT 'Unknown / not supplied by event source',
  attribution_confidence TEXT DEFAULT 'none',
  source               TEXT NOT NULL,       -- 'shopify_webhook'|'deployment_pipeline'
  surface              TEXT,                -- 'admin'|'api'|'pos'|unknown
  event_timestamp_utc  TIMESTAMPTZ,
  received_at_utc      TIMESTAMPTZ DEFAULT NOW(),
  changed_fields       TEXT[],
  previous_values      JSONB,
  updated_values       JSONB,
  is_out_of_order      BOOLEAN DEFAULT false,
  raw_payload_ref      UUID REFERENCES webhook_deliveries(id),
  created_at           TIMESTAMPTZ DEFAULT NOW()
);

-- ── Indexes ───────────────────────────────────────────────────
CREATE INDEX ON activities(store_id, event_timestamp_utc DESC);
CREATE INDEX ON activities(store_id, category);
CREATE INDEX ON activities(resource_id);
CREATE INDEX ON webhook_deliveries(webhook_id);
CREATE INDEX ON events_inbox(status, next_retry_at);
