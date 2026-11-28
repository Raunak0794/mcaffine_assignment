-- ============================================================
-- Migration 002: Snapshot Tables — Additional Indexes & Views
-- Part 3 Master Logs
-- ============================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Additional covering index for resource snapshot lookups
CREATE INDEX IF NOT EXISTS idx_resource_snapshots_store_type_id
  ON resource_snapshots(store_id, resource_type, resource_id);

-- Index for fast snapshot age queries
CREATE INDEX IF NOT EXISTS idx_resource_snapshots_snapshot_at
  ON resource_snapshots(snapshot_at DESC);

-- Index for activities source filtering (CI vs Admin distinction)
CREATE INDEX IF NOT EXISTS idx_activities_source
  ON activities(store_id, source);

-- Index for actor-type filtering
CREATE INDEX IF NOT EXISTS idx_activities_actor_type
  ON activities(store_id, actor_type);

-- Index for full-text search on resource_name
CREATE INDEX IF NOT EXISTS idx_activities_resource_name_trgm
  ON activities USING gin(resource_name gin_trgm_ops);

-- ── Dead-letter view ──────────────────────────────────────────
-- Convenience view: all inbox items in dead state with delivery details
CREATE OR REPLACE VIEW dead_letter_queue AS
SELECT
  ei.id              AS inbox_id,
  ei.delivery_id,
  ei.retry_count,
  ei.error,
  ei.created_at,
  wd.topic,
  wd.shop_domain,
  wd.webhook_id,
  wd.received_at
FROM events_inbox ei
JOIN webhook_deliveries wd ON wd.id = ei.delivery_id
WHERE ei.status = 'dead'
ORDER BY ei.created_at DESC;

-- ── Summary materialized view (refresh hourly via cron) ───────
-- Provides fast counts for the dashboard summary tiles
CREATE MATERIALIZED VIEW IF NOT EXISTS activity_summary AS
SELECT
  store_id,
  category,
  action,
  actor_type,
  date_trunc('day', event_timestamp_utc) AS day,
  COUNT(*) AS event_count
FROM activities
WHERE event_timestamp_utc >= NOW() - INTERVAL '30 days'
GROUP BY store_id, category, action, actor_type, day;

CREATE UNIQUE INDEX IF NOT EXISTS idx_activity_summary_uniq
  ON activity_summary(store_id, category, action, actor_type, day);

-- ── Trigger: notify on new pending inbox item ─────────────────
-- Used by SSE endpoint to push live updates to dashboard
CREATE OR REPLACE FUNCTION notify_inbox_insert()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('new_inbox_item', NEW.id::text);
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_inbox_insert
  AFTER INSERT ON events_inbox
  FOR EACH ROW EXECUTE FUNCTION notify_inbox_insert();
