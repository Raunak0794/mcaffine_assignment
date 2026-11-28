// tests/setup.js
// Jest global setup: set test environment variables
'use strict';

process.env.SHOPIFY_STORE_DOMAIN = 'test-store.myshopify.com';
process.env.SHOPIFY_ADMIN_ACCESS_TOKEN = 'test-token-do-not-log';
process.env.SHOPIFY_API_VERSION = '2026-10';
process.env.SHOPIFY_WEBHOOK_SECRET = 'test-webhook-secret';
process.env.DEFAULT_LOCATION_ID = 'gid://shopify/Location/12345';
process.env.SQLITE_PATH = ':memory:';
process.env.PORT = '0';
