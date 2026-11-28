// src/db/sqlite.js
// SQLite database setup using Node.js built-in node:sqlite (DatabaseSync, WAL mode).
// Stores webhook deliveries to support idempotency / deduplication without native C++ compilation.
'use strict';

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = process.env.SQLITE_PATH || path.join(__dirname, '..', '..', 'data', 'webhooks.db');

// Open (or create) the database in WAL mode for better concurrency
let db;
try {
  const fs = require('fs');
  const dir = path.dirname(DB_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
} catch (err) {
  console.error('[sqlite] Failed to open database:', err.message);
  throw err;
}

// Create table on first run
db.exec(`
  CREATE TABLE IF NOT EXISTS webhook_deliveries (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    webhook_id  TEXT    NOT NULL UNIQUE,
    topic       TEXT    NOT NULL,
    shop_domain TEXT    NOT NULL,
    payload     TEXT    NOT NULL,
    received_at TEXT    NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_webhook_id ON webhook_deliveries (webhook_id);
`);

/**
 * Insert a new webhook delivery record.
 * Returns the inserted row's id, or null if the webhook_id already exists (duplicate).
 *
 * @param {string} webhookId   X-Shopify-Webhook-Id header value
 * @param {string} topic       X-Shopify-Topic header value
 * @param {string} shopDomain  X-Shopify-Shop-Domain header value
 * @param {object} payload     Parsed webhook payload object
 * @returns {number|null}
 */
function insertDelivery(webhookId, topic, shopDomain, payload) {
  try {
    const stmt = db.prepare(`
      INSERT INTO webhook_deliveries (webhook_id, topic, shop_domain, payload, received_at)
      VALUES (?, ?, ?, ?, ?)
    `);
    const result = stmt.run(
      webhookId,
      topic,
      shopDomain,
      JSON.stringify(payload),
      new Date().toISOString(),
    );
    return result.lastInsertRowid;
  } catch (err) {
    if (
      err.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      (err.message && err.message.includes('UNIQUE constraint failed'))
    ) {
      return null; // Duplicate
    }
    throw err;
  }
}

/**
 * Find a previously received delivery by its webhook_id.
 * Returns the row or undefined if not found.
 *
 * @param {string} webhookId
 * @returns {object|undefined}
 */
function findDelivery(webhookId) {
  return db.prepare('SELECT * FROM webhook_deliveries WHERE webhook_id = ?').get(webhookId);
}

/** For testing: wipe the table. */
function _clearAll() {
  db.exec('DELETE FROM webhook_deliveries');
}

module.exports = { db, insertDelivery, findDelivery, _clearAll };
