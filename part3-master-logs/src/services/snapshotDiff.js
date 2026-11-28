'use strict';
/**
 * Snapshot diff computation.
 *
 * Compares a previous resource snapshot against the incoming payload and
 * produces a structured diff used to populate:
 *   activities.changed_fields
 *   activities.previous_values
 *   activities.updated_values
 *   activities.is_out_of_order
 *
 * Design decisions:
 *   - Shallow diff only (top-level keys). Deep diff of nested Shopify objects
 *     (variants, options, images arrays) would require field-level array
 *     alignment that is out of scope for this MVP.
 *   - Delete events: `current` is null — previousValues = last snapshot.
 *   - No prior snapshot: changedFields=[], previousValues=null.
 *   - Out-of-order: if snapshot.updated_at_shopify >= triggeredAt, the
 *     incoming event predates the stored state → flag but still log.
 */

// Fields excluded from diff output (irrelevant for activity log)
const IGNORED_FIELDS = new Set([
  'admin_graphql_api_id',
  'updated_at', // used for ordering check, not shown as diff field
]);

/**
 * Flatten top-level string/number/boolean/null values for comparison.
 * Arrays and objects are JSON-stringified so a shallow compare is possible.
 * @param {object} obj
 * @returns {Record<string, string>}
 */
function flatten(obj) {
  if (!obj || typeof obj !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (IGNORED_FIELDS.has(k)) continue;
    out[k] =
      v === null || typeof v !== 'object' ? String(v) : JSON.stringify(v);
  }
  return out;
}

/**
 * Compute the diff between previous and current resource state.
 *
 * @param {object|null} previous   Last stored snapshot (null if first seen).
 * @param {object|null} current    Incoming payload (null for delete events).
 * @param {Date|null}   triggeredAt  X-Shopify-Event-Created-At of the webhook.
 * @param {Date|null}   snapshotAt   updated_at_shopify stored in resource_snapshots.
 * @returns {{
 *   changedFields: string[],
 *   previousValues: object|null,
 *   updatedValues: object|null,
 *   isOutOfOrder: boolean,
 *   note?: string
 * }}
 */
function computeDiff(previous, current, triggeredAt = null, snapshotAt = null) {
  // ── Out-of-order detection ─────────────────────────────────
  let isOutOfOrder = false;
  if (snapshotAt && triggeredAt) {
    const snapMs = new Date(snapshotAt).getTime();
    const trigMs = new Date(triggeredAt).getTime();
    if (snapMs >= trigMs) {
      isOutOfOrder = true;
    }
  }

  // ── Delete event ──────────────────────────────────────────
  if (current === null) {
    return {
      changedFields: ['[deleted]'],
      previousValues: previous || null,
      updatedValues: null,
      isOutOfOrder,
    };
  }

  // ── First event (no prior snapshot) ──────────────────────
  if (previous === null) {
    return {
      changedFields: [],
      previousValues: null,
      updatedValues: current,
      isOutOfOrder,
      note: 'Before value unavailable (no prior snapshot)',
    };
  }

  // ── Normal diff ───────────────────────────────────────────
  const prevFlat = flatten(previous);
  const currFlat = flatten(current);
  const allKeys = new Set([...Object.keys(prevFlat), ...Object.keys(currFlat)]);

  const changedFields = [];
  const previousValues = {};
  const updatedValues = {};

  for (const key of allKeys) {
    if (prevFlat[key] !== currFlat[key]) {
      changedFields.push(key);
      previousValues[key] = previous[key] !== undefined ? previous[key] : null;
      updatedValues[key] = current[key] !== undefined ? current[key] : null;
    }
  }

  return { changedFields, previousValues, updatedValues, isOutOfOrder };
}

module.exports = { computeDiff };
