'use strict';
/**
 * Activities Query, Detail, Summary, CSV Export & SSE Routes
 *
 * ALL routes enforce tenant isolation by joining `user_store_access` on `req.user.id`.
 *
 * Endpoints:
 *   GET /api/activities          — Filterable, cursor-paginated activity list
 *   GET /api/activities/summary  — Counts by category, action, actor_type (last 30d)
 *   GET /api/activities/export   — CSV export with formula-injection protection
 *   GET /api/activities/stream   — SSE stream for live dashboard refresh
 *   GET /api/activities/:id      — Single activity + diff + redacted raw payload
 */

const express = require('express');
const { stringify } = require('csv-stringify/sync');
const { query } = require('../db/postgres');
const { onActivityCreated } = require('../workers/eventProcessor');

const router = express.Router();

const SENSITIVE_KEYS = new Set([
  'email',
  'phone',
  'address',
  'customer',
  'customers',
  'billing_address',
  'shipping_address',
  'access_token',
  'token',
  'password',
  'secret',
]);

/**
 * Recursively redact sensitive PII/secret fields from a raw payload object.
 * @param {any} obj
 * @returns {any}
 */
function redactPayload(obj) {
  if (Array.isArray(obj)) {
    return obj.map(redactPayload);
  }
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactPayload(v);
      }
    }
    return out;
  }
  return obj;
}

/**
 * Neutralize CSV formula injection (Excel / Google Sheets).
 * Any cell starting with =, +, -, @, \t, or \r is prefixed with a single quote.
 * @param {any} val
 * @returns {string}
 */
function sanitizeCsvCell(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Build dynamic WHERE clause + params for activity filters.
 * Always starts with `usa.user_id = $1` for strict tenant isolation.
 */
function buildFilterQuery(userId, qs) {
  const conditions = ['usa.user_id = $1'];
  const params = [userId];
  let idx = 2;

  if (qs.store) {
    conditions.push(`s.shop_domain = $${idx++}`);
    params.push(qs.store);
  }
  if (qs.from) {
    conditions.push(`a.event_timestamp_utc >= $${idx++}`);
    params.push(new Date(qs.from));
  }
  if (qs.to) {
    conditions.push(`a.event_timestamp_utc <= $${idx++}`);
    params.push(new Date(qs.to));
  }
  if (qs.category) {
    conditions.push(`a.category = $${idx++}`);
    params.push(qs.category);
  }
  if (qs.action) {
    conditions.push(`a.action = $${idx++}`);
    params.push(qs.action);
  }
  if (qs.actor_type) {
    conditions.push(`a.actor_type = $${idx++}`);
    params.push(qs.actor_type);
  }
  if (qs.q) {
    conditions.push(
      `(a.resource_name ILIKE $${idx} OR a.resource_id ILIKE $${idx} OR a.actor_display ILIKE $${idx})`
    );
    params.push(`%${qs.q}%`);
    idx++;
  }

  return { conditions, params, nextIdx: idx };
}

// ── GET /api/activities/summary ───────────────────────────────
router.get('/summary', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT
         a.category,
         a.action,
         a.actor_type,
         COUNT(*)::int AS count
       FROM activities a
       JOIN stores s ON s.id = a.store_id
       JOIN user_store_access usa ON usa.store_id = s.id
       WHERE usa.user_id = $1
         AND a.event_timestamp_utc >= NOW() - INTERVAL '30 days'
       GROUP BY a.category, a.action, a.actor_type
       ORDER BY count DESC`,
      [req.user.id]
    );

    const byCategory = {};
    const byAction = {};
    const byActorType = {};
    let total = 0;

    for (const r of rows) {
      total += r.count;
      byCategory[r.category] = (byCategory[r.category] || 0) + r.count;
      byAction[r.action] = (byAction[r.action] || 0) + r.count;
      byActorType[r.actor_type] = (byActorType[r.actor_type] || 0) + r.count;
    }

    return res.json({ total, byCategory, byAction, byActorType, breakdown: rows });
  } catch (err) {
    console.error('[activities] summary error:', err.message);
    return res.status(500).json({ error: 'Failed to load summary' });
  }
});

// ── GET /api/activities/export ────────────────────────────────
router.get('/export', async (req, res) => {
  try {
    const { conditions, params } = buildFilterQuery(req.user.id, req.query);
    const sql = `
      SELECT
        a.id,
        s.shop_domain,
        a.event_timestamp_utc,
        a.category,
        a.action,
        a.resource_type,
        a.resource_id,
        a.resource_name,
        a.actor_type,
        a.actor_display,
        a.attribution_confidence,
        a.source,
        a.changed_fields,
        a.is_out_of_order
      FROM activities a
      JOIN stores s ON s.id = a.store_id
      JOIN user_store_access usa ON usa.store_id = s.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY a.event_timestamp_utc DESC NULLS LAST, a.created_at DESC
      LIMIT 5000
    `;

    const { rows } = await query(sql, params);

    const csvRows = rows.map((r) => ({
      id: sanitizeCsvCell(r.id),
      shop_domain: sanitizeCsvCell(r.shop_domain),
      event_timestamp_utc: sanitizeCsvCell(
        r.event_timestamp_utc ? new Date(r.event_timestamp_utc).toISOString() : ''
      ),
      category: sanitizeCsvCell(r.category),
      action: sanitizeCsvCell(r.action),
      resource_type: sanitizeCsvCell(r.resource_type),
      resource_id: sanitizeCsvCell(r.resource_id),
      resource_name: sanitizeCsvCell(r.resource_name),
      actor_type: sanitizeCsvCell(r.actor_type),
      actor_display: sanitizeCsvCell(r.actor_display),
      attribution_confidence: sanitizeCsvCell(r.attribution_confidence),
      source: sanitizeCsvCell(r.source),
      changed_fields: sanitizeCsvCell((r.changed_fields || []).join('; ')),
      is_out_of_order: sanitizeCsvCell(r.is_out_of_order),
    }));

    const csv = stringify(csvRows, { header: true });

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="master-logs-${new Date().toISOString().slice(0, 10)}.csv"`
    );
    return res.send(csv);
  } catch (err) {
    console.error('[activities] export error:', err.message);
    return res.status(500).json({ error: 'Failed to export CSV' });
  }
});

// ── GET /api/activities/stream (SSE) ──────────────────────────
router.get('/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  // Verify which store IDs this user is allowed to see
  const { rows: allowed } = await query(
    'SELECT store_id FROM user_store_access WHERE user_id = $1',
    [req.user.id]
  );
  const allowedSet = new Set(allowed.map((r) => r.store_id));

  const unsubscribe = onActivityCreated((activity) => {
    if (allowedSet.has(activity.store_id)) {
      res.write(`event: activity\ndata: ${JSON.stringify(activity)}\n\n`);
    }
  });

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 25_000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsubscribe();
  });
});

// ── GET /api/activities ───────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit || '25', 10), 1), 100);
    const { conditions, params, nextIdx } = buildFilterQuery(req.user.id, req.query);
    let idx = nextIdx;

    if (req.query.cursor) {
      conditions.push(`a.created_at < $${idx++}`);
      params.push(new Date(req.query.cursor));
    }

    params.push(limit + 1);

    const sql = `
      SELECT
        a.id,
        a.store_id,
        s.shop_domain,
        a.category,
        a.action,
        a.resource_type,
        a.resource_id,
        a.resource_name,
        a.actor_type,
        a.actor_display,
        a.attribution_confidence,
        a.source,
        a.surface,
        a.event_timestamp_utc,
        a.received_at_utc,
        a.changed_fields,
        a.is_out_of_order,
        a.created_at
      FROM activities a
      JOIN stores s ON s.id = a.store_id
      JOIN user_store_access usa ON usa.store_id = s.id
      WHERE ${conditions.join(' AND ')}
      ORDER BY a.created_at DESC
      LIMIT $${idx}
    `;

    const { rows } = await query(sql, params);
    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].created_at : null;

    return res.json({ activities: items, nextCursor, hasMore });
  } catch (err) {
    console.error('[activities] list error:', err.message);
    return res.status(500).json({ error: 'Failed to list activities' });
  }
});

// ── GET /api/activities/:id ───────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT
         a.*,
         s.shop_domain,
         wd.raw_payload AS delivery_raw_payload,
         wd.topic AS delivery_topic
       FROM activities a
       JOIN stores s ON s.id = a.store_id
       JOIN user_store_access usa ON usa.store_id = s.id
       LEFT JOIN webhook_deliveries wd ON wd.id = a.raw_payload_ref
       WHERE a.id = $1 AND usa.user_id = $2`,
      [req.params.id, req.user.id]
    );

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Activity not found' });
    }

    const activity = rows[0];
    if (activity.delivery_raw_payload) {
      activity.delivery_raw_payload = redactPayload(activity.delivery_raw_payload);
    }

    return res.json({ activity });
  } catch (err) {
    console.error('[activities] detail error:', err.message);
    return res.status(500).json({ error: 'Failed to fetch activity' });
  }
});

module.exports = router;
module.exports.redactPayload = redactPayload;
module.exports.sanitizeCsvCell = sanitizeCsvCell;
