'use strict';
/**
 * Background Worker Loop — Events Inbox Processor
 *
 * Polls `events_inbox` every 5 seconds for rows where:
 *   status = 'pending' AND next_retry_at <= NOW()
 *
 * Processing pipeline per event:
 *   1. Atomically claim job (status = 'processing')
 *   2. Parse topic & classify via classifier.js
 *   3. Load previous resource_snapshot (if any)
 *   4. Compute diff & out-of-order flag via snapshotDiff.js
 *   5. Enrich actor via actorEnricher.js (2s delay + 2 retries)
 *   6. Upsert actor row & insert canonical `activities` row
 *   7. Upsert `resource_snapshots` (unless out-of-order or delete)
 *   8. Mark inbox item 'done'
 *
 * Error handling:
 *   - Exponential backoff: 2^retry_count * 5 seconds
 *   - Up to 5 retries; on 5th failure, mark status = 'dead' (dead-letter queue)
 */

const { query, getClient } = require('../db/postgres');
const { classify } = require('../services/classifier');
const { computeDiff } = require('../services/snapshotDiff');
const { enrichActor } = require('../services/actorEnricher');

const MAX_RETRIES = 5;
const POLL_INTERVAL_MS = 5000;

let pollTimer = null;
let isPolling = false;

// Optional SSE listeners notified whenever a new activity is committed
const activityListeners = new Set();

function onActivityCreated(listener) {
  activityListeners.add(listener);
  return () => activityListeners.delete(listener);
}

function emitActivityCreated(activity) {
  for (const listener of activityListeners) {
    try {
      listener(activity);
    } catch (err) {
      console.error('[worker] listener error:', err.message);
    }
  }
}

/**
 * Extract a human-readable resource ID and name from a Shopify webhook payload.
 */
function extractResourceMeta(topic, payload) {
  const id = payload?.id !== undefined ? String(payload.id) : 'unknown';
  const name =
    payload?.title ||
    payload?.name ||
    payload?.code ||
    payload?.handle ||
    `${topic}:${id}`;
  return { resourceId: id, resourceName: String(name) };
}

/**
 * Process a single inbox item + its associated webhook_delivery + store.
 * Exported for unit/integration testing.
 */
async function processEvent(inboxItem, delivery, store) {
  const { topic, raw_payload: payload, triggered_at: triggeredAt, webhook_id: webhookId } = delivery;
  const classification = classify(topic);

  if (classification.category === 'unsupported') {
    // Unsupported topics are acknowledged and marked done without creating an activity
    return { skipped: true, reason: `Unsupported topic: ${topic}` };
  }

  const { category, action, resource_type: resourceType } = classification;
  const { resourceId, resourceName } = extractResourceMeta(topic, payload || {});
  const isDelete = action === 'delete';

  // 1. Fetch last snapshot for this store + resource
  const snapRes = await query(
    `SELECT snapshot, updated_at_shopify
     FROM resource_snapshots
     WHERE store_id = $1 AND resource_type = $2 AND resource_id = $3`,
    [store.id, resourceType, resourceId]
  );
  const existingSnap = snapRes.rows[0] || null;
  const previousSnapshot = existingSnap ? existingSnap.snapshot : null;
  const snapshotUpdatedAt = existingSnap ? existingSnap.updated_at_shopify : null;

  // 2. Compute diff & out-of-order flag
  const incomingUpdatedAt = payload?.updated_at || triggeredAt || delivery.received_at;
  const diff = computeDiff(
    previousSnapshot,
    isDelete ? null : payload,
    incomingUpdatedAt,
    snapshotUpdatedAt
  );

  // 3. Enrich actor via Shopify Events API (best-effort)
  const actorInfo = await enrichActor(store, triggeredAt);

  // 4. Write actor, activity, and update snapshot inside a transaction
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Insert or reuse actor record
    const actorRes = await client.query(
      `INSERT INTO actors (store_id, actor_type, identifier, display_name, attribution_confidence)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        store.id,
        actorInfo.actor_type,
        actorInfo.identifier,
        actorInfo.actor_display,
        actorInfo.attribution_confidence,
      ]
    );
    const actorId = actorRes.rows[0].id;

    const eventTs = triggeredAt || payload?.updated_at || payload?.created_at || delivery.received_at;
    const source = delivery.headers?.['x-simulated-event'] ? 'simulated' : 'shopify_webhook';

    const actRes = await client.query(
      `INSERT INTO activities (
        store_id, delivery_id, category, action, resource_type, resource_id, resource_name,
        actor_id, actor_type, actor_display, attribution_confidence,
        source, surface, event_timestamp_utc, received_at_utc,
        changed_fields, previous_values, updated_values, is_out_of_order, raw_payload_ref
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11,
        $12, $13, $14, $15,
        $16, $17, $18, $19, $2
      )
      RETURNING *`,
      [
        store.id,
        delivery.id,
        category,
        action,
        resourceType,
        resourceId,
        resourceName,
        actorId,
        actorInfo.actor_type,
        actorInfo.actor_display,
        actorInfo.attribution_confidence,
        source,
        'admin',
        eventTs,
        delivery.received_at,
        diff.changedFields,
        diff.previousValues ? JSON.stringify(diff.previousValues) : null,
        diff.updatedValues ? JSON.stringify(diff.updatedValues) : null,
        diff.isOutOfOrder,
      ]
    );

    // Update resource_snapshots only if this event is NOT out-of-order
    if (!diff.isOutOfOrder) {
      if (isDelete) {
        await client.query(
          `DELETE FROM resource_snapshots
           WHERE store_id = $1 AND resource_type = $2 AND resource_id = $3`,
          [store.id, resourceType, resourceId]
        );
      } else {
        await client.query(
          `INSERT INTO resource_snapshots (
            store_id, resource_type, resource_id, snapshot, snapshot_at, source_webhook_id, updated_at_shopify
          ) VALUES ($1, $2, $3, $4, NOW(), $5, $6)
          ON CONFLICT (store_id, resource_type, resource_id)
          DO UPDATE SET
            snapshot = EXCLUDED.snapshot,
            snapshot_at = NOW(),
            source_webhook_id = EXCLUDED.source_webhook_id,
            updated_at_shopify = EXCLUDED.updated_at_shopify`,
          [
            store.id,
            resourceType,
            resourceId,
            JSON.stringify(payload),
            webhookId,
            incomingUpdatedAt || new Date(),
          ]
        );
      }
    }

    await client.query('COMMIT');
    const created = actRes.rows[0];
    emitActivityCreated(created);
    return { skipped: false, activity: created };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Poll batch of pending/retryable inbox jobs and process them sequentially.
 */
async function pollOnce() {
  if (isPolling) return;
  isPolling = true;

  try {
    const { rows: jobs } = await query(
      `SELECT ei.*
       FROM events_inbox ei
       WHERE ei.status IN ('pending', 'failed')
         AND ei.next_retry_at <= NOW()
       ORDER BY ei.created_at ASC
       LIMIT 10`
    );

    for (const job of jobs) {
      // Claim job
      const claim = await query(
        `UPDATE events_inbox
         SET status = 'processing'
         WHERE id = $1 AND status IN ('pending', 'failed')
         RETURNING *`,
        [job.id]
      );
      if (claim.rows.length === 0) continue;

      try {
        const delivRes = await query(
          'SELECT * FROM webhook_deliveries WHERE id = $1',
          [job.delivery_id]
        );
        const delivery = delivRes.rows[0];
        if (!delivery) {
          throw new Error(`Missing webhook_delivery ${job.delivery_id}`);
        }

        const storeRes = await query('SELECT * FROM stores WHERE id = $1', [delivery.store_id]);
        const store = storeRes.rows[0];
        if (!store) {
          throw new Error(`Missing store ${delivery.store_id}`);
        }

        await processEvent(job, delivery, store);

        await query(
          `UPDATE events_inbox
           SET status = 'done', processed_at = NOW(), error = NULL
           WHERE id = $1`,
          [job.id]
        );
      } catch (err) {
        const nextRetryCount = (job.retry_count || 0) + 1;
        const isDead = nextRetryCount >= MAX_RETRIES;
        const backoffSeconds = Math.pow(2, nextRetryCount) * 5;

        await query(
          `UPDATE events_inbox
           SET status = $1,
               retry_count = $2,
               next_retry_at = NOW() + ($3 || ' seconds')::INTERVAL,
               error = $4
           WHERE id = $5`,
          [
            isDead ? 'dead' : 'failed',
            nextRetryCount,
            String(backoffSeconds),
            err.message,
            job.id,
          ]
        );

        console.error(
          `[worker] job ${job.id} failed (attempt ${nextRetryCount}/${MAX_RETRIES}):`,
          err.message
        );
      }
    }
  } catch (err) {
    console.error('[worker] pollOnce error:', err.message);
  } finally {
    isPolling = false;
  }
}

function startWorker() {
  if (pollTimer) return;
  console.log(`[worker] started (polling every ${POLL_INTERVAL_MS}ms)`);
  pollTimer = setInterval(pollOnce, POLL_INTERVAL_MS);
  // Run immediately once on startup
  pollOnce();
}

function stopWorker() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
    console.log('[worker] stopped');
  }
}

module.exports = {
  processEvent,
  pollOnce,
  startWorker,
  stopWorker,
  onActivityCreated,
};
