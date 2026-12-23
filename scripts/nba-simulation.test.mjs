import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
import { nbaAvailabilityKey, nbaDailyPerformers, nbaSimulationBox, nbaSimulationRoster, nbaSimulationSchedule,
  nbaSimulationVersion, readNBAGameSimulation, readNBASimulationGame, simulateNBAGame } from '../supabase/functions/_shared/nbaSimulation.ts';
import { advanceNBASimulation } from '../supabase/functions/_shared/nbaSimulationSources.ts';
import { addNBAProjectionHits, loadNBAGameSimulation, readNBASimulationScope, settleNBAGameSimulations, warmNBAGameSimulations } from '../supabase/functions/_shared/nbaSimulationBackend.ts';
import { learnAdjustment } from '../supabase/functions/_shared/gamewireLearning.ts';
import * as nbaModel from '../supabase/functions/_shared/nbaSimulation.ts';

const now = Date.parse('2026-11-17T02:00:00Z');
const game = { id: '900', date: '2026-11-18T00:00:00Z', season: 2027, seasonType: 2,
  home: { id: '1', name: 'Home Team', abbr: 'HOM' }, away: { id: '2', name: 'Away Team', abbr: 'AWY' } };
const roster = ['1', '2'].flatMap(teamId => Array.from({ length: 10 }, (_, i) => ({
  id: `${teamId}${i + 10}`, name: `Player ${teamId}-${i}`, teamId, position: i % 2 ? 'G' : 'F', status: 'Active', excluded: false,
})));
const observations = () => ['1', '2'].flatMap(teamId => Array.from({ length: 12 }, (_, i) => ({
  id: `${teamId}${100 + i}`, date: new Date(now - (i + 1) * 86400000).toISOString(), season: 2027, home: i % 2 === 0,
  teamId, opponentId: '3', points: 100 + i, allowed: 105 - i, possessions: 96 + i % 3,
  allowedRebounds: 40 + i % 4, allowedAssists: 24 + i % 3,
  players: Object.fromEntries(roster.filter(row => row.teamId === teamId).map((player, index) =>
    [player.id, { points: 25 - index + i % 4, rebounds: 10 - index, assists: 9 - index, minutes: 32 - index }])),
})));
const neutral = () => ({ score: learnAdjustment([], 'stat', now), pra: learnAdjustment([], 'stat', now) });
const scope = { eventId: game.id, kickoff: game.date, homeTeamId: game.home.id, awayTeamId: game.away.id };
const parse = value => readNBAGameSimulation(value, game.id, game.date, { home: game.home.id, away: game.away.id });
function summary(id = game.id, date = game.date, final = true) {
  return { header: { id, season: { year: 2027, type: 2 }, competitions: [{
    date, status: { type: { completed: final, state: final ? 'post' : 'pre' } },
    competitors: ['home', 'away'].map((side, i) => ({ homeAway: side, score: String(110 - i * 5), team: { ...game[side], displayName: game[side].name, abbreviation: game[side].abbr } })),
  }] }, boxscore: { teams: ['1', '2'].map(id => ({ team: { id }, statistics: [
    { name: 'fieldGoalsMade-fieldGoalsAttempted', displayValue: '40-90' },
    { name: 'freeThrowsMade-freeThrowsAttempted', displayValue: '20-25' },
    { name: 'offensiveRebounds', displayValue: '8' }, { name: 'totalTurnovers', displayValue: '12' },
    { name: 'totalRebounds', displayValue: '44' }, { name: 'assists', displayValue: '24' },
  ] })), players: ['1', '2'].map(teamId => ({ team: { id: teamId }, statistics: [{
    labels: ['MIN', 'PTS', 'REB', 'AST'], athletes: roster.filter(row => row.teamId === teamId).map(player => ({
      athlete: { id: player.id }, stats: ['24:30', '12', '4', '3'],
    })),
  }] })) } };
}
test('NBA bootstrap is deterministic, uses correlated personal lines and respects rotation minutes and out players', () => {
  const players = structuredClone(roster); players[0].excluded = true; players[0].status = 'Out';
  const input = observations(), forecast = simulateNBAGame(game, input, players, now, neutral());
  assert.equal(forecast.status, 'ready'); assert.equal(forecast.runs, 1000); assert.equal(forecast.calibrated, false);
  assert.deepEqual(forecast, simulateNBAGame(game, input, players, now, neutral()));
  assert.equal(forecast.home.players.some(row => row.id === players[0].id), false);
  assert.equal(forecast.injuries[0].name, players[0].name);
  for (const team of [forecast.home, forecast.away]) {
    assert.ok(team.players.reduce((sum, p) => sum + p.stats.minutes.mean, 0) <= 240.05);
    for (const p of team.players) assert.ok(Math.abs(p.stats.pra.mean - p.stats.points.mean - p.stats.rebounds.mean - p.stats.assists.mean) < .02);
  }
  assert.equal(parse(forecast), forecast);
  assert.equal(input.length, 24);
});
test('NBA personal opponent history raises or lowers projections using current/prior-season evidence without forced boosts', () => {
  const rows = observations();
  const own = rows.filter(row => row.teamId === '1');
  for (const [i, row] of own.entries()) {
    row.players['110'].points = i < 4 ? 45 : 15;
    row.players['110'].rebounds = i < 4 ? 14 : 6;
    row.players['110'].assists = i < 4 ? 12 : 4;
    if (i < 4) row.season = i < 2 ? game.season : game.season - 1;
  }
  const project = input => simulateNBAGame(game, input, roster, now).home.players.find(p => p.id === '110');
  const baseline = project(rows);
  const favorable = structuredClone(rows);
  favorable.filter(row => row.teamId === '1').slice(0, 4).forEach(row => row.opponentId = '2');
  const raised = project(favorable);
  assert.ok(raised.stats.points.mean > baseline.stats.points.mean);
  assert.ok(raised.stats.rebounds.mean > baseline.stats.rebounds.mean);
  assert.ok(raised.stats.assists.mean > baseline.stats.assists.mean);
  assert.match(raised.matchup, /4 opponent appearances \(2 current season \/ 2 prior season\)/);
  const tough = structuredClone(rows);
  tough.filter(row => row.teamId === '1').slice(4, 8).forEach(row => row.opponentId = '2');
  assert.ok(project(tough).stats.pra.mean < baseline.stats.pra.mean);
  const thin = structuredClone(rows);
  thin.filter(row => row.teamId === '1').slice(0, 2).forEach(row => row.opponentId = '2');
  assert.equal(project(thin).stats.pra.mean, baseline.stats.pra.mean);
  const old = structuredClone(favorable);
  old.filter(row => row.teamId === '1').slice(0, 4).forEach(row => row.season = game.season - 2);
  assert.match(project(old).matchup, /0\/3 required/);
  const emptyCategory = structuredClone(favorable);
  emptyCategory.filter(row => row.teamId === '1').forEach(row => row.players['110'].assists = 0);
  assert.equal(project(emptyCategory).stats.assists.mean, 0);
});
test('NBA insufficient evidence stays collecting; missing appearances and post-tipoff data never manufacture projections', () => {
  assert.equal(simulateNBAGame(game, observations().filter(row => row.teamId === '1'), roster, now).status, 'collecting');
  const rows = observations();
  for (const row of rows) delete row.players['110'];
  assert.equal(simulateNBAGame(game, rows, roster, now).home.players.some(p => p.id === '110'), false);
  const normal = simulateNBAGame(game, observations(), roster, now);
  const future = { ...observations()[0], id: 'future', date: new Date(now + 1000).toISOString(), points: 9999 };
  assert.deepEqual(simulateNBAGame(game, [...observations(), future], roster, now), normal);
  assert.throws(() => simulateNBAGame(game, observations(), roster, Date.parse(game.date)), /after tipoff/);
  assert.equal(simulateNBAGame({ ...game, date: new Date(now + 20 * 60000).toISOString() }, observations(), roster, now).lockedAt, new Date(now).toISOString());
});
test('NBA daily performers rank three distinct players by matchup-adjusted PRA on the Eastern slate, not points or odds', () => {
  const first = simulateNBAGame(game, observations(), roster, now);
  const second = structuredClone(first);
  second.eventId = '901'; second.kickoff = '2026-11-18T01:00:00Z';
  second.home.players[1].stats.pra.mean = 99;
  const leaders = nbaDailyPerformers([first, second], '2026-11-17');
  assert.equal(leaders.length, 3); assert.equal(leaders[0].stats.pra.mean, 99);
  assert.equal(new Set(leaders.map(p => p.id)).size, 3);
  assert.deepEqual(nbaDailyPerformers([first], '2026-11-18'), []);
  second.status = 'collecting';
  assert.ok(nbaDailyPerformers([first, second], '2026-11-17').every(p => p.eventId === first.eventId));
});
test('Daily PRA leaders start collapsed and retain all three players, matchup details and the clean graphic export', async () => {
  const forecast = simulateNBAGame(game, observations(), roster, now);
  let exported, selection = null;
  let stateIndex = 0, locked = false, snapshot;
  const jsx = (type, props) => ({ type, props });
  const context = vm.createContext({ exports: {}, require(name) {
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name.includes('_shared/nbaSimulation')) return nbaModel;
    if (name === 'react') return { useEffect() {}, useState: () => {
      switch (stateIndex++) {
        case 0: return [new Date()];
        case 1: return [snapshot];
        default: return [selection, next => { selection = next; }];
      }
    } };
    if (name === './useSimulationGraphicAccess') return { useSimulationGraphicAccess: () => ({ allowed: true }) };
    if (name === './services/nbaSimulation') return { isNBADailyTripleLocked: () => locked,
      loadNBAAccuracy: () => assert.fail('Daily Triple export must not fetch final box scores') };
    if (name === './services/nbaSimulationGraphic') return { renderNBADailyTripleGraphic: async rows => { exported = rows; return new Blob(['png']); } };
    return {};
  } });
  vm.runInContext(compile('../src/NBAGameSimulation.tsx'), context);
  const render = (forecasts = [forecast]) => {
    stateIndex = 0;
    return context.exports.NBADailyPerformers({ forecasts, games: [{ ...game, eventId: game.id, status: 'FINAL' }], date: '2026-11-17' }).props.children[0];
  };
  const tree = render();
  assert.equal(tree.type, 'details');
  assert.equal(tree.props.open, undefined, 'The leaders panel is closed by default');
  assert.equal(tree.props.children[0].type, 'summary', 'Native disclosure supplies touch and keyboard behavior');
  const nodes = [];
  const visit = value => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') { nodes.push(value); visit(value.props?.children); }
  };
  visit(tree);
  assert.equal(nodes.filter(node => node.type === 'article').length, 3);
  assert.equal(nodes.filter(node => node.type === 'summary').length, 4);
  nodes.find(node => node.type === 'button' && node.props.children === 'Create Graphic').props.onClick();
  nodes.length = 0; visit(render());
  await nodes.find(node => node.type?.name === 'NBAGraphicDownload').props.generate(new AbortController().signal);
  assert.equal(exported.length, 3);
  assert.ok(exported.every(row => !('actual' in row)));
  nodes.find(node => node.type === 'input').props.onChange({ target: { checked: false } });
  nodes.length = 0; visit(render());
  const download = nodes.find(node => node.type?.name === 'NBAGraphicDownload');
  await download.props.generate(new AbortController().signal);
  assert.equal(exported.length, 2);
  assert.equal(exported[0].rank, 2);
  assert.ok(exported.every(row => row.player.name && /\d+ PTS \/ \d+ REB \/ \d+ AST/.test(row.projection)));
  locked = true;
  nodes.length = 0; visit(render());
  assert.equal(nodes.filter(node => node.type === 'article').length, 0, 'Live rankings never replace a missing locked snapshot');
  snapshot = { date: '2026-11-17', players: nbaModel.nbaDailyPerformers([forecast], '2026-11-17') };
  nodes.length = 0; visit(render([]));
  assert.deepEqual(nodes.filter(node => node.type === 'h4').map(node => node.props.children), Array.from(snapshot.players, player => player.name));
  const css = readFileSync(new URL('../src/nba.css', import.meta.url), 'utf8');
  assert.match(css, /@media \(max-width:480px\)/);
  assert.match(css, /\.nba-simulation-leaders-toggle strong \{ font-size: 13px;/);
  assert.match(css, /\.nba-simulation-leaders-toggle:focus-visible/);
});
test('NBA projections include a traded player using verified former-team appearances', () => {
  const traded = { ...roster[0], id: '4278104', name: 'Michael Porter Jr.' };
  const history = observations().filter(row => row.teamId === game.home.id).slice(0, 3).map(row => ({
    ...row, teamId: '17', players: { [traded.id]: row.players[roster[0].id] },
  }));
  const forecast = simulateNBAGame(game, observations(), [...roster, traded], now, neutral(), history);
  assert.ok(forecast.home.players.some(player => player.id === traded.id && player.games === 3));
});

test('Tied NBA projections get a repeatable overtime winner without modifying saved scores', () => {
  const forecast = simulateNBAGame(game, observations(), roster, now);
  forecast.home.score.mean = 110.2;
  forecast.away.score.mean = 110.3;
  const result = nbaModel.projectedNBAScore(forecast);
  assert.equal(result.overtime, true);
  assert.notEqual(result.home, result.away);
  assert.deepEqual(nbaModel.projectedNBAScore(forecast), result);
  assert.equal(forecast.home.score.mean, 110.2);
  forecast.home.score.mean = 112;
  assert.deepEqual(nbaModel.projectedNBAScore(forecast), { home: 112, away: 110, overtime: false });
});

test('On Fire lists the full Eastern slate by PRA without Daily Triple limits', () => {
  const forecast = simulateNBAGame(game, observations(), roster, now);
  const players = [...forecast.home.players.slice(0, 3), ...forecast.away.players.slice(0, 3)];
  players.forEach((player, index) => {
    player.stats.pra.mean = 10 + index;
    player.lastTenHits = { pra: [8, 9, 10, 8, 7, 10][index], points: 10 };
  });
  players[0].stats.minutes.mean = 6;
  players[5].excluded = true;
  assert.deepEqual(nbaDailyPerformers([forecast, forecast], '2026-11-17', 'fire').map(row => row.id),
    players.slice(0, 4).reverse().map(row => row.id));
  assert.equal(nbaDailyPerformers([forecast], '2026-11-18', 'fire').length, 0);
  assert.equal(nbaDailyPerformers([forecast], '2026-11-17').length, 3);
});
test('NBA player tables display whole-number projections without rounding the stored model', () => {
  const forecast = simulateNBAGame(game, observations(), roster, now);
  const player = forecast.home.players[0];
  player.stats.points.mean = 28.7;
  player.stats.rebounds.mean = 8.3;
  player.stats.assists.mean = 6.8;
  player.stats.pra.mean = 43.8;
  player.lastTenHits = { pra: 8, points: 7 };
  player.stats.threePointers = { mean: 3.7, p10: 1.2, p90: 5.6 };
  const slots = [];
  let cursor = 0;
  const jsx = (type, props) => ({ type, props });
  const context = vm.createContext({ exports: {}, require(name) {
    if (name === 'react') return { useEffect() {}, useState: initial => {
      const index = cursor++;
      if (!(index in slots)) slots[index] = initial;
      return [slots[index], value => slots[index] = value];
    } };
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name.includes('/_shared/nbaSimulation')) return nbaModel;
    return {};
  } });
  vm.runInContext(compile('../src/NBAGameSimulation.tsx'), context);
  const render = (eventId = game.id) => {
    cursor = 0;
    return context.exports.default({ game: { ...game, eventId }, forecast });
  };
  let tree = render();
  const nodes = [];
  const visit = value => {
    if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') { nodes.push(value); visit(value.props?.children); }
  };
  visit(tree);
  assert.equal(nodes.filter(node => node.props?.role === 'region').length, 1);
  assert.equal(nodes.find(node => node.props?.role === 'region').props['aria-label'], 'Away Team projected player statistics');
  const homeButton = () => nodes.find(node => node.type === 'button' && node.props['aria-label'] === `${game.home.abbr} ${game.home.name}`);
  homeButton().props.onClick();
  tree = render(); nodes.length = 0; visit(tree);
  assert.equal(nodes.find(node => node.props?.role === 'region').props['aria-label'], 'Home Team projected player statistics');
  assert.equal(homeButton().props['aria-pressed'], true);
  const flames = () => nodes.filter(node => node.props?.className === 'nba-projection-flame');
  assert.equal(flames().length, 1);
  assert.match(flames()[0].props.title, /PRA projection in 8 of the last 10/);
  nodes.find(node => node.props?.ariaLabel === 'NBA projected player statistics').props.onSelect('points');
  tree = render(); nodes.length = 0; visit(tree);
  assert.equal(flames().length, 0);
  const row = nodes.find(node => node.type === 'tr' && node.props.children[0]?.props.children[0] === player.name);
  const values = row.props.children.filter(node => node.type === 'td').map(node => node.props.children);
  assert.equal(values[1], '29'); assert.equal(values[2], '8'); assert.equal(values[3], '7');
  assert.equal(values[4], '4');
  assert.equal(values[5].props.children, '44');
  assert.equal(player.stats.points.mean, 28.7, 'Display formatting must not mutate evidence or learning baselines');
  tree = render('901'); nodes.length = 0; visit(tree);
  assert.equal(nodes.find(node => node.props?.role === 'region').props['aria-label'], 'Away Team projected player statistics', 'A different game resets the team selection');
});
test('NBA three-pointers retain real zeroes, reject invalid made/attempted pairs and preserve older archives without invented stats', () => {
  const raw = summary('800', new Date(now - 86400000).toISOString());
  const category = raw.boxscore.players[0].statistics[0];
  category.labels.push('3PT');
  category.athletes.forEach((row, i) => row.stats.push(i ? '0-3' : '3-7'));
  const parsed = nbaSimulationBox(raw, '800', now);
  assert.equal(parsed[0].players['110'].threePointers, 3);
  assert.equal(parsed[0].players['111'].threePointers, 0);
  assert.equal(parsed[1].players['210'].threePointers, undefined);
  category.athletes[0].stats[4] = '4-3';
  assert.throws(() => nbaSimulationBox(raw, '800', now), /three-point statistics/);
  const rows = observations();
  rows.forEach(row => Object.values(row.players).forEach((line, i) => line.threePointers = i ? 0 : 3));
  const forecast = simulateNBAGame(game, rows, roster, now);
  assert.equal(parse(forecast), forecast);
  assert.ok(forecast.home.players.find(p => p.id === '110').stats.threePointers.mean > 0);
  assert.equal(forecast.home.players.find(p => p.id === '111').stats.threePointers.mean, 0);
  for (const team of [forecast.home, forecast.away]) for (const p of team.players) {
    assert.ok(p.stats.threePointers.mean * 3 <= p.stats.points.mean + .03);
    assert.ok(Math.abs(p.stats.pra.mean - p.stats.points.mean - p.stats.rebounds.mean - p.stats.assists.mean) < .02);
  }
  const old = simulateNBAGame(game, observations(), roster, now);
  assert.equal(parse(old), old);
  assert.equal(old.home.players[0].stats.threePointers, undefined);
  const invalid = structuredClone(forecast);
  invalid.home.players[0].stats.threePointers.mean = 999;
  assert.throws(() => parse(invalid), /invalid forecast/);
  const thin = observations();
  thin.filter(row => row.teamId === '1').slice(0, 2).forEach(row => row.players['110'].threePointers = 3);
  assert.ok(simulateNBAGame(game, thin, roster, now).home.players.find(p => p.id === '110').stats.threePointers.mean > 0);
});
test('NBA last ten compares displayed pregame projections by stat, skipping DNPs and duplicates', async () => {
  const forecast = simulateNBAGame(game, observations(), roster, now);
  const player = forecast.home.players[0];
  const history = Array.from({ length: 12 }, (_, index) => ({
    event_id: String(index), event_start: new Date(now - (index + 1) * 86400000).toISOString(),
    forecast_at: new Date(now - (index + 2) * 86400000).toISOString(), settled_at: new Date(now - 1000).toISOString(),
    payload: { home: { id: '1', players: [{ id: player.id, stats: { points: { mean: 25.4 }, rebounds: { mean: 7 }, pra: { mean: 35 } } }] } },
    actuals: { home: { id: '1', players: { [player.id]: { minutes: index === 0 ? 0 : 32, points: index <= 8 || index === 11 ? 25 : 0, rebounds: index <= 7 ? 7 : 6, assists: 5 } } }, away: { players: {} } },
  }));
  await addNBAProjectionHits(forecast, history.slice(0, 10));
  assert.equal(player.lastTenHits, undefined);
  await addNBAProjectionHits(forecast, [...Array(150).fill(history[1]), ...history.slice(0, 10)], async offset => {
    assert.equal(offset, 160);
    return history.slice(10);
  });
  assert.deepEqual(player.lastTenHits, { points: 8, rebounds: 7, pra: 8 });
});
test('NBA fixed targets compare the last ten actual PRA totals to one current rounded projection', async () => {
  const { currentNBAHits } = await import('../supabase/functions/_shared/nbaSimulation.ts');
  const player = { id: '1', stats: { pra: { mean: 37.8 } } };
  const rows = Array.from({ length: 11 }, (_, index) => ({ players: { 1: { points: index < 8 || index === 10 ? 28 : 27, rebounds: 6, assists: 4 } } }));
  assert.equal(currentNBAHits(rows, player).pra, 8);
  assert.equal(currentNBAHits(rows.slice(0, 9), player).pra, undefined);
  player.stats.pra.mean = 39;
  assert.equal(currentNBAHits(rows, player).pra, 0);
});
test('NBA crowded rotations preserve established minutes before bench minutes within the team budget', () => {
  const rows = observations();
  const home = rows.filter(row => row.teamId === game.home.id);
  const project = () => simulateNBAGame(game, rows, roster, now).home.players;
  for (const row of home) {
    row.players['110'].minutes = 36;
    row.players['119'].minutes = 12;
  }
  const players = project();
  assert.equal(players.find(player => player.id === '110').stats.minutes.mean, 36);
  assert.ok(players.find(player => player.id === '119').stats.minutes.mean < 12 * 240 / 268);
  assert.ok(Math.abs(players.reduce((sum, player) => sum + player.stats.minutes.mean, 0) - 240) < .06);
  for (const row of home) for (const line of Object.values(row.players)) line.minutes = 38;
  assert.ok(project().every(player => player.stats.minutes.mean === 24));
});
test('NBA recent form uses five played games across an injury gap and counts scoreless appearances', () => {
  const rows = observations();
  const games = rows.filter(row => row.teamId === '1');
  const project = () => simulateNBAGame(game, rows, roster, now).home.players.find(player => player.id === '110');
  const scoreless = { points: 0, rebounds: 0, assists: 0, minutes: 0 };
  for (const row of games) {
    row.possessions = 98;
    delete row.players['110'];
  }
  const lines = Array.from({ length: 8 }, (_, index) => ({ points: index < 5 ? 38 : 21, rebounds: 9, assists: 8, minutes: index < 5 ? 36 : 28 }));
  lines.forEach((line, index) => { games[index].players['110'] = line; });
  const uninterrupted = project();
  for (const row of games.slice(1, 5)) delete row.players['110'];
  games[2].players['110'] = scoreless;
  games[4].players['110'] = scoreless;
  lines.slice(1).forEach((line, index) => { games[index + 5].players['110'] = line; });
  const returned = project();
  assert.equal(returned.games, 8);
  assert.deepEqual(returned.stats, uninterrupted.stats);
  games[1].players['110'] = { ...scoreless, minutes: 12 };
  const played = project();
  assert.equal(played.games, 9);
  assert.ok(played.stats.minutes.mean < returned.stats.minutes.mean);
  assert.ok(played.stats.points.mean < returned.stats.points.mean);
});
test('NBA supported recent form and role increase main forecasts while a neutral history has no forced star boost', () => {
  const rows = observations();
  const player = input => simulateNBAGame(game, input, roster, now).home.players.find(p => p.id === '110');
  rows.filter(row => row.teamId === '1').forEach(row => {
    row.players['110'] = { points: 25, rebounds: 8, assists: 6, minutes: 32 };
  });
  const baseline = player(rows);
  assert.match(baseline.matchup, /Recent-form adjustments PTS 0%, REB 0%, AST 0%/);
  const strong = structuredClone(rows);
  strong.filter(row => row.teamId === '1').slice(0, 5).forEach(row => {
    row.players['110'] = { points: 40, rebounds: 12, assists: 10, minutes: 38 };
  });
  const raised = player(strong);
  assert.ok(raised.stats.pra.mean > baseline.stats.pra.mean * 1.2);
  assert.ok(raised.stats.minutes.mean > baseline.stats.minutes.mean);
  assert.match(raised.matchup, /Recent-form adjustments PTS [1-9]/);
});
test('NBA teammate absences never filter recent appearances for either roster', () => {
  const rows = observations(), players = structuredClone(roster);
  for (const team of [game.home, game.away]) {
    const absent = players.find(player => player.teamId === team.id);
    absent.excluded = true;
    absent.status = 'Out';
    rows.filter(row => row.teamId === team.id).forEach((row, index) => {
      row.completePlayers = true;
      if (index >= 4) delete row.players[absent.id];
      for (const line of Object.values(row.players)) line.minutes = index < 4 ? 30 : 12;
    });
  }
  const result = simulateNBAGame(game, rows, players, now);
  for (const team of [result.home, result.away]) {
    assert.deepEqual(team.players.map(player => player.id).sort(), players.filter(player => !player.excluded && player.teamId === team.id).map(player => player.id).sort());
    for (const player of team.players) {
      assert.equal(player.games, 12);
      assert.ok(player.stats.minutes.mean > 25);
      assert.match(player.matchup, /Opponent defense uses 8 verified complete games/);
    }
  }
});
test('NBA opposing rotation absences change personal PRA only with enough verified complete without-player games', () => {
  const rows = observations(), players = structuredClone(roster);
  rows.filter(row => row.teamId === '2').forEach((row, i) => {
    row.completePlayers = true;
    row.allowed = i < 8 ? 115 : 70;
    if (i < 8) delete row.players['210'];
  });
  const ownPlayer = (input, roster) => simulateNBAGame(game, input, roster, now).home.players.find(p => p.id === '110');
  const healthy = ownPlayer(rows, players);
  players.find(p => p.id === '210').excluded = true;
  players.find(p => p.id === '210').status = 'Out';
  const injured = ownPlayer(rows, players);
  assert.ok(injured.stats.points.mean > healthy.stats.points.mean * 1.05);
  assert.match(injured.matchup, /Opponent defense uses 8 verified complete games/);
  const incomplete = structuredClone(rows);
  incomplete.filter(row => row.teamId === '2').forEach(row => row.completePlayers = false);
  assert.doesNotMatch(ownPlayer(incomplete, players).matchup, /Opponent defense uses/);
});
test('NBA learning retains explicit neutral baselines and no correction activates without validated settled evidence', () => {
  const baseline = simulateNBAGame(game, observations(), roster, now, neutral());
  const learning = neutral(); learning.pra = { ...learning.pra, active: true, adjustment: 1.05 };
  const adjusted = simulateNBAGame(game, observations(), roster, now, learning);
  assert.deepEqual(adjusted.baseline, baseline.baseline);
  assert.ok(Math.abs(adjusted.home.players[0].stats.pra.mean - baseline.home.players[0].stats.pra.mean * 1.05) < .02);
  assert.equal(neutral().score.active, false);
  assert.equal(neutral().pra.adjustment, 1);
});
test('NBA scoring uses verified without-player evidence only when at least eight complete games support it', () => {
  const rows = observations(), players = structuredClone(roster);
  players[0].excluded = true; players[0].status = 'Out';
  for (const [i, row] of rows.filter(row => row.teamId === '1').entries()) {
    row.completePlayers = true;
    if (i >= 4) delete row.players[players[0].id];
  }
  const result = simulateNBAGame(game, rows, players, now);
  assert.ok(result.warnings.some(warning => warning.includes('8 fully accounted games')));
  const incomplete = observations();
  const fallback = simulateNBAGame(game, incomplete, players, now);
  assert.ok(fallback.warnings.some(warning => warning.includes('no injury-specific adjustment')));
});
test('NBA parser validates game identities, complete stat pairs, DNPs, schedules and availability without inventing zeroes', () => {
  const raw = summary('800', new Date(now - 86400000).toISOString());
  const rows = nbaSimulationBox(raw, '800', now);
  assert.equal(rows[0].players['110'].minutes, 24.5);
  assert.equal(rows[0].possessions, 105);
  assert.equal(rows[0].points, 110);
  assert.throws(() => readNBASimulationGame(raw, '801'), /verified/);
  assert.throws(() => nbaSimulationBox(summary(), game.id, now), /before/);
  raw.boxscore.players[0].statistics[0].athletes[0].didNotPlay = true;
  assert.equal(nbaSimulationBox(raw, '800', now)[0].players['110'], undefined);
  raw.boxscore.teams[0].statistics.pop();
  assert.throws(() => nbaSimulationBox(raw, '800', now), /incomplete/);
  const players = nbaSimulationRoster({ team: { id: '1' }, athletes: [{ id: '8', displayName: 'Player', position: { abbreviation: 'G' }, injuries: [{ status: 'Out' }], status: { type: 'active' } }] }, '1');
  assert.equal(players[0].excluded, true);
  assert.equal(nbaAvailabilityKey(players), nbaAvailabilityKey([...players].reverse()));
  const event = { id: '800', date: new Date(now - 86400000).toISOString(), season: { type: 2 }, competitions: raw.header.competitions };
  assert.equal(nbaSimulationSchedule({ team: { id: '1' }, events: [event] }, '1', now).length, 1);
  assert.throws(() => readNBASimulationScope({ ...scope, awayTeamId: '1' }), /valid NBA/);
});
test('NBA saved forecast parser rejects wrong teams, reschedules, invalid ranges, missing players and late forecasts', () => {
  const forecast = simulateNBAGame(game, observations(), roster, now);
  for (const change of [
    row => { row.homeTeamId = '99'; }, row => { row.kickoff = new Date(Date.parse(game.date) + 60000).toISOString(); },
    row => { row.home.players[0].stats.pra.mean = NaN; }, row => { row.forecastAt = game.date; },
    row => { row.home.players[0].stats.points.p10 = 10000; }, row => { row.home.players.push(row.home.players[0]); },
  ]) { const invalid = structuredClone(forecast); change(invalid); assert.throws(() => parse(invalid), /invalid forecast/); }
});
test('NBA backfill alternates teams, caches verified boxes, bounds fetch concurrency and creates an early supported forecast', async () => {
  const cacheRows = new Map(), calls = [];
  let active = 0, maximum = 0;
  const job = { createdAt: new Date(now).toISOString(), references: ['1', '2'].flatMap(teamId => Array.from({ length: 12 }, (_, i) => ({
    id: `${teamId}${100 + i}`, date: new Date(now - (i + 1) * 86400000).toISOString(), teamId, opponentId: teamId === '1' ? '2' : '1',
  }))) };
  const cache = { readMany: async keys => new Map(keys.filter(key => cacheRows.has(key)).map(key => [key, cacheRows.get(key)])),
    write: async (key, value) => cacheRows.set(key, value) };
  const get = async url => {
    active++; maximum = Math.max(maximum, active); calls.push(url);
    await new Promise(resolve => setImmediate(resolve));
    const id = new URL(url).searchParams.get('event'), ref = job.references.find(row => row.id === id);
    active--; return summary(id, ref.date);
  };
  const first = await advanceNBASimulation(game, job, get, cache, roster, now, neutral());
  assert.equal(first.result.status, 'collecting'); assert.equal(calls.length, 12); assert.ok(maximum <= 3);
  const second = await advanceNBASimulation(game, job, get, cache, roster, now, neutral());
  assert.equal(second.result.status, 'ready'); assert.equal(calls.length, 24); assert.equal(second.remaining, 0);
  await advanceNBASimulation(game, job, get, cache, roster, now, neutral());
  assert.equal(calls.length, 24, 'Verified historical evidence is reused');
});
test('NBA archive reads never backfill after tipoff and preserve existing pregame forecasts during refresh failures', async () => {
  const forecast = simulateNBAGame(game, observations(), roster, now);
  let saved = { payload: forecast, event_start: game.date }, waiting = { last_error: 'Provider unavailable' }, queued = 0;
  const admin = { from(table) { const result = { data: table === 'gamewire_nba_forecasts' ? saved : waiting, error: null };
    const query = { select() { return this; }, eq() { return this; }, maybeSingle: async () => result }; return query;
  }, rpc: async () => { queued++; return { error: null }; } };
  const result = await loadNBAGameSimulation(admin, scope, async () => true, now);
  assert.equal(result.status, 'ready'); assert.match(result.warnings.at(-1), /Refresh delayed/);
  const locked = await loadNBAGameSimulation(admin, scope, async () => { throw new Error('Must not claim'); }, Date.parse(game.date) + 1);
  assert.equal(locked.refreshing, false); assert.equal(queued, 1);
  saved = null;
  await assert.rejects(loadNBAGameSimulation(admin, scope, async () => true, Date.parse(game.date) + 1), /never generated after tipoff/);
});
test('NBA discovery queues only unique upcoming regular-season/playoff games inside fourteen days', async () => {
  let queued;
  const event = (id, offset, phase = 2, state = 'pre') => ({ id, date: new Date(now + offset).toISOString(),
    season: { type: phase }, competitions: [{ status: { type: { state } } }] });
  const admin = { rpc: async (_name, args) => { queued = args.games; return { error: null }; } };
  const requested = [];
  await warmNBAGameSimulations(admin, async url => { requested.push(url); assert.match(url, /dates=\d{8}&limit=1000$/); return { events: [
    event('1', 86400000), event('2', 86400000, 3), event('3', -1), event('4', 15 * 86400000),
    event('5', 86400000, 1), event('6', 86400000, 2, 'in'),
  ] }; }, now);
  assert.deepEqual(queued.map(row => row.event_id), ['1', '2']);
  assert.equal(requested.length, 16);
});
test('NBA final settlement archives actual player zeroes, leaves DNP missing and rejects wrong matchups without mutating forecasts', async () => {
  const date = new Date(now - 86400000).toISOString(), forecast = simulateNBAGame(game, observations(), roster, now);
  const pending = { event_id: game.id, event_start: date, payload: forecast }, writes = [];
  const fluent = result => new Proxy({ then: (resolve, reject) => Promise.resolve(result).then(resolve, reject) }, {
    get(target, key) { return key in target ? target[key] : () => fluent(result); },
  });
  const admin = { from() { return {
    select: () => fluent({ data: [pending], error: null }),
    update: value => { writes.push(value); return fluent({ error: null }); },
  }; } };
  const raw = summary(game.id, date);
  raw.boxscore.players[0].statistics[0].athletes[0].stats = ['20', '0', '0', '0'];
  raw.boxscore.players[0].statistics[0].athletes[1].didNotPlay = true;
  assert.equal((await settleNBAGameSimulations(admin, async () => raw, now)).settled, 1);
  assert.equal(writes[0].actuals.home.players['110'].points, 0);
  assert.equal(writes[0].actuals.home.players['111'], undefined);
  assert.deepEqual(Object.keys(writes[0]).sort(), ['actuals', 'settled_at']);
  raw.header.competitions[0].date = new Date(now - 2 * 86400000).toISOString();
  const failed = await settleNBAGameSimulations(admin, async () => raw, now);
  assert.equal(failed.settled, 0); assert.match(failed.issues[0], /does not match/);
});
const compile = path => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
test('NBA device forecasts restore on cold start, preserve newer ready data and report storage and malformed accuracy failures', async () => {
  const saved = new Map(), frontendGame = { ...game, eventId: game.id };
  let response = simulateNBAGame(game, observations(), roster, now), failStorage = false;
  const initial = response;
  const runtime = () => {
    const context = vm.createContext({ exports: {}, AbortController, Error, Response, setTimeout, clearTimeout, console,
      require(name) {
        if (name.includes('supabaseClient')) return { supabase: {
          auth: { getSession: async () => ({ data: { session: { access_token: 'fixture', user: { is_anonymous: false } } }, error: null }) },
          functions: { invoke: async () => ({ data: response, error: null }) },
        } };
        if (name.includes('draftStorage')) return { createDraftStorage: name => {
          assert.equal(name, 'gamewire-nba-simulations');
          return { load: async key => saved.get(key), save: async (key, value) => {
            if (failStorage) throw new Error('Storage quota');
            saved.set(key, structuredClone(value));
          } };
        } };
        return nbaModel;
      } });
    vm.runInContext(compile('../src/services/nbaSimulation.ts'), context);
    return context.exports;
  };
  const api = runtime(), signal = new AbortController().signal;
  assert.equal((await api.loadNBASimulation(frontendGame, signal)).status, 'ready');
  assert.equal(api.readCachedNBASimulation(frontendGame).status, 'ready');
  assert.deepEqual(await runtime().readSavedNBASimulation(frontendGame), initial);
  const newer = structuredClone(initial); newer.forecastAt = new Date(now + 60000).toISOString(); response = newer;
  await api.loadNBASimulation(frontendGame, signal);
  response = initial;
  assert.equal((await api.loadNBASimulation(frontendGame, signal)).forecastAt, newer.forecastAt);
  response = { games: [{ eventId: game.id, kickoff: game.date, forecast: initial, actuals: { home: null }, settledAt: new Date(now).toISOString() }], issues: [] };
  await assert.rejects(api.loadNBAAccuracy([frontendGame], signal), /not been verified/);
  response = initial; failStorage = true;
  assert.ok((await api.loadNBASimulation(frontendGame, signal)).warnings.some(warning => warning.includes('Device storage')));
});
test('NBA simulation requests time out during stalled session lookup without starting a stale forecast request', async () => {
  let timeout, releaseSession, invoked = false;
  const context = vm.createContext({ exports: {}, AbortController, Error, Response,
    setTimeout: run => { timeout = run; return 1; }, clearTimeout() {},
    require(name) {
      if (name.includes('supabaseClient')) return { supabase: {
        auth: { getSession: () => new Promise(resolve => { releaseSession = resolve; }) },
        functions: { invoke: () => { invoked = true; } },
      } };
      if (name.includes('draftStorage')) return { createDraftStorage: () => ({}) };
      return nbaModel;
    } });
  vm.runInContext(compile('../src/services/nbaSimulation.ts'), context);
  const pending = context.exports.loadNBASimulation({ ...game, eventId: game.id }, new AbortController().signal);
  timeout();
  await assert.rejects(pending, /timed out/);
  releaseSession({ data: { session: { access_token: 'fixture', user: {} } }, error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(invoked, false);
});
test('NBA graphics reuse the Best Bet renderer and preserve every supported row without player likenesses', async () => {
  let rendered;
  const context = vm.createContext({ exports: {}, Error, Blob, Math,
    require: () => ({ renderBetGraphic: async options => { rendered = options; return new Blob(['png']); } }) });
  vm.runInContext(compile('../src/services/nbaSimulationGraphic.ts').replaceAll('import.meta.env.BASE_URL', JSON.stringify('/')), context);
  await context.exports.renderNBASimulationGraphic('NBA results', 'Verified archived forecasts', Array.from({ length: 40 }, (_, i) =>
    ({ title: `Player ${i}`, detail: 'Personal game evidence', line: '20 PTS / 10 REB / 5 AST', note: '35 projected PRA' })));
  assert.equal(rendered.typography, 'brand');
  assert.equal(rendered.rows.length, 40);
  assert.equal(rendered.rows[39].name, 'Player 39');
  assert.equal(rendered.rows[39].note, '35 projected PRA');
  assert.ok(rendered.rows.every(row => !row.photo && !row.odds && !row.result));
  await assert.rejects(context.exports.renderNBASimulationGraphic('Empty', 'Slate', []), /No verified/);
});
test('NBA database skips timestamp-only pregame revisions but saves meaningful changes', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    const sql = readFileSync(new URL('../supabase/nba-game-simulations.sql', import.meta.url), 'utf8');
    await db.exec(sql.slice(0, sql.indexOf('select cron.unschedule')) + '\ncommit;');
    const kickoff = new Date(Date.now() + 120 * 60000).toISOString();
    const token = '00000000-0000-4000-8000-000000000001';
    await db.query('select public.gamewire_queue_nba_simulations($1::jsonb)', [JSON.stringify([{ event_id: game.id, event_start: kickoff }])]);
    assert.equal((await db.query('select public.gamewire_claim_nba_simulation($1,$2::uuid) as claimed', [game.id, token])).rows[0].claimed, true);
    const save = async payload => (await db.query('select public.gamewire_save_nba_simulation($1::uuid,$2::jsonb) as payload', [token, JSON.stringify(payload)])).rows[0].payload;
    const revisions = async () => (await db.query('select count(*)::int as n from public.gamewire_nba_simulation_revisions')).rows[0].n;
    const forecast = simulateNBAGame({ ...game, date: kickoff }, observations(), roster, now);
    const first = await save(forecast);
    const duplicate = { ...first, forecastAt: new Date(Date.parse(first.forecastAt) + 60000).toISOString() };
    assert.deepEqual(await save(duplicate), first);
    assert.equal(await revisions(), 1);
    duplicate.home.score.mean += 1;
    assert.equal((await save(duplicate)).home.score.mean, duplicate.home.score.mean);
    assert.equal(await revisions(), 2);
  } finally { await db.close(); }
});

test('NBA database leases, pregame locks, late availability revisions, immutable finals and RLS are enforced', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    const sql = readFileSync(new URL('../supabase/nba-game-simulations.sql', import.meta.url), 'utf8');
    await db.exec(sql.slice(0, sql.indexOf('select cron.unschedule')) + '\ncommit;');
    const kickoff = new Date(Date.now() + 20 * 60000).toISOString(), token = '00000000-0000-4000-8000-000000000001';
    await db.query('select public.gamewire_queue_nba_simulations($1::jsonb)', [JSON.stringify([{ event_id: game.id, event_start: kickoff }])]);
    assert.equal((await db.query('select public.gamewire_claim_nba_simulation($1,$2::uuid) as claimed', [game.id, token])).rows[0].claimed, true);
    assert.equal((await db.query('select public.gamewire_claim_nba_simulation($1,$2::uuid) as claimed', [game.id, token])).rows[0].claimed, false);
    const forecast = simulateNBAGame({ ...game, date: kickoff }, observations(), roster, now);
    const save = payload => db.query('select public.gamewire_save_nba_simulation($1::uuid,$2::jsonb) as payload', [token, JSON.stringify(payload)]);
    const first = (await save(forecast)).rows[0].payload;
    assert.ok(first.lockedAt); assert.ok(Date.parse(first.forecastAt) > now);
    const changed = structuredClone(first); changed.home.score.mean = 999;
    assert.equal((await save(changed)).rows[0].payload.home.score.mean, first.home.score.mean, 'Routine refreshes cannot alter locked forecasts');
    changed.availabilityKey += '|confirmed-out';
    assert.equal((await save(changed)).rows[0].payload.home.score.mean, 999, 'Verified availability changes may revise before tipoff');
    assert.equal((await db.query('select count(*)::int as n from public.gamewire_nba_simulation_revisions')).rows[0].n, 2);
    await db.exec("update public.gamewire_nba_forecasts set event_start=clock_timestamp()-interval '1 minute',forecast_at=clock_timestamp()-interval '2 minutes'");
    await assert.rejects(db.exec("update public.gamewire_nba_forecasts set payload='{}'::jsonb"), /immutable after tipoff/);
    await db.exec("update public.gamewire_nba_forecasts set actuals='{}'::jsonb,settled_at=clock_timestamp()");
    await db.exec('set role anon');
    await assert.rejects(db.exec('select * from public.gamewire_nba_forecasts'), /permission denied/);
    await db.exec('reset role');
    assert.match(sql, /gamewire-warm-nba-simulations','\*\/5/);
    assert.match(sql, /gamewire-dispatch-nba-simulations','\* \* \* \* \*'/);
  } finally { await db.close(); }
});
