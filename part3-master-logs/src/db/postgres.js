'use strict';
require('dotenv').config();

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

// ── Connection pool ───────────────────────────────────────────
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 2_000,
});

pool.on('error', (err) => {
  console.error('[pg] unexpected pool error', err.message);
});

// ── Query helper ──────────────────────────────────────────────
/**
 * Run a parameterised query.
 * @param {string} text  SQL string with $1..$n placeholders
 * @param {any[]}  params
 * @returns {Promise<import('pg').QueryResult>}
 */
async function query(text, params = []) {
  const start = Date.now();
  try {
    const res = await pool.query(text, params);
    const duration = Date.now() - start;
    if (process.env.PG_SLOW_MS && duration > Number(process.env.PG_SLOW_MS)) {
      console.warn(`[pg] slow query (${duration}ms):`, text.slice(0, 120));
    }
    return res;
  } catch (err) {
    console.error('[pg] query error', { text: text.slice(0, 120), err: err.message });
    throw err;
  }
}

/**
 * Obtain a client from the pool for a transaction.
 * @returns {Promise<import('pg').PoolClient>}
 */
async function getClient() {
  return pool.connect();
}

// ── Migration runner ──────────────────────────────────────────
/**
 * Create the migrations tracking table (idempotent) and apply any
 * SQL migration files in /migrations that have not yet been run.
 */
async function runMigrations() {
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Ensure tracking table exists
    await client.query(`
      CREATE TABLE IF NOT EXISTS _migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    const migrationsDir = path.join(__dirname, '../../migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const filename of files) {
      const { rows } = await client.query(
        'SELECT 1 FROM _migrations WHERE filename = $1',
        [filename]
      );
      if (rows.length > 0) {
        console.log(`[migrate] already applied: ${filename}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, filename), 'utf8');
      console.log(`[migrate] applying: ${filename}`);
      await client.query(sql);
      await client.query('INSERT INTO _migrations(filename) VALUES($1)', [filename]);
      console.log(`[migrate] done: ${filename}`);
    }

    await client.query('COMMIT');
    console.log('[migrate] all migrations applied');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[migrate] FAILED — rolled back', err.message);
    throw err;
  } finally {
    client.release();
  }
}

// ── Graceful shutdown ─────────────────────────────────────────
async function closePool() {
  await pool.end();
  console.log('[pg] pool closed');
}

module.exports = { pool, query, getClient, runMigrations, closePool };
