import test from 'node:test';
import assert from 'node:assert/strict';
import { nflTouchdownLeaders } from '../src/services/nflTouchdownLeaders.ts';

test('Top 20 anytime scorers use only upcoming selected scenarios and unique eligible players', () => {
  const game = { eventId: '10', status: 'UPCOMING', date: '2026-12-27T18:00Z', home: { id: '1', abbr: 'ATL' }, away: { id: '2', abbr: 'TB' } };
  const now = Date.parse('2026-12-22T12:00Z');
  const players = Array.from({ length: 24 }, (_, index) => ({ id: String(index), name: `Player ${index}`,
    stats: { rushingTouchdowns: { mean: index / 100 }, receivingTouchdowns: { mean: .1 } } }));
  const away = { ...game.away, players: [...players, players[23], { id: 'passer', stats: { passingTouchdowns: { mean: 4 } } },
    { ...players[23], id: 'excluded', issue: 'Missing data' }] };
  const home = { ...game.home, players: [] };
  const forecast = { status: 'ready', eventId: '10', forecastAt: '2026-12-22T11:00Z', kickoff: game.date,
    qbMatchup: { scenarioId: 'chosen' }, scenarios: [{ id: 'other', home, away: { ...away, players: [] } }, { id: 'chosen', home, away }] };
  const { leaders, total, ready } = nflTouchdownLeaders([game, { ...game, status: 'LIVE' }, { ...game, eventId: '11' }], { 10: forecast }, now);
  assert.deepEqual([total, ready, leaders.length], [2, 1, 20]);
  assert.deepEqual(leaders.map(row => row.id), Array.from({ length: 20 }, (_, index) => String(23 - index)));
  assert.equal((leaders[0].probability * 100).toFixed(1), '28.1');
  assert.equal(leaders[0].opponent, '@ ATL');
  assert.equal(nflTouchdownLeaders([game], { 10: forecast }, Date.parse(game.date)).leaders.length, 0);
});