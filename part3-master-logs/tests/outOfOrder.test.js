'use strict';

const { computeDiff } = require('../src/services/snapshotDiff');

describe('Out-of-order event detection', () => {
  test('flags isOutOfOrder=true when incoming triggeredAt is older than stored snapshot', () => {
    const previous = { id: 1, title: 'Newer Title' };
    const current = { id: 1, title: 'Older Title' };
    const snapshotAt = '2026-11-27T12:00:00Z';
    const triggeredAt = '2026-11-27T11:55:00Z';

    const result = computeDiff(previous, current, triggeredAt, snapshotAt);
    expect(result.isOutOfOrder).toBe(true);
    expect(result.changedFields).toContain('title');
  });

  test('flags isOutOfOrder=true when timestamps are equal', () => {
    const result = computeDiff(
      { id: 1, title: 'A' },
      { id: 1, title: 'B' },
      '2026-11-27T12:00:00Z',
      '2026-11-27T12:00:00Z'
    );
    expect(result.isOutOfOrder).toBe(true);
  });

  test('flags isOutOfOrder=false when incoming event is newer than snapshot', () => {
    const result = computeDiff(
      { id: 1, title: 'Old' },
      { id: 1, title: 'New' },
      '2026-11-27T12:05:00Z',
      '2026-11-27T12:00:00Z'
    );
    expect(result.isOutOfOrder).toBe(false);
    expect(result.changedFields).toEqual(['title']);
  });
});
