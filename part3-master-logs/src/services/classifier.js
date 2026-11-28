'use strict';
/**
 * Topic → activity classification.
 *
 * Maps Shopify webhook topic strings (and internal pipeline events) to a
 * normalised { category, action, resource_type } triple used for activity
 * storage, filtering and display.
 *
 * Supported topics:
 *   products/create | products/update | products/delete
 *   collections/create | collections/update | collections/delete
 *   discounts/create | discounts/update | discounts/delete
 *   themes/create | themes/update | themes/delete | themes/publish
 *   deployment_pipeline (internal — created by /api/integrations/deployments)
 *
 * NOT IMPLEMENTED (see docs/LIMITATIONS.md):
 *   settings/*, staff/*, apps/*, navigation/*, shop/*, inventory/*
 *   These topics are explicitly unsupported and classified as 'unsupported'.
 */

/** @typedef {{ category: string, action: string, resource_type: string }} Classification */

const TOPIC_MAP = {
  // ── Products ──────────────────────────────────────────────
  'products/create': { category: 'product', action: 'create', resource_type: 'product' },
  'products/update': { category: 'product', action: 'update', resource_type: 'product' },
  'products/delete': { category: 'product', action: 'delete', resource_type: 'product' },

  // ── Collections ───────────────────────────────────────────
  'collections/create': { category: 'collection', action: 'create', resource_type: 'collection' },
  'collections/update': { category: 'collection', action: 'update', resource_type: 'collection' },
  'collections/delete': { category: 'collection', action: 'delete', resource_type: 'collection' },

  // ── Discounts ─────────────────────────────────────────────
  'discounts/create': { category: 'discount', action: 'create', resource_type: 'discount' },
  'discounts/update': { category: 'discount', action: 'update', resource_type: 'discount' },
  'discounts/delete': { category: 'discount', action: 'delete', resource_type: 'discount' },

  // ── Themes ────────────────────────────────────────────────
  'themes/create':  { category: 'theme', action: 'create',  resource_type: 'theme' },
  'themes/update':  { category: 'theme', action: 'update',  resource_type: 'theme' },
  'themes/delete':  { category: 'theme', action: 'delete',  resource_type: 'theme' },
  'themes/publish': { category: 'theme', action: 'publish', resource_type: 'theme' },

  // ── Internal: CI/CD deployment pipeline ───────────────────
  deployment_pipeline: {
    category: 'theme',
    action: 'deployment',
    resource_type: 'theme',
  },
};

/**
 * Classify a topic string.
 * @param {string} topic
 * @returns {Classification}
 */
function classify(topic) {
  if (!topic || typeof topic !== 'string') {
    return { category: 'unsupported', action: 'unknown', resource_type: 'unknown' };
  }

  const result = TOPIC_MAP[topic.toLowerCase().trim()];
  if (result) return { ...result };

  // Explicit unsupported families — settings, staff, apps, navigation are
  // out of scope for this MVP (see docs/LIMITATIONS.md).
  return { category: 'unsupported', action: 'unknown', resource_type: topic };
}

/**
 * Returns true when a topic is actively supported (will be processed).
 * @param {string} topic
 */
function isSupported(topic) {
  return classify(topic).category !== 'unsupported';
}

/**
 * All supported topic strings.
 * @returns {string[]}
 */
function supportedTopics() {
  return Object.keys(TOPIC_MAP);
}

module.exports = { classify, isSupported, supportedTopics };
