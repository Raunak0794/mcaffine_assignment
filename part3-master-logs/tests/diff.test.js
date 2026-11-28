'use strict';

const { computeDiff } = require('../src/services/snapshotDiff');

describe('Snapshot diff computation', () => {
  test('returns empty changedFields and note when no prior snapshot exists', () => {
    const current = { id: 10, title: 'Body Lotion', status: 'active' };
    const diff = computeDiff(null, current);

    expect(diff.changedFields).toEqual([]);
    expect(diff.previousValues).toBeNull();
    expect(diff.updatedValues).toEqual(current);
    expect(diff.note).toMatch(/no prior snapshot/i);
  });

  test('computes changedFields, previousValues, and updatedValues for updates', () => {
    const prev = { id: 10, title: 'Body Lotion', status: 'draft', price: '299' };
    const curr = { id: 10, title: 'Body Lotion Pro', status: 'active', price: '299' };

    const diff = computeDiff(prev, curr);
    expect(diff.changedFields.sort()).toEqual(['status', 'title']);
    expect(diff.previousValues).toEqual({ title: 'Body Lotion', status: 'draft' });
    expect(diff.updatedValues).toEqual({ title: 'Body Lotion Pro', status: 'active' });
  });

  test('handles delete events (current=null) with previousValues preserved', () => {
    const prev = { id: 10, title: 'Deleted Product' };
    const diff = computeDiff(prev, null);

    expect(diff.changedFields).toEqual(['[deleted]']);
    expect(diff.previousValues).toEqual(prev);
    expect(diff.updatedValues).toBeNull();
  });
});
