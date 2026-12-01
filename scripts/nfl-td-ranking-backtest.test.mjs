import assert from 'node:assert/strict';
import test from 'node:test';
import { backtest } from './nfl-td-ranking-backtest.mjs';

test('only previously settled results break ties between published scorers', () => {
  const candidates = Array.from({ length: 11 }, (_, i) => ({
    playerId: String(i), name: String(i).padStart(2, '0'), publishedTDs: 1,
    scored: i === 10 ? true : i === 1 ? null : false,
  }));
  const [first, unsettled, later] = backtest([
    { cutoff: 10, settledAt: 30, candidates },
    { cutoff: 20, settledAt: 35, candidates },
    { cutoff: 40, settledAt: 50, candidates },
  ]);
  assert.deepEqual(first.learned, first.baseline);
  assert.deepEqual(unsettled.learned, unsettled.baseline);
  assert.deepEqual(later.baseline, { picks: 10, hits: 0, unknown: 1 });
  assert.deepEqual(later.learned, { picks: 10, hits: 1, unknown: 1 });
});
