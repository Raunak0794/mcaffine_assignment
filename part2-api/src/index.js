// src/index.js
// Express app entry point.
// IMPORTANT: express.raw() is registered for the webhook route BEFORE express.json()
// so the raw body buffer is available for HMAC verification.
'use strict';

require('dotenv').config();
const express = require('express');
const productsRouter = require('./routes/products');
const webhooksRouter = require('./routes/webhooks');

const app = express();

// --- Webhook route: must receive raw body for HMAC verification ---
// Mount raw body parser ONLY for the webhooks path, before express.json()
app.use(
  '/api/webhooks/products-update',
  express.raw({ type: 'application/json' }),
  webhooksRouter,
);

// --- JSON body parser for all other routes ---
app.use(express.json());

// --- Routes ---
app.use('/api/products', productsRouter);

// --- Health check ---
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// --- 404 handler ---
app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// --- Global error handler ---
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  const message = err.message || 'Internal server error';
  // Never log auth tokens or secrets — only log safe details
  console.error(`[error] ${status} ${message}`, err.code ?? '');
  res.status(status).json({ error: message, ...(err.details ? { details: err.details } : {}) });
});

// --- Start server (skip when imported by tests) ---
if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    // Log startup info but NEVER log tokens or env secrets
    console.log(`[server] Part2 API listening on port ${port}`);
    console.log(`[server] Store domain: ${process.env.SHOPIFY_STORE_DOMAIN || '(not set)'}`);
    console.log(`[server] API version : ${process.env.SHOPIFY_API_VERSION || '(not set)'}`);
  });
}

module.exports = app;
