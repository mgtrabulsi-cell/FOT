import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hasScoredTouchdown, nflTouchdownLeaders } from '../src/services/nflTouchdownLeaders.ts';

test('Verified scoreless touchdown leaders use the red scoreless percentage style', () => {
  const component = readFileSync(fileURLToPath(new URL('../src/NFLTouchdownLeaders.tsx', import.meta.url)), 'utf8');
  const styles = readFileSync(fileURLToPath(new URL('../src/nflTouchdownLeaders.css', import.meta.url)), 'utf8');
  assert.match(component, /className=\{scored \? 'is-scored' : scoreless \? 'is-scoreless' : undefined\}/);
  assert.match(styles, /\.nfl-td-board li\.is-scoreless b \{ color: #ff6573; \}/);
});

test('Only rushing and receiving scores in the matching game count, including corrections', () => {
  const player = { eventId: '10', id: '92', team: 'TB', name: 'A.J. Smith' };
  const athlete = { id: '92', name: 'AJ Smith', stats: ['55', '1'] };
  const category = { name: 'passing', labels: ['YDS', 'TD'], athletes: [athlete] };
  const box = { eventId: '10', state: 'in', teams: [{ abbreviation: 'TB', categories: [category] }] };
  assert.equal(hasScoredTouchdown(player, box), false);
  category.name = 'rushing';
  assert.equal(hasScoredTouchdown(player, box), true);
  assert.equal(hasScoredTouchdown({ ...player, eventId: '11' }, box), false);
  assert.equal(hasScoredTouchdown({ ...player, team: 'ATL' }, box), false);
  athlete.stats[1] = '0';
  assert.equal(hasScoredTouchdown(player, box), false);
  category.name = 'receiving';
  athlete.stats[1] = '2';
  athlete.id = 'other';
  assert.equal(hasScoredTouchdown(player, box), false);
  assert.equal(hasScoredTouchdown(player, { ...box, source: 'api-sports', state: 'post' }), true);
});

test('Top 20 anytime scorers retain pregame rankings through kickoff and final', () => {
  const game = { eventId: '10', status: 'UPCOMING', date: '2026-12-27T18:00Z', home: { id: '1', abbr: 'ATL' }, away: { id: '2', abbr: 'TB' } };
  const now = Date.parse('2026-12-22T12:00Z');
  const players = Array.from({ length: 24 }, (_, index) => ({ id: String(index), name: `Player ${index}`,
    stats: { rushingTouchdowns: { mean: index / 100 }, receivingTouchdowns: { mean: .1 } } }));
  const away = { ...game.away, players: [...players, players[23], { id: 'passer', stats: { passingTouchdowns: { mean: 4 } } },
    { ...players[23], id: 'excluded', issue: 'Missing data' }] };
  const home = { ...game.home, players: [] };
  const forecast = { status: 'ready', eventId: '10', forecastAt: '2026-12-22T11:00Z', kickoff: game.date,
    qbMatchup: { scenarioId: 'chosen' }, scenarios: [{ id: 'other', home, away: { ...away, players: [] } }, { id: 'chosen', home, away }] };
  const { leaders, total, ready } = nflTouchdownLeaders([game, { ...game, eventId: '11' }], { 10: forecast }, now);
  assert.deepEqual([total, ready, leaders.length], [2, 1, 20]);
  assert.deepEqual(leaders.map(row => row.id), Array.from({ length: 20 }, (_, index) => String(23 - index)));
  assert.equal((leaders[0].probability * 100).toFixed(1), '28.1');
  assert.equal(leaders[0].opponent, '@ ATL');
  for (const status of ['UPCOMING', 'LIVE', 'FINAL']) {
    assert.deepEqual(nflTouchdownLeaders([{ ...game, status }], { 10: forecast }, Date.parse(game.date)).leaders, leaders);
  }
  assert.equal(nflTouchdownLeaders([game], { 10: { ...forecast, forecastAt: game.date } }, Date.parse(game.date)).ready, 0);
});