'use strict';
require('dotenv').config();

const path = require('path');
const express = require('express');
const { authMiddleware } = require('./auth/authMiddleware');
const storesRouter = require('./routes/stores');
const webhooksRouter = require('./routes/webhooks');
const integrationsRouter = require('./routes/integrations');
const activitiesRouter = require('./routes/activities');
const { startWorker, stopWorker } = require('./workers/eventProcessor');
const { closePool } = require('./db/postgres');

function createApp() {
  const app = express();

  // 1. Raw body parser MUST be mounted for /api/webhooks/shopify BEFORE express.json()
  //    so Shopify HMAC verification runs against the exact raw bytes.
  app.use('/api/webhooks/shopify', express.raw({ type: 'application/json' }));

  // 2. Capture rawBody on /api/integrations/* for deployment HMAC verification,
  //    while still parsing JSON for Zod validation.
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  // 3. Health check (unauthenticated)
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'part3-master-logs' });
  });

  // 4. Static dashboard assets
  app.use(express.static(path.join(__dirname, '../public')));

  // 5. Public webhook & CI integration endpoints (HMAC-authenticated)
  app.use('/api/webhooks', webhooksRouter);
  app.use('/api/integrations', integrationsRouter);

  // 6. Authenticated API routes (API-key + tenant isolation)
  app.use('/api/stores', authMiddleware, storesRouter);
  app.use('/api/activities', authMiddleware, activitiesRouter);

  return app;
}

const app = createApp();

if (require.main === module) {
  const PORT = process.env.PORT || 4000;
  const server = app.listen(PORT, () => {
    console.log(`[server] Part 3 Master Logs listening on http://localhost:${PORT}`);
    startWorker();
  });

  const shutdown = async (signal) => {
    console.log(`[server] ${signal} received — shutting down gracefully`);
    stopWorker();
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    // Force exit if connections hang > 10s
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = { app, createApp };
