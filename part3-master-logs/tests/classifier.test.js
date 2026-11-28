'use strict';

const { classify, isSupported } = require('../src/services/classifier');

describe('Topic classifier', () => {
  test('classifies supported product, collection, discount, theme topics', () => {
    expect(classify('products/create')).toEqual({
      category: 'product',
      action: 'create',
      resource_type: 'product',
    });
    expect(classify('collections/update')).toEqual({
      category: 'collection',
      action: 'update',
      resource_type: 'collection',
    });
    expect(classify('discounts/delete')).toEqual({
      category: 'discount',
      action: 'delete',
      resource_type: 'discount',
    });
    expect(classify('themes/publish')).toEqual({
      category: 'theme',
      action: 'publish',
      resource_type: 'theme',
    });
    expect(classify('deployment_pipeline')).toEqual({
      category: 'theme',
      action: 'deployment',
      resource_type: 'theme',
    });
  });

  test('classifies unsupported topics (settings, staff, apps, navigation) as unsupported', () => {
    for (const topic of ['settings/update', 'staff/create', 'apps/install', 'navigation/update']) {
      expect(classify(topic).category).toBe('unsupported');
      expect(isSupported(topic)).toBe(false);
    }
  });
});
