'use strict';
require('dotenv').config();
const { runMigrations, closePool } = require('./postgres');

(async () => {
  try {
    await runMigrations();
    await closePool();
    process.exit(0);
  } catch (err) {
    console.error('[migrate] fatal:', err);
    process.exit(1);
  }
})();
