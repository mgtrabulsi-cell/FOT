import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { archivedProjectionOvertimeEvidence, modelProjectedOvertime, projectedSimulationScore, selectedSimulationScenario, legacyNFLSimulationVersion, previousNFLSimulationVersion, nflSimulationVersion, readNFLGameSimulation, roundedSimulationBox, simulateNFLGame, simulateNFLTeamScore, simulationBox, simulationGame, simulationObservations, simulationPlayerWeights, simulationPlayerLogs, simulationPlayerSeasons, simulationSchedule } from '../supabase/functions/_shared/nflSimulation.ts';
import { simulationPasserRushingAdjustment } from '../supabase/functions/_shared/nflSimulation.ts';
import * as qbMatchup from '../supabase/functions/_shared/nflSimulationMatchup.ts';
import { alignSimulationEvidence, matchesSimulationAlignment, reconcileSimulationProjections, simulationAlignmentStamp, simulationAllowsMoneyline, simulationAllowsTeamPick } from '../supabase/functions/_shared/nflSimulationAlignment.ts';
import { modelVersion } from '../supabase/functions/_shared/gamewaire.ts';
import { learnAdjustment } from '../supabase/functions/_shared/gamewireLearning.ts';
import { archivePlayerForecast } from '../supabase/functions/_shared/gamewireForecasts.ts';
import { scoreboardPicks } from '../supabase/functions/_shared/gamewaireScoreboard.ts';
import { advanceSimulation, prepareSimulation } from '../supabase/functions/_shared/nflSimulationSources.ts';
import { withTeamPositionEstimates } from '../supabase/functions/_shared/nflSimulationEstimates.ts';
import { loadNFLFireHits, loadNFLGameSimulation, loadNFLSimulationAccuracy, runNFLGameSimulation, savedNFLGameSimulation, settleNFLGameSimulations, warmNFLGameSimulations } from '../supabase/functions/_shared/nflSimulationBackend.ts';
import { buildSimulationAccuracy, compareSimulationAccuracy, currentYardageHits, nflYardageHistory, nflFireHits, readSimulationAccuracyScope, readSimulationAccuracyReport, settleTopProjectedTouchdown, topProjectedTouchdownPlayer } from '../supabase/functions/_shared/nflSimulationAccuracy.ts';

import { nflReceivingLeaders } from '../src/services/nflReceivingLeaders.ts';

test('NFL On Fire compares one yardage target against ten distinct prior actuals without historical forecasts', () => {
  const before = Date.parse('2026-12-25T01:15Z');
  const boxes = Array.from({ length: 12 }, (_, index) => ({ id: String(index), date: new Date(before - index * 86400000).toISOString(),
    teams: [{ players: { 42: { receivingYards: index >= 1 && index <= 9 ? 85 : 0, rushingYards: 12, passingYards: 205 } } }] }));
  const games = nflYardageHistory([...boxes.reverse(), boxes[2]], before)[42];
  assert.deepEqual(currentYardageHits(games, 'receivingYards', 85), { count: 9, games: 10 });
  assert.equal(currentYardageHits(games, 'receivingYards', 86).count, 0);
  assert.equal(currentYardageHits(games, 'rushingYards', 12).count, 10);
  assert.equal(currentYardageHits(games, 'passingYards', 205).count, 10);
  assert.equal(currentYardageHits(games, 'receptions', 1), undefined);
  assert.equal(currentYardageHits(games.slice(1), 'receivingYards', 85), undefined);
  delete games[0].passingYards;
  assert.equal(currentYardageHits(games, 'passingYards', 205), undefined);
});

test('NFL On Fire groups qualifying categories with the displayed weekly projections', () => {
  const { initial, kickoff } = backendFixture({ ready: true });
  const scenario = initial.scenarios.find(row => row.home && row.away);
  const forecast = simulationWithQBSelection(initial, scenario.id);
  const box = roundedSimulationBox(scenario.home);
  const player = scenario.home.players.find(row => box.players[row.id].receptions > 0 && box.players[row.id].receivingYards > 0);
  const slate = [{ eventId: forecast.eventId, date: kickoff, home: scenario.home, away: scenario.away }];
  const forecasts = { [forecast.eventId]: forecast };
  const result = nflReceivingLeaders(slate, forecasts, { [player.id]: { receptions: { count: 8, games: 10 }, receivingYards: { count: 6, games: 7 }, rushingYards: { count: 3, games: 4 } } });
  assert.deepEqual(result.leaders, nflReceivingLeaders(slate, forecasts).leaders);
  assert.equal(result.onFire.length, 1);
  const target = box.players[player.id].receivingYards;
  const actuals = Array.from({ length: 10 }, (_, index) => ({ receivingYards: index < 8 ? target : target - 1, receptions: 99 }));
  const fixed = nflReceivingLeaders(slate, forecasts, undefined, { [player.id]: actuals });
  assert.deepEqual(fixed.onFire[0].stats, [{ label: 'Receiving yards', count: 8, games: 10, projected: target }]);
  assert.deepEqual(result.onFire[0].stats, [
    { label: 'Receiving yards', count: 6, games: 7, projected: box.players[player.id].receivingYards },
    { label: 'Receptions', count: 8, games: 10, projected: box.players[player.id].receptions },
  ]);
});

test('NFL On Fire keeps the top ten players after ranking the entire slate', () => {
  const { initial, kickoff } = backendFixture({ ready: true });
  const scenario = initial.scenarios.find(row => row.home && row.away);
  const forecast = simulationWithQBSelection(initial, scenario.id);
  const box = roundedSimulationBox(scenario.home);
  const receiver = scenario.home.players.find(row => box.players[row.id].receivingYards > 0);
  const forecasts = {}, hits = {};
  const slate = Array.from({ length: 11 }, (_, index) => {
    const eventId = String(1000 + index);
    const copy = structuredClone(forecast);
    copy.eventId = eventId;
    const player = selectedSimulationScenario(copy).home.players.find(row => row.id === receiver.id);
    player.id = String(90000 + index);
    hits[player.id] = { receivingYards: { count: index === 10 ? 5 : 4, games: 5 } };
    forecasts[eventId] = copy;
    return { eventId, date: kickoff, home: scenario.home, away: scenario.away };
  });
  const { onFire } = nflReceivingLeaders(slate, forecasts, hits);
  assert.equal(onFire.length, 10);
  assert.equal(onFire[0].id, '90010');
});

test('NFL On Fire grades each displayed stat separately over ten distinct prior appearances', () => {
  const before = Date.parse('2026-12-20T12:00:00Z');
  const games = Array.from({ length: 12 }, (_, index) => {
    const kickoff = before - index * 86400000;
    return { eventId: String(index), kickoff: new Date(kickoff).toISOString(), forecastAt: new Date(kickoff - 1000).toISOString(),
      settledAt: new Date(kickoff + 1000).toISOString(), players: Object.entries({ receptions: 8, receivingYards: 7, rushingYards: 9, passingYards: 10 })
        .map(([stat, threshold]) => ({ playerId: '42', stat, projected: 4.4, displayed: 4, actual: index > 0 && index <= threshold ? 4 : 3 })) };
  });
  const record = (count, games = 10) => ({ count, games });
  assert.deepEqual(nflFireHits([...games].reverse(), before), { 42: { receptions: record(8), rushingYards: record(9), passingYards: record(10) } });
  assert.deepEqual(nflFireHits([...games.slice(1, 5), games[1]], before), {});
  for (const [size, minimum] of [[5, 4], [6, 5], [7, 6], [8, 7], [9, 8], [10, 8]]) {
    const sample = games.slice(1, size + 1).map((game, index) => ({ ...game, players: [{ ...game.players[0], actual: index < minimum ? 4 : 3 }] }));
    assert.deepEqual(nflFireHits(sample, before), { 42: { receptions: record(minimum, size) } });
    sample[0].players[0].actual = 3;
    assert.deepEqual(nflFireHits(sample, before), {});
  }
  games[1].players.shift();
  assert.deepEqual(nflFireHits(games, before), { 42: { rushingYards: record(9), passingYards: record(10) } });
});
import { loadSimulationLearning, neutralSimulationLearning, simulationLearningBaselines } from '../supabase/functions/_shared/nflSimulationLearning.ts';
import { readOvertimeDrives, simulateOvertime, validateOvertimeEvidence } from '../supabase/functions/_shared/nflSimulationOvertime.ts';
import { PGlite } from '@electric-sql/pglite';

const now = Date.parse('2026-11-05T18:00:00Z');
test('Passer rushing matchup requires recorded role evidence and shrinks bounded efficiency, not all-rusher totals', () => {
  const rows = (yards, attempts = 5, count = 8) => Array.from({ length: count }, () => ({
    ...side('3', false), players: { '31': { passingAttempts: 30, rushingAttempts: attempts, rushingYards: yards },
      '33': { rushingAttempts: 20, rushingYards: 2000 } },
  }));
  const weights = Array(8).fill(1), baseline = rows(20);
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, baseline, weights), 1);
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, rows(80), weights), 1.1);
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, rows(0), weights), .9);
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, rows(-5), weights), .9, 'Recorded kneel losses are valid evidence');
  const moderate = simulationPasserRushingAdjustment(baseline, weights, rows(24), weights);
  assert.ok(Math.abs(moderate - (1 + .5 * (Math.sqrt(1.2) - 1))) < 1e-12);
  const sparse = rows(100, 5, 7);
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, sparse, weights.slice(1)), null);
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, rows(80, 4), weights), null);
  const missing = rows(80);
  delete missing[0].players['31'].rushingYards;
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, missing, weights), null);
  const unqualified = rows(80);
  unqualified[0].players['31'].passingAttempts = 9;
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, unqualified, weights), null);
  assert.equal(simulationPasserRushingAdjustment([], [], baseline, weights), null);
  assert.equal(simulationPasserRushingAdjustment(rows(0), weights, baseline, weights), null);
  assert.throws(() => simulationPasserRushingAdjustment(baseline, [], baseline, weights), /weights/);
  assert.throws(() => simulationPasserRushingAdjustment(baseline, weights, baseline, weights.map(() => NaN)), /weights/);
  const invalid = rows(80);
  invalid[0].players['31'].rushingAttempts = -1;
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, invalid, weights), null);
  const inconsistent = rows(80, 5, 9);
  inconsistent[0].players['31'].rushingAttempts = 0;
  assert.equal(simulationPasserRushingAdjustment(baseline, weights, inconsistent, [100, ...weights]), 1.1);
});
test('Role-specific QB rushing replaces aggregate adjustment without boosting RBs or changing carries', () => {
  const f = fixture();
  for (const box of [...f.history.home, ...f.history.away]) {
    const opponent = box.teams[1];
    opponent.players = { passer: { passingAttempts: 30, rushingAttempts: 5, rushingYards: 20 } };
  }
  const simulate = () => simulateNFLGame(game, f.history, f.players, f.observations, 500)[0];
  const original = simulate();
  for (const box of f.history.away) box.teams[1].players.passer.rushingYards = 80;
  const changed = simulate();
  const find = (scenario, id) => scenario.home.players.find(player => player.id === id);
  assert.ok(changed.home.matchup.qbRushingYardsMultiplier > original.home.matchup.qbRushingYardsMultiplier);
  assert.ok(find(changed, '11').stats.rushingYards.mean > find(original, '11').stats.rushingYards.mean);
  assert.deepEqual(find(changed, '11').stats.rushingAttempts, find(original, '11').stats.rushingAttempts);
  assert.deepEqual(find(changed, '13').stats.rushingYards, find(original, '13').stats.rushingYards);
  for (const row of f.observations.get('11')) row.basis = 'team-position-average-v1';
  const estimated = simulate();
  assert.equal(estimated.home.matchup.qbRushingYardsMultiplier, estimated.home.matchup.rushingYardsMultiplier);
  for (const row of f.observations.get('11')) delete row.basis;
  f.players.find(player => player.id === '11').uncertain = true;
  const uncertain = simulate();
  assert.equal(uncertain.home.matchup.qbRushingYardsMultiplier, uncertain.home.matchup.rushingYardsMultiplier);
});
test('V6 and V7 cached forecast capabilities remain readable; QB multiplier metadata is validated', () => {
  const f = fixture(), modeled = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  for (const version of ['nfl-joint-bootstrap-v6', 'nfl-joint-bootstrap-v7', nflSimulationVersion]) {
    const forecast = structuredClone(modeled);
    forecast.version = version;
    forecast.evidenceMode = 'limited';
    forecast.scenarios[0].home.players[0].games = 100;
    forecast.scenarios[0].home.players[0].limited = true;
    forecast.scenarios[0].home.players[0].estimate = { method: 'team-position-average-v1', games: 8 };
    assert.equal(readNFLGameSimulation(forecast, game.id, game.date, { home: '1', away: '2' }), forecast);
  }
  modeled.scenarios[0].home.matchup.qbRushingYardsMultiplier = NaN;
  assert.throws(() => readNFLGameSimulation(modeled, game.id, game.date, { home: '1', away: '2' }), /invalid/);
});
const game = { id: '90000', date: '2026-11-15T18:00:00Z', season: 2026, seasonType: 2,
  home: { id: '1', name: 'Home Team', abbr: 'HOM' }, away: { id: '2', name: 'Away Team', abbr: 'AWY' } };
const date = i => new Date(now - (i + 1) * 7 * 86400000).toISOString();
const possession = (points, seconds = 180, defensePoints = 0) => ({
  eventId: '100', driveId: '1', teamId: '1', seconds, offensePoints: points, defensePoints,
});
const otEvidence = (home, away) => ({ home: [home], away: [away] });
let overtimeProjectionTemplate;
function overtimeProjectionFixture() {
  if (!overtimeProjectionTemplate) {
    const f = fixture();
    const scenario = simulateNFLGame(game, f.history, f.players, f.observations, 500)[0];
    scenario.home.score = { mean: 24.2, p10: 14, median: 24, p90: 35 };
    scenario.away.score = { mean: 24.3, p10: 14, median: 24, p90: 35 };
    const boxes = Array.from({ length: 8 }, (_, i) => ({ id: String(100 + i), date: date(i), regulationOnly: true,
      overtimeDrives: ['1', '2'].flatMap(teamId => Array.from({ length: 3 }, (_, drive) => ({
        eventId: String(100 + i), driveId: `${teamId}-${drive}`, teamId, seconds: 180,
        offensePoints: teamId === '1' ? 7 : 3, defensePoints: 0,
      }))) }));
    scenario.overtime = { method: 'empirical-possession-bootstrap-v1', rules: 'NFL Rule 16',
      rulesSource: 'https://operations.nfl.com/rules-officiating/2026-nfl-rulebook', probability: .1,
      evidenceEvents: { home: boxes.map(box => box.id), away: boxes.map(box => box.id) },
      samples: { home: 24, away: 24 }, attribution: 'score-only', seasonType: 2 };
    overtimeProjectionTemplate = { scenario, boxes };
  }
  return structuredClone(overtimeProjectionTemplate);
}
test('Tied rounded scores use actual empirical possession continuations, never a fixed three-point display adjustment', () => {
  const { scenario, boxes } = overtimeProjectionFixture();
  const original = structuredClone(scenario);
  const evidence = archivedProjectionOvertimeEvidence(boxes, scenario, new Date(now).toISOString());
  const modeled = modelProjectedOvertime(scenario, evidence, 'fixture');
  const final = projectedSimulationScore(modeled);
  assert.equal(final.overtime, true);
  assert.match(simulationMarkup(response([modeled])), /Projected F\/OT/);
  assert.ok([30, 31].includes(final.home), 'Observed opening/reply TD rules determine six/seven points');
  assert.equal(final.away, 27, 'Observed opponent field-goal possession is also simulated');
  assert.notEqual(final.home, final.away);
  assert.deepEqual(modelProjectedOvertime(scenario, evidence, 'fixture'), modeled);
  assert.deepEqual(scenario, original);
  assert.equal(modeled.home, scenario.home); assert.equal(modeled.away, scenario.away);
  assert.equal(modeled.tieProbability, scenario.tieProbability);
  const pick = { sport: 'NFL', market: 'h2h', start: game.date, home: game.home.name, away: game.away.name, subject: game.home.name };
  assert.equal(simulationAllowsMoneyline(pick, response([modeled])), true);
  assert.equal(simulationAllowsMoneyline({ ...pick, subject: game.away.name }, response([modeled])), false);
  const before = roundedSimulationBox(scenario.home), after = roundedSimulationBox(scenario.home, final.home);
  assert.deepEqual(after.players, before.players);
  assert.deepEqual(after.totals, before.totals);
  assert.equal(after.scoring.otherPoints - before.scoring.otherPoints, final.home - before.score);
  assert.equal(projectedSimulationScore(scenario), null, 'No unresolved tied final is displayed');
  const incomplete = { home: [], away: [] };
  assert.throws(() => modelProjectedOvertime(scenario, incomplete, 'fixture'), /24 verified/);
  const noDecisive = { home: evidence.home.map(row => ({ ...row, seconds: 900 })), away: evidence.away.map(row => ({ ...row, seconds: 900 })) };
  assert.throws(() => modelProjectedOvertime(scenario, noDecisive, 'fixture'), /no decisive final/);
});
test('Archived overtime continuations require the exact original pregame events, sample counts and team identities', () => {
  const { scenario, boxes } = overtimeProjectionFixture();
  const forecastAt = new Date(now).toISOString();
  assert.equal(archivedProjectionOvertimeEvidence(boxes, scenario, forecastAt).home.length, 24);
  for (const invalid of [
    boxes.slice(1), [...boxes, boxes[0]],
    boxes.map((box, i) => i ? box : { ...box, date: forecastAt }),
    boxes.map((box, i) => i ? box : { ...box, regulationOnly: false }),
    boxes.map((box, i) => i ? box : { ...box, overtimeDrives: box.overtimeDrives.slice(1) }),
    boxes.map((box, i) => i ? box : { ...box, overtimeDrives: box.overtimeDrives.map(row => ({ ...row, eventId: '999' })) }),
  ]) assert.throws(() => archivedProjectionOvertimeEvidence(invalid, scenario, forecastAt), /evidence|possession|sample/);
});
test('Only genuinely pregame OT finals change published-score accuracy; later archive extensions never regrade history', () => {
  const { scenario, boxes } = overtimeProjectionFixture();
  const evidence = archivedProjectionOvertimeEvidence(boxes, scenario, new Date(now).toISOString());
  const actuals = { regulationOnly: true, realized: [{ scenarioId: scenario.id }], teams: [
    { id: '1', points: 31, players: {} }, { id: '2', points: 27, players: {} },
  ] };
  const forecast = response([scenario]), settledAt = new Date(Date.parse(game.date) + 60000).toISOString();
  const original = compareSimulationAccuracy(forecast, actuals, settledAt);
  const extension = modelProjectedOvertime(scenario, evidence, 'fixture', 'archive-extension');
  const historical = compareSimulationAccuracy({ ...forecast, scenarios: [extension] }, actuals, settledAt);
  assert.equal(historical.error, original.error);
  assert.equal(historical.home.projected, 24); assert.equal(historical.away.projected, 24);
  const pregame = modelProjectedOvertime(scenario, evidence, 'fixture', 'pregame');
  const published = compareSimulationAccuracy({ ...forecast, scenarios: [pregame] }, actuals, settledAt);
  assert.equal(published.home.projected, projectedSimulationScore(pregame).home);
  assert.equal(published.overtime, true);
  assert.ok(published.error < original.error);
  const parsed = response([pregame]);
  assert.equal(readNFLGameSimulation(parsed, game.id, game.date, { home: '1', away: '2' }), parsed);
  parsed.scenarios[0].projectedOvertime.home = parsed.scenarios[0].projectedOvertime.away;
  assert.throws(() => readNFLGameSimulation(parsed, game.id, game.date, { home: '1', away: '2' }), /invalid/);
});
test('After kickoff, original-evidence OT finals persist separately and never mutate archives, query preparation jobs or claim quota', async () => {
  const { scenario, boxes } = overtimeProjectionFixture(), forecast = response([scenario]);
  const original = JSON.stringify(forecast), cache = new Map(boxes.map(box => [`nfl:simulation:box:v3:${box.id}`, box]));
  let evidenceReads = 0;
  const admin = { from(table) {
    assert.ok(['gamewire_game_forecasts', 'gamewire_bot_cache'].includes(table));
    let key, keys = [];
    const query = {
      select() { return this; }, order() { return this; }, limit() { return this; },
      eq(field, value) { if (field === 'cache_key') key = value; return this; },
      in(field, values) { if (field === 'cache_key') { keys = values; evidenceReads++; } return this; },
      async maybeSingle() { return { data: table === 'gamewire_game_forecasts' ? { event_start: game.date, payload: forecast }
        : cache.has(key) ? { payload: cache.get(key) } : null, error: null }; },
      update() { throw new Error('Locked original forecast must not be changed'); },
      async upsert(row) { assert.equal(table, 'gamewire_bot_cache'); cache.set(row.cache_key, row.payload); return { error: null }; },
      then(resolve) { return Promise.resolve({ data: keys.filter(id => cache.has(id)).map(id => ({ payload: cache.get(id) })), error: null }).then(resolve); },
    };
    return query;
  }, rpc() { throw new Error('No quota claim or forecast regeneration after kickoff'); } };
  const load = () => loadNFLGameSimulation(admin, game.id, game.date, { home: '1', away: '2' },
    () => { throw new Error('No quota claim'); }, Date.parse(game.date) + 60000);
  const first = await load();
  assert.equal(first.scenarios[0].projectedOvertime.source, 'archive-extension');
  assert.equal(projectedSimulationScore(first.scenarios[0]).overtime, true);
  assert.equal(JSON.stringify(forecast), original);
  const reads = evidenceReads;
  const second = await load();
  assert.deepEqual(second.scenarios, first.scenarios);
  assert.equal(evidenceReads, reads, 'Saved continuation reopens without replaying evidence');
  assert.equal(second.forecastAt, forecast.forecastAt);
  for (const key of cache.keys()) if (key.startsWith('nfl:simulation:ot-final:')) cache.delete(key);
  cache.delete(`nfl:simulation:box:v3:${boxes[0].id}`);
  const errors = [], log = console.error;
  console.error = (...args) => errors.push(args);
  let unavailable;
  try { unavailable = await load(); } finally { console.error = log; }
  assert.equal(projectedSimulationScore(unavailable.scenarios[0]), null);
  assert.ok(unavailable.warnings.some(warning => warning.includes('Modeled OT final unavailable')));
  assert.equal(errors.length, 1);
  assert.equal(JSON.stringify(forecast), original);
});
test('Overtime opening TD permits second opportunity, unmatched reply loses, matched reply reaches sudden death', () => {
  assert.deepEqual(simulateOvertime(20, 20, 2, otEvidence(possession(7), possession(3)), () => 0),
    { home: 27, away: 23, played: true });
  assert.deepEqual(simulateOvertime(20, 20, 2, otEvidence(possession(7), possession(7)), () => 0),
    { home: 33, away: 27, played: true });
  assert.deepEqual(simulateOvertime(20, 20, 2, otEvidence(possession(0, 180, 2), possession(7)), () => 0),
    { home: 20, away: 22, played: true });
});
test('Regular season clock expiry preserves genuine ties and can deny a completed second opportunity', () => {
  assert.deepEqual(simulateOvertime(20, 20, 2, otEvidence(possession(7, 300), possession(7, 300)), () => 0),
    { home: 27, away: 27, played: true });
  assert.deepEqual(simulateOvertime(20, 20, 2, otEvidence(possession(0, 400), possession(7, 400)), () => 0),
    { home: 20, away: 20, played: true });
  assert.deepEqual(simulateOvertime(20, 20, 2, otEvidence(possession(3, 400), possession(7, 400)), () => 0),
    { home: 23, away: 20, played: true });
});
test('Postseason repeats 15-minute periods without ties; non-tied regulation draws consume no randomness', () => {
  assert.deepEqual(simulateOvertime(20, 20, 3, otEvidence(possession(7, 700), possession(7, 700)), () => 0),
    { home: 33, away: 27, played: true });
  assert.deepEqual(simulateOvertime(21, 20, 3, { home: [], away: [] }, () => { throw Error('Unexpected draw'); }),
    { home: 21, away: 20, played: false });
  assert.throws(() => simulateOvertime(20, 20, 3, otEvidence(possession(0), possession(0)), () => 0), /safety bound/);
});
test('Overtime evidence requires both teams, completed non-partial drives and distinct prior games', () => {
  assert.throws(() => validateOvertimeEvidence({ home: [], away: [] }), /24 verified/);
  const box = rawBox(fixture().history.home[0]);
  assert.equal(readOvertimeDrives(box, box.header.id).length, 8);
  box.drives.previous[0].result = 'END OF HALF';
  box.drives.previous[1].plays = [{ type: { text: 'Kickoff' }, homeScore: 0, awayScore: 0 }];
  box.drives.previous[2].start.period.number = 5;
  assert.equal(readOvertimeDrives(box, box.header.id).length, 5);
  const parsed = simulationBox(box, box.header.id, now);
  assert.equal(parsed.regulationOnly, true);
  box.header.competitions[0].competitors[0].linescores.push({ displayValue: '0' });
  assert.equal(simulationBox(box, box.header.id, now).regulationOnly, false, 'Even scoreless historical OT is excluded');
});
test('Overtime full-model scores retain exact regulation player accounting and archive metadata', () => {
  const f = fixture(), evidence = {
    home: f.history.home.flatMap(box => box.overtimeDrives).filter(row => row.teamId === game.home.id),
    away: f.history.away.flatMap(box => box.overtimeDrives).filter(row => row.teamId === game.away.id),
  };
  const scenarios = simulateNFLGame(game, f.history, f.players, f.observations, 500, undefined, evidence);
  for (const scenario of scenarios) {
    assert.equal(scenario.overtime.attribution, 'score-only');
    for (const team of [scenario.home, scenario.away]) {
      const box = roundedSimulationBox(team);
      assert.ok(box.scoring.otherPoints >= 0);
      assert.equal(box.totals.passingYards, box.listed.receivingYards);
    }
  }
  const data = response(scenarios);
  assert.deepEqual(readNFLGameSimulation(data, game.id, game.date, { home: '1', away: '2' }).scenarios, scenarios);
  const invalid = structuredClone(data); invalid.scenarios[0].overtime.samples.home = 0;
  assert.throws(() => readNFLGameSimulation(invalid, game.id, game.date, { home: '1', away: '2' }), /invalid/);
  const unverified = structuredClone(f.history); delete unverified.home[0].regulationOnly;
  assert.throws(() => simulateNFLGame(game, unverified, f.players, f.observations, 500, undefined, evidence), /regulation-only/);
  const finals = { home: scoreReferences(f.history.home), away: scoreReferences(f.history.away) };
  assert.throws(() => simulateNFLTeamScore(game, finals, 500, evidence), /verified prior final scores/);
  for (const refs of [finals.home, finals.away]) refs.forEach(ref => { ref.regulationOnly = true; });
  const scoreOnly = simulateNFLTeamScore(game, finals, 500, evidence);
  assert.equal(scoreOnly.overtime.attribution, 'score-only'); assert.equal(scoreOnly.home.totals, null);
});
test('SQL archives current overtime metadata and retains older v4 model rows without mutation', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    const sql = readFileSync(new URL('../supabase/nfl-game-simulations.sql', import.meta.url), 'utf8');
    await db.exec(sql.slice(0, sql.indexOf('create or replace function public.gamewire_lock_game_simulation')) + '\ncommit;');
    const token = '00000000-0000-4000-8000-000000000001';
    await db.query('select public.gamewire_claim_simulation($1,$2::uuid)', [game.id, token]);
    const f = fixture(), evidence = {
      home: f.history.home.flatMap(box => box.overtimeDrives).filter(row => row.teamId === game.home.id),
      away: f.history.away.flatMap(box => box.overtimeDrives).filter(row => row.teamId === game.away.id),
    };
    const kickoff = new Date(Date.now() + 86400000).toISOString();
    const payload = response(simulateNFLGame(game, f.history, f.players, f.observations, 500, undefined, evidence), { kickoff });
    const forecast = { event_id: game.id, event_start: kickoff, season: 2026, season_type: 2, model_version: nflSimulationVersion, payload };
    const result = await db.query('select public.gamewire_save_game_simulation($1::uuid,$2::jsonb) as payload', [token, JSON.stringify(forecast)]);
    assert.equal(result.rows[0].payload.scenarios[0].overtime.method, 'empirical-possession-bootstrap-v1');
    const invalid = structuredClone(forecast); delete invalid.payload.scenarios[0].overtime;
    await assert.rejects(db.query('select public.gamewire_save_game_simulation($1::uuid,$2::jsonb)', [token, JSON.stringify(invalid)]), /Invalid verified/);
    const legacy = structuredClone(forecast); legacy.model_version = 'nfl-joint-bootstrap-v4'; legacy.payload.version = legacy.model_version;
    legacy.payload.scenarios.forEach(scenario => { delete scenario.overtime; delete scenario.projectedOvertime; });
    await db.query('select public.gamewire_save_game_simulation($1::uuid,$2::jsonb)', [token, JSON.stringify(legacy)]);
    const rows = await db.query('select model_version,payload from public.gamewire_game_forecasts order by model_version');
    assert.equal(rows.rows.length, 2);
    assert.equal(rows.rows[0].model_version, 'nfl-joint-bootstrap-v4');
    assert.equal(rows.rows[0].payload.scenarios[0].overtime, undefined);
    readNFLGameSimulation(rows.rows[0].payload, game.id, kickoff, { home: '1', away: '2' });
    await db.exec(sql.slice(sql.indexOf('alter table public.gamewire_simulation_jobs', sql.indexOf('create extension if not exists pg_cron')),
      sql.indexOf('create or replace function public.gamewire_fail_simulation')));
    for (const version of [previousNFLSimulationVersion, nflSimulationVersion]) {
      await db.query('select public.gamewire_request_simulation($1,$2::timestamptz,$3)', ['90008', kickoff, version]);
      await db.query('select public.gamewire_queue_simulations($1::jsonb)', [JSON.stringify([
        { event_id: '90009', event_start: kickoff, model_version: version },
      ])]);
    }
    const queued = await db.query("select model_version from public.gamewire_simulation_jobs where event_id in ('90008','90009')");
    assert.ok(queued.rows.every(row => row.model_version === nflSimulationVersion));
    await assert.rejects(db.query('select public.gamewire_request_simulation($1,$2::timestamptz,$3)',
      ['90008', kickoff, 'nfl-joint-bootstrap-v6']), /upcoming NFL/);
  } finally { await db.close(); }
});
test('SQL permits the initial top TD result save and freezes that result afterward', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    const sql = readFileSync(new URL('../supabase/nfl-game-simulations.sql', import.meta.url), 'utf8');
    const triggerStart = sql.indexOf('create or replace function public.gamewire_lock_game_simulation');
    const extensionsStart = sql.indexOf('create extension if not exists pg_cron', triggerStart);
    await db.exec(sql.slice(0, triggerStart) + sql.slice(triggerStart, extensionsStart) + '\ncommit;');
    await db.query(`insert into public.gamewire_game_forecasts
      (event_id,model_version,event_start,season,season_type,forecast_at,payload,actuals,settled_at)
      values ('90001','test-model','2020-01-01T18:00:00Z',2020,2,'2019-12-31T18:00:00Z','{}','{}','2020-01-01T22:00:00Z')`);
    await db.query(`update public.gamewire_game_forecasts set actuals =
      '{"topTouchdownLeader":{"lockedAt":"2020-01-01T22:00:00Z","result":0}}' where event_id='90001'`);
    await db.query(`update public.gamewire_game_forecasts set actuals =
      actuals || '{"regulationOnly":true}' where event_id='90001'`);
    await assert.rejects(db.query(`update public.gamewire_game_forecasts set actuals =
      jsonb_set(actuals,'{topTouchdownLeader,result}','100') where event_id='90001'`),
    /Final top projected touchdown results are immutable/);
  } finally { await db.close(); }
});
const partial = (passingAttempts, completions, passingYards, rushingAttempts, rushingYards, receptions, receivingYards) =>
  Object.fromEntries(Object.entries({ passingAttempts, completions, passingYards, passingTouchdowns: passingAttempts === undefined ? undefined : 2,
    rushingAttempts, rushingYards, rushingTouchdowns: rushingAttempts === undefined ? undefined : 1,
    receptions, receivingYards, receivingTouchdowns: receptions === undefined ? undefined : 1 }).filter(([, n]) => n !== undefined));

test('QB confirmation requires an explicit starter on the matching pregame roster; locked projected choices do not drift', async () => {
  const api = backendFixture(), matchingGame = { ...game, date: api.kickoff }, raw = await api.get();
  const athlete = { id: '11', displayName: 'Declared QB', position: { abbreviation: 'QB' } };
  raw.rosters = [{ team: { id: game.home.id }, entries: [{ athlete, active: true }] }];
  assert.equal(qbMatchup.confirmedSimulationQBs(raw, matchingGame).size, 0);
  raw.rosters[0].entries[0].starter = true;
  const confirmed = qbMatchup.confirmedSimulationQBs(raw, matchingGame);
  assert.equal(confirmed.get(game.home.id).source, 'game-roster');
  raw.rosters[0].entries[0].active = false;
  assert.equal(qbMatchup.confirmedSimulationQBs(raw, matchingGame).size, 0);
  raw.rosters[0].entries[0].active = true;
  raw.rosters[0].entries[0].inactive = true;
  assert.equal(qbMatchup.confirmedSimulationQBs(raw, matchingGame).size, 0);
  delete raw.rosters[0].entries[0].inactive;
  raw.rosters[0].entries.push({ athlete: { ...athlete, id: '12' }, starter: true });
  assert.throws(() => qbMatchup.confirmedSimulationQBs(raw, matchingGame), /conflicting/);
  raw.header.id = '999';
  assert.throws(() => qbMatchup.confirmedSimulationQBs(raw, matchingGame), /verified pregame roster/);
  const selected = simulationWithQBSelection(api.initial, api.initial.scenarios[0].id);
  selected.qbMatchup.lockedAt = new Date().toISOString();
  const choices = qbMatchup.simulationQBChoices(matchingGame, [...api.job.players].reverse(), new Map(), selected);
  assert.deepEqual(choices.home, selected.qbMatchup.home);
  assert.deepEqual(choices.away, selected.qbMatchup.away);
  assert.equal(qbMatchup.confirmedSimulationMatchupChanged(selected, choices), false);
  assert.equal(qbMatchup.simulationQBChoices(matchingGame, [], new Map()).home.source, 'unavailable');
});

test('SQL freezes at the 30-minute threshold, preserves scores, upgrades confirmation and retains immutable pregame revisions', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    const sql = readFileSync(new URL('../supabase/nfl-game-simulations.sql', import.meta.url), 'utf8');
    await db.exec(sql.slice(0, sql.indexOf('create extension if not exists pg_cron')) + '\ncommit;');
    const token = '00000000-0000-4000-8000-000000000001', f = fixture();
    await db.query('select public.gamewire_claim_simulation($1,$2::uuid)', [game.id, token]);
    const scenarios = simulateNFLGame(game, f.history, f.players, f.observations, 500);
    let kickoff = new Date(Date.now() + 31 * 60000).toISOString();
    const payload = simulationWithQBSelection(response(scenarios, { kickoff, version: 'nfl-joint-bootstrap-v4' }), scenarios[0].id);
    payload.qbMatchup.checkedAt = new Date().toISOString();
    payload.qbMatchup.lockedAt = new Date().toISOString(); payload.qbMatchup.revision = 4;
    const forecast = { event_id: game.id, event_start: kickoff, season: 2026, season_type: 2, model_version: payload.version, payload };
    const save = async proposed => (await db.query('select public.gamewire_save_game_simulation($1::uuid,$2::jsonb) as payload',
      [token, JSON.stringify(proposed)])).rows[0].payload;
    const freeze = async () => (await db.query('select public.gamewire_lock_due_simulations() as count')).rows[0].count;
    const initial = await save(forecast);
    assert.equal(initial.qbMatchup.lockedAt, null);
    assert.equal(initial.qbMatchup.revision, 0, 'Only the server decides when a forecast is locked');
    assert.equal(await freeze(), 0);
    kickoff = new Date(Date.now() + 30 * 60000).toISOString();
    initial.kickoff = kickoff; initial.qbMatchup.lockAt = new Date(Date.parse(kickoff) - 30 * 60000).toISOString();
    await db.query('update public.gamewire_game_forecasts set event_start=$1::timestamptz,payload=$2::jsonb where event_id=$3',
      [kickoff, JSON.stringify(initial), game.id]);
    assert.equal(await freeze(), 1); assert.equal(await freeze(), 0);
    const locked = (await db.query('select payload from public.gamewire_game_forecasts')).rows[0].payload;
    assert.ok(locked.qbMatchup.lockedAt); assert.equal(locked.qbMatchup.revision, 0);
    const newModel = { ...forecast, event_start: kickoff, model_version: nflSimulationVersion,
      payload: { ...locked, version: nflSimulationVersion } };
    assert.equal(await save(newModel), null, 'A model rollout cannot replace a different model after the matchup freeze');
    const drift = { ...forecast, event_start: kickoff, payload: structuredClone(locked) };
    drift.payload.scenarios[0].home.score.mean += 7;
    const stable = await save(drift);
    assert.deepEqual(stable.scenarios, locked.scenarios);
    assert.equal(stable.forecastAt, locked.forecastAt);
    drift.payload.qbMatchup.home.confirmed = true; drift.payload.qbMatchup.home.source = 'game-roster';
    const upgraded = await save(drift);
    assert.equal(upgraded.qbMatchup.home.confirmed, true);
    assert.deepEqual(upgraded.scenarios, locked.scenarios);
    const alternate = scenarios.find(row => row.id !== locked.qbMatchup.scenarioId);
    const revision = { ...forecast, event_start: kickoff, payload: simulationWithQBSelection(upgraded, alternate.id) };
    revision.payload.qbMatchup.checkedAt = new Date().toISOString();
    assert.equal((await save(revision)).qbMatchup.scenarioId, locked.qbMatchup.scenarioId, 'An unconfirmed switch cannot replace the lock');
    for (const side of ['home', 'away']) {
      if (revision.payload.qbMatchup[side].id !== locked.qbMatchup[side].id) {
        revision.payload.qbMatchup[side].confirmed = true; revision.payload.qbMatchup[side].source = 'game-roster';
      }
    }
    const revised = await save(revision);
    assert.equal(revised.qbMatchup.revision, 1);
    assert.equal(revised.qbMatchup.scenarioId, alternate.id);
    assert.equal(revised.qbMatchup.lockedAt, locked.qbMatchup.lockedAt);
    const archives = (await db.query('select payload from public.gamewire_simulation_revisions order by revision')).rows;
    assert.equal(archives.length, 2); assert.deepEqual(archives[0].payload, locked);
    await db.exec('set role service_role;');
    await assert.rejects(db.exec('update public.gamewire_simulation_revisions set reason=\'changed\''), /permission denied/);
    await db.exec('reset role;');
    await db.query('update public.gamewire_game_forecasts set event_start=clock_timestamp()-interval \'1 second\',forecast_at=clock_timestamp()-interval \'2 seconds\' where event_id=$1', [game.id]);
    assert.equal(await save(revision), null, 'No revision is generated after kickoff');
    await assert.rejects(db.exec('update public.gamewire_game_forecasts set payload=payload||\'{"changed":true}\'::jsonb'), /immutable after kickoff/);
  } finally { await db.close(); }
});

test('v5 score learning uses final scores, while yardage needs verified non-overtime outcomes', async () => {
  const clock = Date.parse('2026-11-07T12:00:00Z');
  const rows = Array.from({ length: 50 }, (_, i) => {
    const start = new Date(clock - (60 - i) * 86400000).toISOString();
    const teams = [{ id: '1', score: 20, passingYards: 200, rushingYards: 100 }, { id: '2', score: 20, passingYards: 200, rushingYards: 100 }];
    const scenarios = [0, 1].map(id => ({ id: String(id), home: { id: '1', totals: {}, score: { mean: 22 } }, away: { id: '2', totals: {}, score: { mean: 22 } } }));
    return { event_id: String(i), event_start: start, settled_at: new Date(Date.parse(start) + 4 * 3600000).toISOString(),
      payload: { forecastAt: new Date(Date.parse(start) - 3600000).toISOString(), scenarios,
        learning: { version: 'simulation-walk-forward-v1', baselines: scenarios.map(scenario => ({ scenarioId: scenario.id, teams })) } },
      actuals: { realized: scenarios.map(scenario => ({ scenarioId: scenario.id })),
        teams: teams.map(team => ({ id: team.id, points: 22, passingYards: 220, rushingYards: 110 })) } };
  });
  const admin = { from(table) {
    assert.equal(table, 'gamewire_game_forecasts');
    const query = { select: () => query, eq: () => query, not: () => query, lt: () => query, gt: () => query,
      order: () => query, range: async () => ({ data: rows, error: null }) };
    return query;
  } };
  const learned = await loadSimulationLearning(admin, clock);
  assert.equal(learned.adjustments.score.active, true);
  assert.equal(learned.adjustments.score.adjustment, 1.1);
  for (const adjustment of [learned.adjustments.passingYards, learned.adjustments.rushingYards]) {
    assert.equal(adjustment.active, false); assert.equal(adjustment.adjustment, 1);
    assert.equal(adjustment.trainingGames + adjustment.validationGames, 0);
  }
  rows.forEach(row => row.actuals.regulationOnly = true);
  assert.equal((await loadSimulationLearning(admin, clock)).adjustments.passingYards.active, true);
  rows.slice(37).forEach(row => row.actuals.teams.forEach(team => { team.points = 18; team.passingYards = 180; team.rushingYards = 90; }));
  assert.ok(Object.values((await loadSimulationLearning(admin, clock)).adjustments).every(adjustment => !adjustment.active));
  rows.forEach(row => row.actuals.realized = []);
  assert.ok(Object.values((await loadSimulationLearning(admin, clock)).adjustments).every(adjustment => !adjustment.active));
});

test('Player learning counts games, preserves original baselines, excludes OT/DNP and rejects failed validation', async () => {
  const clock = Date.parse('2026-11-07T12:00:00Z');
  const rows = Array.from({ length: 40 }, (_, i) => {
    const start = clock - (50 - i) * 86400000;
    const teams = ['1', '2'].map(id => ({ id, score: 20, passingYards: 200, rushingYards: 100,
      players: [1, 2, 3].map(n => ({ id: `${id}${n}`, position: n === 3 ? 'TE' : 'WR',
        stats: { receptions: 5, receivingYards: 100, receivingTouchdowns: 1 } })) }));
    return { event_id: String(i), event_start: new Date(start).toISOString(), settled_at: new Date(start + 4 * 3600000).toISOString(),
      payload: { forecastAt: new Date(start - 3600000).toISOString(),
        scenarios: [{ id: 'real', home: { id: '1', totals: {}, score: { mean: 999 }, players: teams[0].players },
          away: { id: '2', totals: {}, score: { mean: 999 }, players: teams[1].players } }],
        learning: { version: 'simulation-walk-forward-v2', baselines: [{ scenarioId: 'real', teams }] } },
      actuals: { regulationOnly: true, realized: [{ scenarioId: 'real' }], teams: teams.map(team => ({
        id: team.id, points: 22, passingYards: 220, rushingYards: 110,
        players: Object.fromEntries(team.players.map(player => [player.id, { receptions: 6, receivingYards: 110, receivingTouchdowns: 2 }])),
      })) } };
  });
  let failure = false;
  const admin = { from() {
    const query = { select: () => query, eq: (_key, value) => { assert.equal(value, nflSimulationVersion); return query; },
      not: () => query, lt: () => query, gt: () => query, order: () => query,
      range: async () => ({ data: rows, error: failure ? { message: 'Unavailable' } : null }) };
    return query;
  } };
  let learned = await loadSimulationLearning(admin, clock);
  const yards = learned.playerAdjustments['WR:receivingYards'];
  assert.equal(yards.active, true); assert.equal(yards.adjustment, 1.1);
  assert.equal(yards.trainingGames, 30); assert.equal(yards.validationGames, 10);
  assert.equal(learned.playerAdjustments['TE:receptions'].active, true);
  assert.equal(learned.playerAdjustments['WR:receivingTouchdowns'].active, true);
  assert.equal(learned.adjustments.score.adjustment, 1.1, 'Learn from original score 20, not the adjusted 999');
  rows[0].actuals.regulationOnly = false;
  learned = await loadSimulationLearning(admin, clock);
  assert.equal(learned.playerAdjustments['WR:receivingYards'].active, false);
  assert.equal(learned.adjustments.score.active, true, 'Full-game score learning can include overtime');
  rows[0].actuals.regulationOnly = true;
  delete rows[0].actuals.teams[0].players['11'].receivingYards;
  delete rows[0].actuals.teams[0].players['12'].receivingYards;
  delete rows[0].actuals.teams[1].players['21'].receivingYards;
  delete rows[0].actuals.teams[1].players['22'].receivingYards;
  assert.equal((await loadSimulationLearning(admin, clock)).playerAdjustments['WR:receivingYards'].active, false, 'Missing stats are not manufactured zeroes');
  rows.slice(30).forEach(row => row.actuals.teams.forEach(team => Object.values(team.players).forEach(player => { player.receptions = 4; })));
  assert.equal((await loadSimulationLearning(admin, clock)).playerAdjustments['WR:receptions'].active, false);
  rows.forEach(row => row.payload.forecastAt = row.event_start);
  learned = await loadSimulationLearning(admin, clock);
  assert.ok(Object.values(learned.playerAdjustments).every(adjustment => !adjustment.active && adjustment.trainingGames === 0));
  failure = true;
  await assert.rejects(loadSimulationLearning(admin, clock), /Could not verify/);
});

test('Historical neutral v5 player expectations can train, but adjusted legacy outputs cannot', async () => {
  const clock = Date.parse('2026-11-07T12:00:00Z');
  const rows = Array.from({ length: 40 }, (_, i) => {
    const start = clock - (50 - i) * 86400000;
    const teams = ['1', '2'].map(id => ({ id, totals: {}, score: { mean: 20 },
      players: [{ id: `${id}4`, position: 'WR', stats: { receivingYards: { mean: 100 } } }] }));
    return { event_id: String(i), event_start: new Date(start).toISOString(), settled_at: new Date(start + 4 * 3600000).toISOString(),
      payload: { forecastAt: new Date(start - 3600000).toISOString(), scenarios: [{ id: 'real', home: teams[0], away: teams[1] }],
        learning: { version: 'simulation-walk-forward-v1',
          adjustments: Object.fromEntries(['score', 'passingYards', 'rushingYards'].map(key => [key, { active: false, adjustment: 1 }])),
          baselines: [{ scenarioId: 'real', teams: teams.map(team => ({ id: team.id, score: 20, passingYards: 200, rushingYards: 100 })) }] } },
      actuals: { regulationOnly: true, realized: [{ scenarioId: 'real' }],
        teams: teams.map(team => ({ id: team.id, points: 22, players: { [`${team.id}4`]: { receivingYards: 110 } } })) } };
  });

  const admin = { from() { const q = { select: () => q, eq: () => q, not: () => q, lt: () => q, gt: () => q, order: () => q,
    range: async () => ({ data: rows, error: null }) }; return q; } };
  assert.equal((await loadSimulationLearning(admin, clock)).playerAdjustments['WR:receivingYards'].active, true);
  rows[0].payload.learning.adjustments.passingYards = { active: true, adjustment: 1.1 };
  assert.equal((await loadSimulationLearning(admin, clock)).playerAdjustments['WR:receivingYards'].active, false);
});

test('Verified players learn beside estimates; neutral archived baselines recover safely without success-only sampling', async () => {
    const clock = Date.parse('2026-11-15T12:00:00Z');
    const rows = Array.from({ length: 40 }, (_, i) => {
      const start = clock - (50 - i) * 86400000;
      const sides = ['1', '2'].map(id => ({
        id, score: { mean: 20 }, totals: { passingYards: { mean: 200 }, rushingYards: { mean: 100 } },
        players: [
          { id: `${id}1`, position: 'WR', stats: { receivingYards: { mean: 100 }, receivingTouchdowns: { mean: 1 } } },
          { id: `${id}2`, position: 'RB', estimate: { method: 'team-position-average-v1', games: 8 },
            stats: { rushingYards: { mean: 50 } } },
        ],
      }));
      const scenario = { id: 'real', home: sides[0], away: sides[1] };
      return { event_id: String(i), event_start: new Date(start).toISOString(), settled_at: new Date(start + 4 * 3600000).toISOString(),
        payload: { forecastAt: new Date(start - 3600000).toISOString(), scenarios: [scenario],
          learning: { version: 'simulation-walk-forward-v2', adjustments: neutralSimulationLearning(clock),
            playerAdjustments: {}, baselines: simulationLearningBaselines([scenario]) } },
        actuals: { regulationOnly: true, realized: [{ scenarioId: 'real' }], teams: sides.map(side => ({
          id: side.id, points: 22, players: { [`${side.id}1`]: { receivingYards: 110, receivingTouchdowns: 2 },
            [`${side.id}2`]: { rushingYards: 100 } },
        })) } };
    });
    const admin = { from() { const q = { select: () => q, eq: () => q, not: () => q, lt: () => q, gt: () => q,
      order: () => q, range: async () => ({ data: rows, error: null }) }; return q; } };
    let learned = await loadSimulationLearning(admin, clock);
    assert.equal(learned.playerAdjustments['WR:receivingYards'].adjustment, 1.1);
    assert.equal(learned.playerAdjustments['WR:receivingTouchdowns'].active, true);
    assert.equal(learned.playerAdjustments['RB:rushingYards'], undefined, 'Estimated players do not train');
    assert.equal(learned.adjustments.score.trainingGames, 0, 'Mixed estimated scenarios still do not train team corrections');
    rows.forEach(row => row.payload.learning.baselines = []);
    learned = await loadSimulationLearning(admin, clock);
    assert.equal(learned.playerAdjustments['WR:receivingYards'].active, true, 'Explicitly neutral old archives need not lose verified players');
    rows.forEach(row => row.payload.learning.playerAdjustments = { 'WR:receivingYards': { ...neutralSimulationLearning(clock).score, active: true, adjustment: 1.1 } });
    assert.deepEqual((await loadSimulationLearning(admin, clock)).playerAdjustments, {}, 'Adjusted outputs cannot replace missing originals');
    rows.forEach(row => row.payload.learning.playerAdjustments = {});
    rows.slice(30).forEach(row => row.actuals.teams.forEach(side => { side.players[`${side.id}1`].receivingYards = 90; }));
    assert.equal((await loadSimulationLearning(admin, clock)).playerAdjustments['WR:receivingYards'].active, false, 'Later misses veto an optimistic correction');
    rows.forEach(row => row.payload.qbMatchup = { scenarioId: 'unrealized' });
    assert.deepEqual((await loadSimulationLearning(admin, clock)).playerAdjustments, {}, 'Unpublished alternative QB scenarios never train player corrections');
});

test('Position-specific player corrections change the joint draws without breaking caps or team accounting', () => {
  const f = fixture();
  const base = simulateNFLGame(game, f.history, f.players, f.observations, 500);
  const adjustment = { active: true, adjustment: 1.1 };
  const corrections = { 'QB:passingAttempts': adjustment, 'QB:completions': adjustment, 'QB:passingYards': adjustment,
    'QB:passingTouchdowns': adjustment, 'WR:receivingYards': adjustment, 'WR:receptions': adjustment,
    'WR:receivingTouchdowns': adjustment, 'RB:rushingAttempts': adjustment, 'RB:rushingYards': adjustment, 'RB:rushingTouchdowns': adjustment };
  const corrected = simulateNFLGame(game, f.history, f.players, f.observations, 500, undefined, undefined, corrections);
  assert.notDeepEqual(corrected, base);
  for (const scenario of corrected) for (const team of [scenario.home, scenario.away]) {
    if (!team) continue;
    const qb = team.players.find(player => player.position === 'QB' && player.stats.passingYards);
    assert.ok(qb.stats.completions.mean <= qb.stats.passingAttempts.mean);
    assert.ok(qb.stats.passingTouchdowns.mean <= qb.stats.completions.mean);
    assert.ok(Math.abs(qb.stats.passingYards.mean - team.totals.passingYards.mean) < 1e-8);
    const sum = key => team.players.reduce((total, player) => total + (player.stats[key]?.mean ?? 0), 0);
    // Archived means round each component to tenths; exported integer boxes must reconcile exactly.
    assert.ok(Math.abs(team.totals.passingYards.mean - sum('receivingYards') - team.totals.otherReceivingYards.mean) < .26);
    assert.ok(Math.abs(team.totals.receptions.mean - sum('receptions') - team.totals.otherReceptions.mean) < .26);
    assert.ok(Math.abs(team.totals.rushingYards.mean - sum('rushingYards') - team.totals.otherRushingYards.mean) < .26);
    assert.ok(Math.abs(team.totals.passingTouchdowns.mean - sum('receivingTouchdowns') - team.totals.otherReceivingTouchdowns.mean) < .26);
    assert.ok(team.score.mean >= 6 * (team.totals.passingTouchdowns.mean + team.totals.rushingTouchdowns.mean) - .65);
    const box = roundedSimulationBox(team);
    assert.equal(box.totals.passingYards, box.listed.receivingYards);
    assert.equal(box.totals.passingTouchdowns, box.listed.receivingTouchdowns + box.remainder.otherReceivingTouchdowns);
  }
  const baselines = simulationLearningBaselines(base);
  assert.ok(baselines[0].teams[0].players.some(player => player.position === 'WR' && player.stats.receivingYards));
  assert.deepEqual(baselines, simulationLearningBaselines(base), 'Applying learning did not mutate the original forecast');
  assert.throws(() => simulateNFLGame(game, f.history, f.players, f.observations, 500, undefined, undefined,
    { 'WR:receivingYards': { active: true, adjustment: 1.2 } }), /ten percent/);
});

test('Learned simulation yardage retains passing/receiving equality, TD accounting and independent score correction', () => {
  const f = fixture();
  const baseline = simulateNFLGame(game, f.history, f.players, f.observations, 500);
  const neutral = simulateNFLGame(game, f.history, f.players, f.observations, 500, { score: 1, passingYards: 1, rushingYards: 1 });
  assert.deepEqual(neutral, baseline);
  const learned = simulateNFLGame(game, f.history, f.players, f.observations, 500, { score: 1, passingYards: 1.1, rushingYards: .9 });
  for (let i = 0; i < learned.length; i++) for (const side of ['home', 'away']) {
    if (!learned[i][side]) continue;
    const team = learned[i][side], box = roundedSimulationBox(team);
    assert.deepEqual(team.score, baseline[i][side].score, 'Yardage learning must not compound an independently validated score correction');
    assert.equal(box.totals.passingYards, box.listed.receivingYards);
    assert.equal(box.totals.passingTouchdowns, box.listed.receivingTouchdowns + box.remainder.otherReceivingTouchdowns);
    assert.ok(team.totals.passingYards.mean >= baseline[i][side].totals.passingYards.mean);
    assert.ok(team.totals.rushingYards.mean <= baseline[i][side].totals.rushingYards.mean);
  }
  assert.equal(simulationLearningBaselines(baseline).length, baseline.filter(scenario => scenario.home && scenario.away).length);
  assert.throws(() => simulateNFLGame(game, f.history, f.players, f.observations, 500,
    { score: 1.2, passingYards: 1, rushingYards: 1 }), /ten percent/);
});
function side(id, home, i = 0, scale = 1) {
  const passingYards = Math.round((220 + i % 7 * 18) * scale), completions = 20 + i % 5, rushingYards = 100 + i % 6 * 8;
  return { id, home, points: 17 + i % 7 * 3, passingAttempts: 32 + i % 5, completions, passingYards,
    passingTouchdowns: 2, rushingAttempts: 28, rushingYards, rushingTouchdowns: 1, receptions: completions, receivingYards: passingYards, receivingTouchdowns: 2, players: {} };
}
function fixture({ injured = false, weakDefense = 1, qbGames = 30, receiverYards = 100 } = {}) {
  const players = ['1', '2'].flatMap(teamId => [
    { id: `${teamId}1`, name: `Quarterback ${teamId}`, teamId, position: 'QB', status: 'Active', excluded: false, uncertain: false, role: 'Depth-chart rank 1; not confirmed' },
    { id: `${teamId}2`, name: `Backup ${teamId}`, teamId, position: 'QB', status: 'Questionable', excluded: false, uncertain: true, role: 'Depth-chart rank 2; not confirmed' },
    { id: `${teamId}3`, name: `Runner ${teamId}`, teamId, position: 'RB', status: 'Active', excluded: false, uncertain: false, role: 'Usage ranked' },
    { id: `${teamId}4`, name: `Receiver ${teamId}`, teamId, position: 'WR', status: injured && teamId === '1' ? 'Out' : 'Active', excluded: injured && teamId === '1', uncertain: injured && teamId === '1', role: 'Usage ranked' },
    { id: `${teamId}5`, name: `Tight End ${teamId}`, teamId, position: 'TE', status: 'Active', excluded: false, uncertain: false, role: 'Usage ranked' },
  ]);
  const home = Array.from({ length: 100 }, (_, i) => ({ id: String(10000 + i), date: date(i), season: 2026 - Math.floor(i / 18), seasonType: i % 18 === 0 ? 3 : 2,
    teams: [side('1', i % 2 === 0, i), side('3', i % 2 !== 0, i, 1)] }));
  const away = Array.from({ length: 100 }, (_, i) => ({ id: String(20000 + i), date: date(i), season: 2026 - Math.floor(i / 18), seasonType: 2,
    teams: [side('2', i % 2 === 0, i), side('4', i % 2 !== 0, i, weakDefense)] }));
  const observations = new Map(players.map(p => [p.id, Array.from({ length: p.position === 'QB' ? qbGames : 30 }, (_, i) => {
    const teamId = i % 2 === 0 ? p.teamId : '9', team = side(teamId, true, i);
    const player = p.position === 'QB'
      ? partial(35, p.id.endsWith('2') ? 29 : 22, p.id.endsWith('2') ? 350 : 240, 3, 15)
      : p.position === 'RB' ? partial(undefined, undefined, undefined, 18, 90 + i % 4 * 5, 3, 24)
        : p.position === 'WR' ? partial(undefined, undefined, undefined, undefined, undefined, 8, receiverYards + i % 4 * 10)
          : partial(undefined, undefined, undefined, undefined, undefined, 4, 42 + i % 3 * 5);
    return { eventId: String(30000 + Number(p.id) * 100 + i), date: date(i), teamId, opponentId: i % 3 === 0 ? p.teamId === '1' ? '2' : '1' : '8', player, team };
  })]));
  for (const box of [...home, ...away]) {
    box.regulationOnly = true;
    box.overtimeDrives = readOvertimeDrives(rawBox(box), box.id);
  }
  return { history: { home, away }, players, observations };
}
function rawBox(box) {
  return { header: { id: box.id, season: { year: box.season, type: box.seasonType }, competitions: [{
    date: box.date, status: { type: { state: 'post', completed: true } }, competitors: box.teams.map(team => ({ homeAway: team.home ? 'home' : 'away', team: { id: team.id }, score: String(team.points), linescores: [team.points, 0, 0, 0].map(n => ({ displayValue: String(n) })) })),
  }] }, drives: { previous: box.teams.flatMap(team => Array.from({ length: 4 }, (_, i) => ({
    id: `${box.id}-${team.id}-${i}`, team: { id: team.id }, result: i ? 'PUNT' : 'TD',
    start: { period: { number: 1 } }, end: { period: { number: 1 } }, timeElapsed: { displayValue: '3:00' },
    plays: [{ type: { text: 'Rush' }, homeScore: 0, awayScore: 0 },
      { type: { text: 'Pass' }, homeScore: team.home && !i ? 7 : 0, awayScore: !team.home && !i ? 7 : 0 }],
  }))) }, boxscore: { players: box.teams.map(team => ({ team: { id: team.id }, statistics: [
    { name: 'passing', keys: ['completions/passingAttempts', 'passingYards', 'passingTouchdowns'], athletes: [{ athlete: { id: `${team.id}1` }, stats: [`${team.completions}/${team.passingAttempts}`, String(team.passingYards), String(team.passingTouchdowns)] }] },
    { name: 'rushing', keys: ['rushingAttempts', 'rushingYards', 'rushingTouchdowns'], athletes: [{ athlete: { id: `${team.id}3` }, stats: [String(team.rushingAttempts), String(team.rushingYards), String(team.rushingTouchdowns)] }] },
    { name: 'receiving', keys: ['receptions', 'receivingYards', 'receivingTouchdowns'], athletes: [{ athlete: { id: `${team.id}4` }, stats: [String(team.receptions), String(team.receivingYards), String(team.receivingTouchdowns)] }] },
  ] })) } };
}
function response(scenarios, overrides = {}) {
  return { status: 'ready', version: nflSimulationVersion, eventId: game.id, kickoff: game.date, checkedAt: new Date(now).toISOString(), forecastAt: new Date(now).toISOString(),
    stage: 'Simulation complete', evidenceMode: 'full', progress: { completed: 200, total: 200 }, history: { home: 100, away: 100, target: 100 }, runs: 500, calibrated: false, warnings: [], injuries: [], scenarios, ...overrides };
}
function scoreReferences(boxes) {
  return boxes.map(box => ({ id: box.id, date: box.date, season: box.season, seasonType: box.seasonType,
    teamId: box.teams[0].id, opponentId: box.teams[1].id,
    scores: { own: box.teams[0].points, opponent: box.teams[1].points, home: box.teams[0].home } }));
}
test('Accuracy uses the realized pregame scenario, exact team errors and reported player stats without DNP zeros', () => {
  const f = fixture(), forecast = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const scenario = forecast.scenarios.find(row => row.home && row.away);
  const actuals = { regulationOnly: true, realized: [{ scenarioId: scenario.id }], teams: [
    { id: scenario.home.id, points: 28, players: {} }, { id: scenario.away.id, points: 14, players: {} },
  ] };
  const player = scenario.home.players.find(row => row.stats.passingYards);
  actuals.teams[0].players[player.id] = { passingYards: 250, passingTouchdowns: 0 };
  const result = compareSimulationAccuracy(forecast, actuals, new Date(Date.parse(game.date) + 60000).toISOString());
  assert.equal(result.error, (Math.abs(Math.round(scenario.home.score.mean) - 28) + Math.abs(Math.round(scenario.away.score.mean) - 14)) / 2);
  assert.equal(result.home.projected, Math.round(scenario.home.score.mean));
  assert.equal(result.away.projected, Math.round(scenario.away.score.mean));
  assert.equal(result.players.find(row => row.stat === 'passingYards').error, Math.abs(player.stats.passingYards.mean - 250));
  assert.equal(result.players.find(row => row.stat === 'passingYards').displayed,
    roundedSimulationBox(scenario.home).players[player.id].passingYards, 'Published comparisons use the same reconciled stat line as the game UI');
  assert.equal(result.regulationOnly, true);
  assert.equal(result.players.find(row => row.stat === 'passingTouchdowns').actual, 0);
  assert.ok(result.players.every(row => row.playerId === player.id));
  assert.ok(result.issues.some(issue => /missing stats and DNPs/.test(issue)));
  const unpublished = forecast.scenarios.find(row => row.id !== scenario.id && row.home && row.away);
  assert.match(compareSimulationAccuracy(simulationWithQBSelection(forecast, unpublished.id), actuals, result.settledAt), /unpublished alternatives are not ranked/);
  actuals.regulationOnly = false;
  const overtime = compareSimulationAccuracy(forecast, actuals, result.settledAt);
  assert.equal(overtime.error, result.error);
  assert.deepEqual(overtime.players, []);
  forecast.version = previousNFLSimulationVersion;
  assert.ok(compareSimulationAccuracy(forecast, actuals, result.settledAt).players.length > 0);
  actuals.realized = [];
  assert.match(compareSimulationAccuracy(forecast, actuals, result.settledAt), /hypothetical scenarios are not ranked/);
  actuals.realized = forecast.scenarios.filter(row => row.home && row.away).slice(0, 2).map(row => ({ scenarioId: row.id }));
  assert.match(compareSimulationAccuracy(forecast, actuals, result.settledAt), /uniquely verified/);
});
test('Final top TD leader outcomes persist as locked 100% hits or 0% misses', () => {
  const f = fixture(), scenario = simulateNFLGame(game, f.history, f.players, f.observations, 500)[0];
  const forecast = response([scenario]), leader = topProjectedTouchdownPlayer(scenario);
  assert.ok(leader);
  const actualTeams = [scenario.home, scenario.away].map(team => ({
    id: team.id, points: 24, players: {},
  }));
  const pickedSide = actualTeams.find(team => team.id === leader.teamId);
  pickedSide.players[leader.playerId] = { passingAttempts: 1, rushingAttempts: 1, receptions: 1,
    rushingTouchdowns: 0, receivingTouchdowns: 0 };
  const lockedAt = new Date(Date.parse(game.date) + 60000).toISOString();
  const miss = settleTopProjectedTouchdown(forecast, scenario.id, actualTeams, lockedAt);
  assert.equal(miss.status, 'locked'); assert.equal(miss.result, 0); assert.equal(miss.scored, false);
  const missedAccuracy = compareSimulationAccuracy(forecast, { regulationOnly: true,
    realized: [{ scenarioId: scenario.id }], teams: actualTeams, topTouchdownLeader: miss }, lockedAt);
  assert.equal(missedAccuracy.touchdownLeader.result, 0);
  assert.equal(missedAccuracy.touchdownLeader.lockedAt, lockedAt);

  pickedSide.players[leader.playerId].receivingTouchdowns = 1;
  const hit = settleTopProjectedTouchdown(forecast, scenario.id, actualTeams, lockedAt);
  assert.equal(hit.status, 'locked'); assert.equal(hit.result, 100); assert.equal(hit.scored, true);
  const hitAccuracy = compareSimulationAccuracy(forecast, { regulationOnly: true,
    realized: [{ scenarioId: scenario.id }], teams: actualTeams, topTouchdownLeader: hit }, lockedAt);
  assert.equal(hitAccuracy.touchdownLeader.result, 100);
  const saved = { event_id: game.id, event_start: game.date, model_version: forecast.version,
    payload: forecast, settled_at: lockedAt, actuals: { regulationOnly: true,
      realized: [{ scenarioId: scenario.id }], teams: actualTeams, topTouchdownLeader: hit } };
  const scope = [{ eventId: game.id, kickoff: game.date, homeTeamId: scenario.home.id, awayTeamId: scenario.away.id }];
  const report = buildSimulationAccuracy(scope, [saved], Date.parse(lockedAt) + 1000);
  assert.equal(readSimulationAccuracyReport(report, scope).games[0].touchdownLeader.result, 100);
  assert.throws(() => readSimulationAccuracyReport({ ...report, games: [{
    ...report.games[0], touchdownLeader: { ...hit, result: 0 },
  }] }, scope), /invalid or mismatched/);

  const dnp = settleTopProjectedTouchdown(forecast, scenario.id,
    actualTeams.map(team => ({ ...team, players: {} })), lockedAt);
  assert.equal(dnp.status, 'unavailable');
  assert.match(dnp.reason, /no verified offensive participation/);
});
test('Top TD result learning is walk-forward and excludes estimated or overtime outcomes', async () => {
  const clock = Date.parse('2027-01-10T12:00:00Z');
  const f = fixture(), scenario = simulateNFLGame(game, f.history, f.players, f.observations, 500)[0];
  const leader = topProjectedTouchdownPlayer(scenario);
  assert.ok(leader); assert.equal(leader.estimated, false);
  const rows = Array.from({ length: 40 }, (_, i) => {
    const start = clock - (50 - i) * 86400000, kickoff = new Date(start).toISOString();
    const settledAt = new Date(start + 4 * 3600000).toISOString();
    const forecast = response([scenario], { eventId: String(91000 + i), kickoff,
      forecastAt: new Date(start - 3600000).toISOString(), checkedAt: new Date(start - 3600000).toISOString(),
      learning: { version: 'simulation-walk-forward-v2', adjustments: neutralSimulationLearning(clock),
        playerAdjustments: {}, touchdownLeaderProbability: learnAdjustment([], 'probability', clock),
        baselines: simulationLearningBaselines([scenario]) } });
    const teams = [scenario.home, scenario.away].map(team => ({ id: team.id, points: 21, players: {} }));
    teams.find(team => team.id === leader.teamId).players[leader.playerId] = {
      passingAttempts: 1, rushingAttempts: 1, receptions: 1, rushingTouchdowns: 0, receivingTouchdowns: 0,
    };
    const topTouchdownLeader = settleTopProjectedTouchdown(forecast, scenario.id, teams, settledAt);
    return { event_id: forecast.eventId, event_start: kickoff, settled_at: settledAt,
      payload: forecast, actuals: { regulationOnly: true, realized: [{ scenarioId: scenario.id }],
        teams, topTouchdownLeader } };
  });
  const admin = { from() {
    const query = { select: () => query, eq: () => query, not: () => query, lt: () => query, gt: () => query,
      order: () => query, range: async () => ({ data: rows, error: null }) };
    return query;
  } };
  let learned = await loadSimulationLearning(admin, clock);
  assert.equal(learned.touchdownLeaderProbability.active, true);
  assert.equal(learned.touchdownLeaderProbability.mode, 'probability');
  assert.equal(learned.touchdownLeaderProbability.trainingGames, 30);
  assert.equal(learned.touchdownLeaderProbability.validationGames, 10);
  assert.equal(learned.touchdownLeaderProbability.adjustment, -.05);
  rows[0].actuals.topTouchdownLeader.estimated = true;
  learned = await loadSimulationLearning(admin, clock);
  assert.equal(learned.touchdownLeaderProbability.active, false, 'Estimated top picks are excluded');
  rows[0].actuals.topTouchdownLeader.estimated = false;
  rows[0].actuals.regulationOnly = false;
  learned = await loadSimulationLearning(admin, clock);
  assert.equal(learned.touchdownLeaderProbability.active, false, 'Overtime or unverified regulation outcomes are excluded');
});
test('Accuracy archive API is read-only, keeps the current model, reports pending results and validates identity', async () => {
  const api = backendFixture({ ready: true }), scenario = api.initial.scenarios.find(row => row.home && row.away);
  const scope = [{ eventId: game.id, kickoff: api.kickoff, homeTeamId: scenario.home.id, awayTeamId: scenario.away.id }];
  const settledAt = new Date(Date.parse(api.kickoff) + 60000).toISOString(), cutoff = Date.parse(settledAt) + 1000;
  const row = { event_id: game.id, event_start: api.kickoff, payload: api.initial, model_version: nflSimulationVersion,
    settled_at: settledAt, actuals: { regulationOnly: true, realized: [{ scenarioId: scenario.id }],
      teams: [{ id: scenario.home.id, points: 28, players: {} }, { id: scenario.away.id, points: 20, players: {} }] } };
  const admin = { from(table) {
    assert.equal(table, 'gamewire_game_forecasts');
    const query = { select() { return this; }, in() { return this; }, order() { return this; },
      lt() { return this; }, async range() { return { data: [row], error: null }; },
      async limit(n) { assert.equal(n, 160); return { data: [row], error: null }; } };
    return query;
  }, rpc() { throw new Error('Accuracy must never mutate or generate forecasts'); } };
  const report = await loadNFLSimulationAccuracy(admin, scope, cutoff);
  assert.deepEqual(await loadNFLFireHits(admin, cutoff, cutoff), {});
  assert.equal(report.games.length, 1);
  assert.equal(readSimulationAccuracyReport(report, scope), report);
  assert.equal(buildSimulationAccuracy(scope, [{ ...row, settled_at: null }], cutoff).pending, 1);
  assert.deepEqual(buildSimulationAccuracy(scope, [{ ...row, settled_at: null }, row], cutoff).games, []);
  assert.throws(() => buildSimulationAccuracy(scope, [{ ...row, event_start: new Date(cutoff).toISOString() }], cutoff), /kickoff/);
  assert.throws(() => readSimulationAccuracyReport({ ...report, games: [{ ...report.games[0], eventId: 'wrong' }] }, scope), /invalid or mismatched/);
  assert.throws(() => readSimulationAccuracyScope([...scope, ...scope]), /duplicate/);
  assert.throws(() => readSimulationAccuracyScope([{ ...scope[0], homeTeamId: scope[0].awayTeamId }]), /valid NFL/);
});
test('Settlement backfills regulation verification without changing saved forecasts, actual stats or settlement time', async () => {
  const f = fixture(), box = f.history.home[0], raw = rawBox(box);
  const scenario = { id: 'team-only', label: 'Team', home: { id: box.teams[0].id, teamOnly: true, score: { mean: 28 } },
    away: { id: box.teams[1].id, teamOnly: true, score: { mean: 21 } } };
  const original = { teams: box.teams, realized: [{ scenarioId: 'team-only' }] };
  const row = { event_id: box.id, event_start: box.date, season: box.season, season_type: box.seasonType,
    model_version: nflSimulationVersion, payload: { scenarios: [scenario] }, actuals: original,
    settled_at: new Date(Date.parse(box.date) + 3600000).toISOString() };
  let update, prioritized = false;
  const admin = { from() {
    return { select() { return this; }, or(value) { assert.match(value, /regulationOnly/); return this; },
      lt() { return this; }, gt() { return this; }, order(key, options) {
        if (key === 'settled_at') { assert.equal(options.nullsFirst, true); prioritized = true; }
        return this;
      }, async limit() { return { data: [row], error: null }; },
      update(value) { update = value; return { eq() { return this; }, then(resolve) { return Promise.resolve({ error: null }).then(resolve); } }; } };
  } };
  const result = await settleNFLGameSimulations(admin, async () => raw, Date.parse(row.settled_at) + 1000);
  assert.equal(result.settled, 0);
  assert.equal(prioritized, true);
  assert.equal(update.actuals.regulationOnly, true);
  assert.equal(update.actuals.teams, original.teams);
  assert.equal(update.actuals.realized, original.realized);
  assert.equal(update.actuals.topTouchdownLeader.status, 'unavailable');
  assert.equal(update.actuals.topTouchdownLeader.lockedAt, row.settled_at);
  assert.equal(update.settled_at, undefined);
  assert.equal(update.payload, undefined);
  const lockedLeader = update.actuals.topTouchdownLeader;
  row.actuals = update.actuals;
  update = undefined;
  await settleNFLGameSimulations(admin, async () => raw, Date.parse(row.settled_at) + 2000);
  assert.deepEqual(update.actuals.topTouchdownLeader, lockedLeader, 'A later settlement/backfill pass preserves the saved result');
});
function simulationCache(values = new Map()) {
  return { readMany: async keys => new Map(keys.filter(key => values.has(key)).map(key => [key, values.get(key)])),
    write: async (key, value) => { values.set(key, value); } };
}
test('Verified lateral receiving touchdowns retain zero receptions and reconcile with team passing', () => {
  const f = fixture(), box = f.history.home[0], raw = rawBox(box);
  const receiving = raw.boxscore.players[0].statistics.find(group => group.name === 'receiving');
  receiving.athletes[0].stats = [String(box.teams[0].completions), String(box.teams[0].passingYards - 20), '1'];
  receiving.athletes.push({ athlete: { id: '15' }, stats: ['0', '20', '1'] });
  const parsed = simulationBox(raw, box.id, now), own = parsed.teams[0];
  assert.deepEqual(own.players['15'], { receptions: 0, receivingYards: 20, receivingTouchdowns: 1 });
  assert.equal(own.receptions, own.completions); assert.equal(own.receivingYards, own.passingYards);
  assert.equal(own.receivingTouchdowns, own.passingTouchdowns);
  const ref = scoreReferences([box])[0], player = f.players.find(player => player.id === '15');
  const observations = simulationObservations(player, [ref], new Map([[box.id, parsed]]), now);
  assert.equal(observations.length, 1); assert.equal(observations[0].player.receptions, 0);
  receiving.athletes[1].stats[2] = '-1';
  assert.throws(() => simulationBox(raw, box.id, now), /touchdown/);
  receiving.athletes[1].stats[2] = '2';
  assert.throws(() => simulationBox(raw, box.id, now), /reconcile/i);
});
test('Four verified QB appearances and eight team games support labeled limited projections', () => {
  const f = fixture({ qbGames: 4 }), history = { home: f.history.home.slice(0, 8), away: f.history.away.slice(0, 8) };
  const scenarios = simulateNFLGame(game, history, f.players, f.observations, 500);
  assert.ok(scenarios.every(scenario => scenario.home && scenario.away));
  assert.ok(scenarios[0].home.players.find(player => player.position === 'QB').limited);
  const limited = response(scenarios, { evidenceMode: 'limited', history: { home: 8, away: 8, target: 100 } });
  assert.equal(readNFLGameSimulation(limited, game.id, game.date, { home: '1', away: '2' }).evidenceMode, 'limited');
  assert.throws(() => readNFLGameSimulation({ ...limited, evidenceMode: 'full' }, game.id, game.date, { home: '1', away: '2' }), /invalid/);
  f.observations.forEach((rows, id) => { if (id.endsWith('1') || id.endsWith('2')) rows.forEach(row => { row.player.passingAttempts = 9; }); });
  assert.ok(simulateNFLGame(game, history, f.players, f.observations, 500).every(scenario => scenario.home === null));
});
test('Team-only draws use verified scoring and opponent allowances without invented player or touchdown totals', () => {
  const f = fixture(), history = { home: scoreReferences(f.history.home.slice(0, 8)), away: scoreReferences(f.history.away.slice(0, 8)) };
  const scenario = simulateNFLTeamScore(game, history, 500);
  assert.deepEqual(scenario, simulateNFLTeamScore(game, history, 500));
  for (const team of [scenario.home, scenario.away]) {
    assert.equal(team.totals, null); assert.deepEqual(team.players, []); assert.equal(team.teamOnly, true);
    assert.ok(Number.isFinite(team.score.mean)); assert.throws(() => roundedSimulationBox(team), /does not support/);
  }
  assert.ok(Math.abs(scenario.home.winProbability + scenario.away.winProbability + scenario.tieProbability - 1) < 1e-8);
  const data = response([scenario], { evidenceMode: 'team-only', history: { home: 8, away: 8, target: 100 } });
  assert.equal(readNFLGameSimulation(data, game.id, game.date, { home: '1', away: '2' }).evidenceMode, 'team-only');
  for (const change of [rows => rows.slice(0, 7), rows => [rows[0], ...rows.slice(0, 7)],
    rows => [{ ...rows[0], date: game.date }, ...rows.slice(1)],
    rows => [{ ...rows[0], scores: undefined }, ...rows.slice(1)],
    rows => [{ ...rows[0], scores: { ...rows[0].scores, own: -1 } }, ...rows.slice(1)]]) {
    assert.throws(() => simulateNFLTeamScore(game, { ...history, home: change(history.home) }, 500));
  }
  assert.throws(() => readNFLGameSimulation({ ...data, evidenceMode: 'limited' }, game.id, game.date, { home: '1', away: '2' }), /invalid/);
});
test('Team-position estimates unlock rookie QB scenarios without fabricating personal appearances', () => {
  const f = fixture();
  f.observations.set('11', []);
  const observations = withTeamPositionEstimates(game, f.players, f.players, f.history, f.observations);
  assert.deepEqual(f.observations.get('11'), [], 'Actual game history stays untouched');
  assert.ok(observations.get('11').every(row => row.basis === 'team-position-average-v1'));
  const scenarios = simulateNFLGame(game, f.history, f.players, observations, 500);
  const qb = scenarios[0].home.players.find(player => player.id === '11');
  assert.equal(qb.games, 0); assert.equal(qb.headToHeadGames, 0); assert.deepEqual(qb.priorTeams, []);
  assert.ok(qb.estimate.games >= 4); assert.equal(qb.limited, true); assert.ok(qb.stats.passingYards.mean > 0);
  const payload = response(scenarios, { evidenceMode: 'limited' });
  assert.equal(readNFLGameSimulation(payload, game.id, game.date, { home: '1', away: '2' }).evidenceMode, 'limited');
  assert.equal(readNFLGameSimulation({ ...payload, version: 'nfl-joint-bootstrap-v6' }, game.id, game.date,
    { home: '1', away: '2' }).evidenceMode, 'limited', 'Previously saved estimated forecasts remain readable after model rollout');
  assert.throws(() => readNFLGameSimulation({ ...payload, evidenceMode: 'full' }, game.id, game.date, { home: '1', away: '2' }), /invalid/);
  const invalid = structuredClone(payload); invalid.scenarios[0].home.players.find(player => player.id === '11').estimate.games = 3;
  assert.throws(() => readNFLGameSimulation(invalid, game.id, game.date, { home: '1', away: '2' }), /invalid/);
  const baselines = simulationLearningBaselines(scenarios);
  assert.equal(baselines.length, scenarios.length);
  assert.ok(baselines[0].teams.find(team => team.id === '1').players.every(player => player.id !== '11'));
  assert.ok(baselines[0].teams.some(team => team.players.length > 0), 'Verified teammates keep their original baselines');
  const markup = simulationMarkup(payload, '', '', false, game.home.id);
  assert.match(markup, /projected box score/);
  assert.doesNotMatch(markup, /Team-position estimate/);
});
test('Position priors retain supported markets, reject sparse evidence and never borrow another position or opponent', () => {
  const f = fixture(), player = f.players.find(player => player.id === '13');
  f.history.home = f.history.home.map(box => simulationBox(rawBox(box), box.id, now));
  for (const box of f.history.home) Object.assign(box.teams[0].players['13'], { receptions: 3, receivingYards: 24, receivingTouchdowns: 1 });
  const supported = f.observations.get(player.id).map(row => {
    const copy = structuredClone(row);
    delete copy.player.receptions; delete copy.player.receivingYards; delete copy.player.receivingTouchdowns;
    return copy;
  });
  const actuals = new Map(f.observations); actuals.set(player.id, supported);
  const estimates = withTeamPositionEstimates(game, f.players, f.players, f.history, actuals);
  const prior = estimates.get(player.id).filter(row => row.basis);
  assert.ok(prior.length >= 4);
  assert.ok(prior.every(row => row.player.rushingYards === undefined), 'A supported personal rushing market is not overwritten');
  for (const row of prior) {
    const group = Object.entries(row.team.players).filter(([id]) => f.players.some(p => p.id === id && p.position === 'RB'));
    assert.equal(row.player.receivingYards, group.reduce((sum, [, line]) => sum + line.receivingYards, 0) / group.length);
  }
  const sparse = { home: f.history.home.slice(0, 3), away: f.history.away.slice(0, 3) };
  assert.equal(withTeamPositionEstimates(game, f.players, f.players, sparse, actuals).get(player.id), supported);
  const unknownPositions = withTeamPositionEstimates(game, f.players, [], f.history, actuals);
  assert.equal(unknownPositions.get(player.id), supported, 'Unidentified historical receivers are not assumed to be RBs');
  const excluded = [{ ...player, excluded: true }];
  assert.equal(withTeamPositionEstimates(game, excluded, f.players, f.history, actuals).get(player.id), supported);
  const qbActuals = new Map(f.observations); qbActuals.set('11', f.observations.get('11').slice(0, 3));
  const combined = withTeamPositionEstimates(game, f.players, f.players, f.history, qbActuals).get('11');
  const passing = combined.filter(row => row.player.passingAttempts !== undefined);
  assert.equal(new Set(passing.map(row => row.eventId)).size, passing.length, 'A personal passing appearance is not counted again as a team estimate');
});
test('Unavailable possession feeds do not fabricate overtime for a score-only forecast', async () => {
  const f = fixture(), cache = simulationCache();
  const get = async url => {
    const parsed = new URL(url), year = Number(parsed.searchParams.get('season')), phase = Number(parsed.searchParams.get('seasontype'));
    if (!parsed.pathname.endsWith('/schedule') || year !== game.season || phase !== 2) throw new Error('Temporary source interruption');
    const teamId = parsed.pathname.match(/teams\/(\d+)/)[1], boxes = f.history[teamId === '1' ? 'home' : 'away'].filter(box => box.seasonType === 2).slice(0, 8);
    return { team: { id: teamId }, requestedSeason: { year, type: phase },
      events: boxes.map(box => ({ id: box.id, date: box.date, competitions: rawBox(box).header.competitions })) };
  };
  const job = await prepareSimulation(game, get, cache, now);
  assert.equal(job.history.home.length, 8); assert.equal(job.history.away.length, 8); assert.deepEqual(job.rosterPlayers, []);
  assert.ok(job.preparationIssues.length); assert.ok(job.warnings.some(warning => warning.includes('current roster')));
  const data = await advanceSimulation(game, job, cache, async () => { throw new Error('Box feed interruption'); }, now);
  assert.equal(data.status, 'collecting'); assert.deepEqual(data.scenarios, []);
  assert.ok(data.warnings.some(warning => warning.includes('Overtime requires')));
  readNFLGameSimulation(data, game.id, game.date, { home: '1', away: '2' });
  job.history.home = job.history.home.slice(0, 7);
  const pending = await advanceSimulation(game, job, cache, async () => { throw new Error('Still unavailable'); }, now);
  assert.equal(pending.status, 'collecting'); assert.deepEqual(pending.scenarios, []);
  assert.ok(pending.warnings.some(warning => warning.includes('Overtime requires')));
});
test('Reduced cached team/player samples produce a box score without waiting for 100 team games', async () => {
  const f = fixture(), history = { home: scoreReferences(f.history.home.slice(0, 8)), away: scoreReferences(f.history.away.slice(0, 8)) };
  const job = { version: nflSimulationVersion, createdAt: new Date(now).toISOString(), history, rosterPlayers: f.players,
    players: null, injuries: [], warnings: [], logs: Object.fromEntries(f.players.map(player => [player.id,
      { season: game.season, done: true, refs: history[player.teamId === '1' ? 'home' : 'away'] }])) };
  const values = new Map([...f.history.home.slice(0, 8), ...f.history.away.slice(0, 8)].map(box => [`nfl:simulation:box:v3:${box.id}`, simulationBox(rawBox(box), box.id, now)]));
  const adjustment = { version: 'walk-forward-v1', mode: 'stat', active: true, adjustment: 1.1,
    trainingGames: 30, validationGames: 10, baselineError: 10, adjustedError: 0, through: new Date(now - 86400000).toISOString(), sampleIds: [] };
  const data = await advanceSimulation(game, job, simulationCache(values), async () => { throw new Error('Unexpected feed request'); }, now,
    { adjustments: Object.fromEntries(['score', 'passingYards', 'rushingYards'].map(metric => [metric, adjustment])),
      playerAdjustments: { 'WR:receivingYards': adjustment } });
  assert.equal(data.status, 'ready'); assert.equal(data.evidenceMode, 'limited'); assert.equal(data.refreshing, false);
  assert.ok(Object.values(data.learning.adjustments).every(adjustment => adjustment.active && adjustment.adjustment === 1.1));
  assert.equal(data.learning.playerAdjustments['WR:receivingYards'].active, true);
  assert.notDeepEqual(data.scenarios[0].home.score.mean, data.learning.baselines[0].teams.find(team => team.id === '1').score);
  assert.ok(data.scenarios[0].home.players.find(player => player.id === '11').stats.passingYards);
  assert.ok(data.scenarios.every(scenario => scenario.issue === null));
  readNFLGameSimulation(data, game.id, game.date, { home: '1', away: '2' });
  const unsupported = await advanceSimulation(game, job, simulationCache(values), async () => { throw new Error('Unexpected feed request'); },
    now, undefined, { home: '999', away: '21' });
  assert.equal(unsupported.evidenceMode, 'team-only');
  assert.equal(unsupported.scenarios[0].id, 'team-only');
  assert.deepEqual(unsupported.scenarios[0].home.players, []);
  assert.equal(unsupported.scenarios[0].home.totals, null);
  const selected = await advanceSimulation(game, job, simulationCache(values), async () => { throw new Error('Unexpected feed request'); },
    now, undefined, { home: '11', away: '21' });
  assert.deepEqual(selected.scenarios.map(scenario => scenario.id), ['11:21'], 'Scheduled workers only compute the automatically selected QB pair');
  const allPairs = await advanceSimulation(game, job, simulationCache(values), async () => { throw new Error('Unexpected feed request'); }, now);
  assert.deepEqual(selected.scenarios[0], allPairs.scenarios.find(scenario => scenario.id === '11:21'),
    'Removing unused pairings leaves selected projections and all 1,000 draws unchanged');
});
test('Only verified upcoming regular-season/playoff games may be simulated', () => {
  const raw = rawBox(fixture().history.home[0]);
  raw.header.id = game.id; raw.header.season = { year: 2026, type: 3 };
  const competition = raw.header.competitions[0];
  competition.date = game.date; competition.status.type = { state: 'pre', completed: false };
  competition.competitors = [game.home, game.away].map((team, i) => ({ homeAway: i ? 'away' : 'home', team: { ...team, displayName: team.name, abbreviation: team.abbr } }));
  assert.equal(simulationGame(raw, game.id, now).seasonType, 3);
  assert.throws(() => simulationGame(raw, '1234', now), /upcoming/);
  assert.throws(() => simulationGame(raw, game.id, Date.parse(game.date)), /upcoming/);
  raw.header.season.type = 1;
  assert.throws(() => simulationGame(raw, game.id, now), /upcoming/);
});
test('History uses requestedSeason, postseason, deduplication and strict pre-forecast cutoff', () => {
  const f = fixture(), box = f.history.home[0], raw = rawBox(box);
  const event = { id: box.id, date: box.date, competitions: raw.header.competitions };
  const schedule = { team: { id: '1' }, season: { year: 2026, type: 2 }, requestedSeason: { year: 2021, type: 3 }, events: [event] };
  const refs = simulationSchedule(schedule, '1', 2021, 3, now);
  assert.equal(refs.length, 1); assert.equal(refs[0].seasonType, 3);
  assert.equal(simulationSchedule(schedule, '1', 2021, 3, Date.parse(box.date)).length, 0);
  assert.throws(() => simulationSchedule(schedule, '2', 2021, 3, now), /different/);
  assert.throws(() => simulationSchedule(schedule, '1', 2021, 2, now), /different/);
  assert.deepEqual(simulationSchedule({ team: { id: '1' }, season: { year: 2026, type: 2 }, events: [] }, '1', 2025, 3, now), []);
  assert.throws(() => simulationSchedule({ ...schedule, events: [] }, '1', 2022, 3, now), /different/);
  schedule.events[0].competitions[0].competitors[0].score = '';
  assert.throws(() => simulationSchedule(schedule, '1', 2021, 3, now), /score/);
});
test('Cross-team regular/playoff player logs retain historical identities and reject missing or wrong-season evidence', () => {
  const raw = { names: ['passingAttempts'], events: {
    '100': { gameDate: date(0), team: { id: '9' }, opponent: { id: '2' } },
    '101': { gameDate: game.date, team: { id: '1' }, opponent: { id: '2' } },
    '102': { gameDate: date(1), team: { id: '7' }, opponent: { id: '3' } },
  }, seasonTypes: [
    { displayName: '2026 Regular Season', categories: [{ events: [{ eventId: '100', stats: ['32'] }, { eventId: '101', stats: ['30'] }] }] },
    { displayName: '2026 Postseason', categories: [{ events: [{ eventId: '102', stats: ['5'] }] }] },
  ] };
  const refs = simulationPlayerLogs(raw, 2026, now);
  assert.deepEqual(refs.map(row => row.teamId), ['9', '7']);
  assert.equal(refs[1].seasonType, 3);
  assert.equal(simulationPlayerLogs(raw, 2026, now, true).length, 1);
  raw.events['100'].homeTeamId = '1'; raw.events['100'].awayTeamId = '2';
  assert.equal(simulationPlayerLogs(raw, 2026, now)[0].teamId, '1', 'Actual matchup sides override stale current-team metadata for transfers');
  delete raw.events['100'].homeTeamId; delete raw.events['100'].awayTeamId;
  assert.throws(() => simulationPlayerLogs(raw, 2025, now), /different/);
  delete raw.events['100'].team;
  assert.throws(() => simulationPlayerLogs(raw, 2026, now), /identities/);
});
test('Completed box parser handles composite passing columns and enforces team/player accounting', () => {
  const box = fixture().history.home[0], raw = rawBox(box);
  const parsed = simulationBox(raw, box.id, now);
  assert.equal(parsed.teams[0].passingAttempts, box.teams[0].passingAttempts);
  assert.equal(parsed.teams[0].passingYards, parsed.teams[0].receivingYards);
  raw.boxscore.players[0].statistics[2].athletes[0].stats[0] = '99';
  assert.throws(() => simulationBox(raw, box.id, now), /reconcile/);
  assert.throws(() => simulationBox(rawBox(box), box.id, Date.parse(box.date)), /completed/);
  rawBox(box).header.season.type = 1;
  const preseason = rawBox(box); preseason.header.season.type = 1;
  assert.throws(() => simulationBox(preseason, box.id, now), /completed/);
});
test('ESPN filter-only pre-career responses stop backfill rather than requesting nonexistent seasons forever', () => {
  const raw = { filters: [{ name: 'season', value: '2021', options: [{ value: '2026' }, { value: '2025' }, { value: '2024' }] }] };
  assert.deepEqual(simulationPlayerLogs(raw, 2021, now, true), []);
  assert.deepEqual(simulationPlayerSeasons(raw, 2021), [2026, 2025, 2024]);
  assert.throws(() => simulationPlayerLogs(raw, 2022, now), /different/);
  assert.throws(() => simulationPlayerLogs({}, 2021, now), /unavailable/);
});
test('Player appearances are verified against the exact historical team and box, including transfers', () => {
  const box = simulationBox(rawBox(fixture().history.home[0]), '10000', now);
  const player = { id: '11', teamId: '2', position: 'QB' };
  const ref = { id: box.id, date: box.date, season: box.season, seasonType: box.seasonType, teamId: '1', opponentId: '3' };
  const rows = simulationObservations(player, [ref, ref], new Map([[box.id, box]]), now);
  assert.equal(rows.length, 1); assert.equal(rows[0].teamId, '1');
  assert.throws(() => simulationObservations(player, [{ ...ref, teamId: '3' }], new Map([[box.id, box]]), now), /historical team/);
  assert.throws(() => simulationObservations(player, [{ ...ref, season: 2020 }], new Map([[box.id, box]]), now), /matched/);
  const issues = [];
  assert.deepEqual(simulationObservations(player, [{ ...ref, teamId: '3' }], new Map([[box.id, box]]), now, issue => issues.push(issue)), []);
  assert.match(issues[0], /no missing production/);
});
test('Reduced histories require eight games; duplicates, preseason and target-game leakage remain rejected', () => {
  const f = fixture();
  assert.ok(simulateNFLGame(game, { ...f.history, home: f.history.home.slice(1) }, f.players, f.observations, 500)[0].home);
  assert.throws(() => simulateNFLGame(game, { ...f.history, home: f.history.home.slice(0, 7) }, f.players, f.observations, 500), /8 and 100/);
  const duplicate = [...f.history.home]; duplicate[1] = duplicate[0];
  assert.throws(() => simulateNFLGame(game, { ...f.history, home: duplicate }, f.players, f.observations, 500), /unique/);
  const leaked = [...f.history.home]; leaked[0] = { ...leaked[0], date: game.date };
  assert.throws(() => simulateNFLGame(game, { ...f.history, home: leaked }, f.players, f.observations, 500), /pre-kickoff/);
});
test('Joint draws conserve gross passing/receiving yards, catches and rushing totals across QB scenarios', () => {
  const f = fixture(), scenarios = simulateNFLGame(game, f.history, f.players, f.observations, 500);
  assert.equal(scenarios.length, 4);
  for (const scenario of scenarios) {
    assert.equal(scenario.issue, null);
    assert.ok(Math.abs(scenario.home.winProbability + scenario.away.winProbability + scenario.tieProbability - 1) < 1e-8);
    for (const team of [scenario.home, scenario.away]) {
      const qb = team.players.find(p => p.position === 'QB'), sum = key => team.players.reduce((n, p) => n + (p.stats[key]?.mean ?? 0), 0);
      assert.ok(Math.abs(qb.stats.passingYards.mean - sum('receivingYards') - team.totals.otherReceivingYards.mean) < .4);
      assert.ok(Math.abs(qb.stats.completions.mean - sum('receptions') - team.totals.otherReceptions.mean) < .4);
      assert.ok(Math.abs(team.totals.rushingYards.mean - sum('rushingYards') - team.totals.otherRushingYards.mean) < .4);
      assert.ok(team.score.p10 <= team.score.median && team.score.median <= team.score.p90);
      assert.ok(team.players.some(p => p.priorTeams.includes('9')));
    }
  }
  assert.deepEqual(simulateNFLGame(game, f.history, f.players, f.observations, 500), scenarios);
  assert.equal(readNFLGameSimulation(response(scenarios), game.id, game.date, { home: '1', away: '2' }).status, 'ready');
});
test('Quarterback production, individual production and defense change the same simulated score/stat outcomes', () => {
  const base = fixture(), weak = fixture({ weakDefense: 1.5 }), betterWR = fixture({ receiverYards: 180 });
  const first = simulateNFLGame(game, base.history, base.players, base.observations, 500);
  const adjusted = simulateNFLGame(game, weak.history, weak.players, weak.observations, 500);
  const better = simulateNFLGame(game, betterWR.history, betterWR.players, betterWR.observations, 500);
  assert.ok(first[2].home.score.mean > first[0].home.score.mean, 'Different QB completion/production changes team scoring');
  assert.ok(adjusted[0].home.totals.passingYards.mean > first[0].home.totals.passingYards.mean);
  const receiverYards = (scenario, position) => scenario.home.players.find(player => player.position === position).stats.receivingYards.mean;
  const gain = position => receiverYards(adjusted[0], position) - receiverYards(first[0], position);
  assert.ok(gain('WR') > 0 && gain('WR') > gain('RB') && gain('WR') > gain('TE'), 'The usage-leading receiver gets the largest absolute boost against a weaker pass defense');
  const strong = fixture({ weakDefense: .65 }), suppressed = simulateNFLGame(game, strong.history, strong.players, strong.observations, 500);
  assert.ok(receiverYards(suppressed[0], 'WR') < receiverYards(first[0], 'WR'));
  assert.ok(adjusted[0].home.matchup.passingYardsMultiplier > 1);
  assert.ok(better[0].home.score.mean > first[0].home.score.mean);
  assert.ok(better[0].home.players.find(p => p.position === 'WR').stats.receivingYards.mean > first[0].home.players.find(p => p.position === 'WR').stats.receivingYards.mean);
});
test('Filling missing players divides remaining opportunity without diluting verified catches or carries', () => {
  const f = fixture();
  for (const [id, rows] of f.observations) f.observations.set(id, rows.map(row => ({ ...row, player: rows[0].player, team: rows[0].team })));
  for (const boxes of [f.history.home, f.history.away]) for (const box of boxes) box.teams = boxes[0].teams;
  const baseline = simulateNFLGame(game, f.history, f.players, f.observations, 500)[0].home;
  const added = ['WR', 'RB'].map((position, i) => ({ ...f.players.find(p => p.position === position && p.teamId === '1'),
    id: String(16 + i), name: `Estimated ${position}` }));
  for (const p of added) {
    const rows = f.observations.get(p.position === 'WR' ? '14' : '13');
    f.observations.set(p.id, rows.map(row => ({ ...row, basis: 'team-position-average-v1',
      player: { ...row.player, receptions: 12, receivingYards: 144,
        ...(p.position === 'RB' ? { rushingAttempts: 25, rushingYards: 125 } : {}) } })));
  }
  const filled = simulateNFLGame(game, f.history, [...f.players, ...added], f.observations, 500)[0].home;
  for (const id of ['13', '14', '15']) {
    const before = baseline.players.find(p => p.id === id), after = filled.players.find(p => p.id === id);
    assert.deepEqual(after.stats.receptions, before.stats.receptions);
    assert.deepEqual(after.stats.receivingYards, before.stats.receivingYards);
    assert.deepEqual(after.stats.rushingAttempts, before.stats.rushingAttempts);
    assert.deepEqual(after.stats.rushingYards, before.stats.rushingYards);
  }
  assert.ok(filled.players.find(p => p.id === '16').stats.receptions.mean > 0);
  assert.ok(filled.players.find(p => p.id === '17').stats.rushingAttempts.mean > 0);
  const box = roundedSimulationBox(filled);
  assert.equal(box.totals.passingYards, box.listed.receivingYards);
  assert.equal(box.totals.rushingYards, box.listed.rushingYards + box.remainder.otherRushingYards);
});
test('Established stable-volume receivers get bounded favorable-matchup upside, not an unconditional star boost', () => {
  const f = fixture({ weakDefense: 2 });
  for (const p of f.players) f.observations.set(p.id, f.observations.get(p.id).map((row, i) => ({ ...row,
    teamId: p.teamId, date: new Date(Date.parse(game.date) - (i + 2) * 7 * 86400000).toISOString() })));
  const yards = players => simulateNFLGame(game, f.history, players, f.observations, 500)[0].home.players.find(p => p.id === '14').stats.receivingYards.mean;
  const uncertain = () => f.players.map(p => p.id === '14' ? { ...p, uncertain: true } : p);
  const ordinary = yards(uncertain()), supported = yards(f.players);
  assert.ok(supported > ordinary * 1.05, `${supported} should exceed ordinary response ${ordinary}`);
  assert.ok(supported <= ordinary * 1.35 + 1);
  const originals = f.observations.get('14');
  for (const rows of [
    originals.slice(0, 7),
    originals.map((row, i) => i < 3 ? { ...row, player: { ...row.player, receptions: 1 } } : row),
    originals.map(row => ({ ...row, basis: 'team-position-average-v1' })),
    originals.map(row => ({ ...row, date: new Date(Date.parse(game.date) - 60 * 86400000).toISOString() })),
  ]) {
    f.observations.set('14', rows);
    assert.equal(yards(f.players), yards(uncertain()), 'Sparse, falling, estimated or stale workloads do not get extra upside');
  }
  f.observations.set('14', originals);
  const normal = fixture().history.away;
  f.history.away = normal;
  assert.equal(yards(f.players), yards(uncertain()), 'Ordinary defenses do not qualify');
  assert.ok(supported <= yards(f.players) * 1.35 + 1, 'Full matchup response, not just the extra boost, stays capped at 35 percent');
});
test('Verified touchdown evidence distinguishes recorded zero from missing stats and enforces passing/receiving accounting', () => {
  const raw = rawBox(fixture().history.home[0]);
  const parsed = simulationBox(raw, raw.header.id, now);
  assert.equal(parsed.teams[0].passingTouchdowns, 2);
  assert.equal(parsed.teams[0].rushingTouchdowns, 1);
  for (const team of raw.boxscore.players) for (const category of team.statistics) category.athletes[0].stats[2] = '0';
  assert.equal(simulationBox(raw, raw.header.id, now).teams[0].passingTouchdowns, 0);
  const missing = structuredClone(raw);
  missing.boxscore.players[0].statistics[0].keys.pop(); missing.boxscore.players[0].statistics[0].athletes[0].stats.pop();
  assert.throws(() => simulationBox(missing, raw.header.id, now), /touchdowns/);
  raw.boxscore.players[0].statistics[0].athletes[0].stats[2] = '1';
  assert.throws(() => simulationBox(raw, raw.header.id, now), /reconcile/);
});
test('TD distributions and rounded box lines conserve production, cap TDs by opportunities and support the projected score', () => {
  const f = fixture();
  const scenarios = simulateNFLGame(game, f.history, f.players, f.observations, 500);
  for (const scenario of scenarios) for (const team of [scenario.home, scenario.away]) {
    const box = roundedSimulationBox(team), qb = team.players.find(p => p.position === 'QB');
    const sum = key => team.players.reduce((n, p) => n + (box.players[p.id][key] ?? 0), 0);
    const mean = key => team.players.reduce((n, p) => n + (p.stats[key]?.mean ?? 0), 0);
    assert.ok(Math.abs(qb.stats.passingTouchdowns.mean - mean('receivingTouchdowns') - team.totals.otherReceivingTouchdowns.mean) < .4);
    assert.ok(Math.abs(team.totals.rushingTouchdowns.mean - mean('rushingTouchdowns') - team.totals.otherRushingTouchdowns.mean) < .4);
    assert.equal(box.players[qb.id].passingTouchdowns, sum('receivingTouchdowns') + box.remainder.otherReceivingTouchdowns);
    assert.equal(box.players[qb.id].passingYards, sum('receivingYards') + box.remainder.otherReceivingYards);
    assert.equal(box.players[qb.id].passingYards, sum('receivingYards'), 'Every supported scenario allocates all passing yards to listed receiving targets');
    assert.equal(box.remainder.otherReceivingYards, 0);
    assert.equal(box.remainder.otherReceptions, 0);
    assert.equal(box.players[qb.id].completions, sum('receptions') + box.remainder.otherReceptions);
    assert.equal(Math.round(team.totals.rushingYards.mean), sum('rushingYards') + box.remainder.otherRushingYards);
    assert.ok(box.score >= 6 * (box.players[qb.id].passingTouchdowns + sum('rushingTouchdowns') + box.remainder.otherRushingTouchdowns));
    assert.equal(box.totals.passingYards, sum('receivingYards') + box.remainder.otherReceivingYards);
    assert.equal(box.totals.receivingYards, box.totals.passingYards);
    assert.equal(box.totals.completions, sum('receptions') + box.remainder.otherReceptions);
    assert.equal(box.totals.rushingYards, sum('rushingYards') + box.remainder.otherRushingYards);
    assert.equal(box.totals.passingTouchdowns, sum('receivingTouchdowns') + box.remainder.otherReceivingTouchdowns);
    assert.equal(box.totals.receivingTouchdowns, box.totals.passingTouchdowns);
    assert.equal(box.totals.rushingTouchdowns, sum('rushingTouchdowns') + box.remainder.otherRushingTouchdowns);
    assert.equal(box.scoring.offensivePoints, 6 * (box.totals.passingTouchdowns + box.totals.rushingTouchdowns));
    assert.equal(box.score, box.scoring.offensivePoints + box.scoring.otherPoints);
    assert.ok(Number.isInteger(box.scoring.otherPoints) && box.scoring.otherPoints >= 0);
    for (const player of team.players) {
      const line = box.players[player.id];
      for (const value of Object.values(line)) assert.ok(Number.isInteger(value) && value >= 0);
      if (line.receivingTouchdowns !== undefined) assert.ok(line.receivingTouchdowns <= line.receptions);
      if (line.rushingTouchdowns !== undefined) assert.ok(line.rushingTouchdowns <= line.rushingAttempts);
      if (line.receptions === 0) assert.equal(line.receivingYards, 0);
      if (line.rushingAttempts === 0) assert.equal(line.rushingYards, 0);
    }
  }
  f.observations.forEach(rows => rows.forEach(row => { if (row.player.passingTouchdowns !== undefined) row.player.passingTouchdowns = 10; }));
  const highTD = simulateNFLGame(game, f.history, f.players, f.observations, 500)[0].home;
  assert.ok(highTD.score.mean >= 6 * (highTD.totals.passingTouchdowns.mean + highTD.totals.rushingTouchdowns.mean) - 1);
});
test('Fractional stat lines reconcile WR, TE and RB production and exact points, including zero-TD scores', () => {
  const f = fixture(), original = simulateNFLGame(game, f.history, f.players, f.observations, 500)[0].home;
  const range = mean => ({ mean, p10: 0, median: Math.floor(mean), p90: Math.ceil(mean) });
  for (const score of [.4, 5.4, 12.4, 27.4]) {
    const team = structuredClone(original), hasTD = score >= 12;
    const qb = team.players.find(player => player.position === 'QB');
    qb.stats.passingYards = range(112.51); qb.stats.completions = range(3.51); qb.stats.passingAttempts = range(4.51);
    qb.stats.passingTouchdowns = range(hasTD ? 1 : 0);
    const production = { WR: [1.49, 50.49, .4], TE: [1.51, 51.51, .4], RB: [.51, 10.51, .2] };
    for (const player of team.players) {
      if (production[player.position]) {
        const [catches, yards, td] = production[player.position];
        player.stats.receptions = range(catches); player.stats.receivingYards = range(yards);
        player.stats.receivingTouchdowns = range(hasTD ? td : 0);
      }
      if (player.stats.rushingAttempts) player.stats.rushingTouchdowns = range(hasTD && player.position === 'RB' ? 1 : 0);
    }
    team.score = range(score);
    team.totals.receptions = range(3.51); team.totals.passingYards = range(112.51);
    for (const key of ['otherReceptions', 'otherReceivingYards', 'otherReceivingTouchdowns', 'otherRushingTouchdowns']) team.totals[key] = range(0);
    team.totals.passingTouchdowns = range(hasTD ? 1 : 0); team.totals.rushingTouchdowns = range(hasTD ? 1 : 0);
    const box = roundedSimulationBox(team);
    const yards = team.players.reduce((sum, player) => sum + (box.players[player.id].receivingYards ?? 0), 0);
    assert.equal(box.players[qb.id].passingYards, yards + box.remainder.otherReceivingYards);
    assert.equal(box.score, 6 * (box.totals.receivingTouchdowns + box.totals.rushingTouchdowns) + box.scoring.otherPoints);
    assert.equal(box.totals.passingTouchdowns, box.totals.receivingTouchdowns);
    assert.ok(box.scoring.otherPoints >= 0);
    if (!hasTD) assert.equal(box.scoring.otherPoints, Math.round(score));
    if (score === 12.4) assert.equal(box.scoring.otherPoints, 0);
  }
});
test('Burrow 270 versus 241 listed yards allocates the full 29-yard gap toward the leading receiving targets', () => {
  const f = fixture(), team = simulateNFLGame(game, f.history, f.players, f.observations, 500)[0].home;
  const range = mean => ({ mean, p10: mean, median: mean, p90: mean });
  const qb = team.players.find(player => player.position === 'QB');
  qb.name = 'Joe Burrow'; qb.stats.passingYards = range(270); qb.stats.completions = range(22);
  const chase = team.players.find(player => player.position === 'WR');
  const higgins = { ...structuredClone(chase), id: '16', name: 'Tee Higgins' };
  chase.name = "Ja'Marr Chase"; team.players.push(higgins);
  const receiving = new Map([[chase.id, [100, 7]], [higgins.id, [85, 6]], ['15', [36, 3]], ['13', [20, 2]]]);
  for (const player of team.players) if (receiving.has(player.id)) {
    const [yards, catches] = receiving.get(player.id);
    player.stats.receivingYards = range(yards); player.stats.receptions = range(catches);
  }
  team.totals.passingYards = range(270); team.totals.receptions = range(22);
  team.totals.otherReceivingYards = range(29); team.totals.otherReceptions = range(4);
  const original = structuredClone(team), box = roundedSimulationBox(team);
  const yards = playerId => box.players[playerId].receivingYards;
  assert.equal(box.players[qb.id].passingYards, 270, 'Do not lower the QB to hide the gap');
  assert.equal(box.listed.receivingYards, 270);
  assert.equal(box.remainder.otherReceivingYards, 0);
  assert.equal(box.listed.receptions, 22);
  assert.equal(box.remainder.otherReceptions, 0);
  assert.equal(yards(chase.id), 112);
  assert.equal(yards(higgins.id), 95);
  assert.equal(yards('15'), 40);
  assert.equal(yards('13'), 23);
  assert.equal(yards(chase.id) - 100 + yards(higgins.id) - 85 + yards('15') - 36 + yards('13') - 20, 29);
  assert.deepEqual(team, original, 'Saved evidence/ranges must not be overwritten by derived box lines');
  const forecast = response([{ id: 'burrow', label: 'Burrow scenario', issue: null, home: team, away: team, quarterbacks: {}, tieProbability: 0 }]);
  const aligned = reconcileSimulationProjections([
    { market: 'player_reception_yds', unit: 'yards', estimate: 100, explanation: 'Player baseline' },
  ], forecast, team.id, chase.id)[0];
  assert.equal(aligned.estimate, yards(chase.id), 'Chat uses the same allocated line');
});

test('Receiving allocation respects zero-catch and unsupported targets, including older saved snapshots', () => {
  const f = fixture(), scenarios = simulateNFLGame(game, f.history, f.players, f.observations, 500), base = scenarios[0].home;
  for (const version of [legacyNFLSimulationVersion, previousNFLSimulationVersion, nflSimulationVersion]) {
    const team = structuredClone(base);
    const receiver = team.players.find(player => player.position === 'WR');
    receiver.stats.receptions = { mean: 0, p10: 0, median: 0, p90: 0 };
    const unavailable = { ...structuredClone(receiver), id: '17', name: 'Unavailable target', issue: 'Unavailable', stats: {} };
    team.players.push(unavailable);
    const saved = response(structuredClone(scenarios), { version });
    saved.scenarios[0].home = team;
    if (version === legacyNFLSimulationVersion) for (const scenario of saved.scenarios) for (const side of [scenario.home, scenario.away]) {
      for (const key of Object.keys(side.totals)) if (/Touchdowns/.test(key)) delete side.totals[key];
      for (const player of side.players) for (const key of Object.keys(player.stats)) if (/Touchdowns/.test(key)) delete player.stats[key];
    }
    const parsed = readNFLGameSimulation(saved, game.id, game.date, { home: '1', away: '2' });
    const box = roundedSimulationBox(parsed.scenarios[0].home);
    assert.equal(box.players[receiver.id].receivingYards, 0, version);
    assert.deepEqual(box.players[unavailable.id], {}, version);
    assert.equal(box.listed.receivingYards, box.players[team.players.find(player => player.position === 'QB').id].passingYards, version);
    assert.equal(box.remainder.otherReceivingYards, 0, version);
  }
  const zeroYards = structuredClone(base);
  for (const player of zeroYards.players) if (player.stats.receivingYards)
    player.stats.receivingYards = { mean: 0, p10: 0, median: 0, p90: 0 };
  zeroYards.totals.otherReceivingYards = structuredClone(zeroYards.totals.passingYards);
  const box = roundedSimulationBox(zeroYards);
  assert.equal(box.listed.receivingYards, Math.round(zeroYards.totals.passingYards.mean));
  assert.equal(box.remainder.otherReceivingYards, 0);
});
test('Legacy forecasts stay readable but never acquire fabricated TDs; v2 rejects missing TD distributions', () => {
  const f = fixture(), current = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const old = structuredClone(current); old.version = legacyNFLSimulationVersion;
  for (const scenario of old.scenarios) for (const team of [scenario.home, scenario.away]) {
    for (const key of Object.keys(team.totals)) if (/Touchdowns/.test(key)) delete team.totals[key];
    for (const player of team.players) for (const key of Object.keys(player.stats)) if (/Touchdowns/.test(key)) delete player.stats[key];
  }
  assert.equal(readNFLGameSimulation(old, game.id, game.date, { home: '1', away: '2' }).version, legacyNFLSimulationVersion);
  assert.equal(roundedSimulationBox(old.scenarios[0].home).players['11'].passingTouchdowns, undefined);
  assert.equal(roundedSimulationBox(old.scenarios[0].home).scoring, null);
  assert.equal(roundedSimulationBox(old.scenarios[0].home).totals.receivingTouchdowns, null);
  assert.throws(() => readNFLGameSimulation({ ...old, version: nflSimulationVersion }, game.id, game.date, { home: '1', away: '2' }), /invalid/);
});
test('Reported out players are excluded; insufficient QB/player/market evidence remains unavailable, not fake zeros', () => {
  const f = fixture({ injured: true, qbGames: 3 }), missing = simulateNFLGame(game, f.history, f.players, f.observations, 500);
  assert.ok(missing.every(row => row.home === null && /four/.test(row.issue)));
  const injured = fixture({ injured: true });
  injured.observations.set('13', injured.observations.get('13').slice(0, 3));
  const output = simulateNFLGame(game, injured.history, injured.players, injured.observations, 500)[0].home;
  assert.deepEqual(output.players.find(p => p.id === '14').stats, {});
  assert.match(output.players.find(p => p.id === '14').issue, /Excluded/);
  assert.deepEqual(output.players.find(p => p.id === '13').stats, {});
  const sparse = fixture();
  sparse.observations.get('13').forEach(row => { delete row.player.receptions; delete row.player.receivingYards; });
  const runner = simulateNFLGame(game, sparse.history, sparse.players, sparse.observations, 500)[0].home.players.find(p => p.id === '13');
  assert.ok(runner.stats.rushingYards); assert.equal(runner.stats.receptions, undefined);
});
test('Response validation rejects forged IDs, calibrated claims, partial histories, locked forecasts and invalid probabilities', () => {
  const f = fixture(), valid = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const parse = value => readNFLGameSimulation(value, game.id, game.date, { home: '1', away: '2' });
  for (const invalid of [{ ...valid, eventId: '99' }, { ...valid, calibrated: true }, { ...valid, history: { home: 99, away: 100, target: 100 } },
    { ...valid, forecastAt: game.date }, { ...valid, version: 'other-model' }]) assert.throws(() => parse(invalid), /invalid/);
  const probabilities = structuredClone(valid); probabilities.scenarios[0].home.winProbability = 1.1;
  assert.throws(() => parse(probabilities), /invalid/);
});
test('Backfill is bounded, persistent and resumeable; failed boxes cannot masquerade as 100-game coverage', async () => {
  const f = fixture(), references = side => f.history[side].map(box => ({ id: box.id, date: box.date, season: box.season, seasonType: box.seasonType,
    teamId: side === 'home' ? '1' : '2', opponentId: side === 'home' ? '3' : '4' }));
  const job = { version: nflSimulationVersion, createdAt: new Date(now).toISOString(), history: { home: references('home'), away: references('away') },
    rosterPlayers: f.players, players: null, injuries: [], warnings: [], logs: {} };
  const saved = new Map(), cache = { readMany: async keys => new Map(keys.filter(key => saved.has(key)).map(key => [key, saved.get(key)])), write: async (key, value) => saved.set(key, value) };
  const boxes = new Map([...f.history.home, ...f.history.away].map(box => [box.id, box]));
  let calls = 0;
  const get = async url => {
    const id = new URL(url).searchParams.get('event');
    if (!id) throw new Error('Player logs unavailable');
    calls++; return rawBox(boxes.get(id));
  };
  const first = await advanceSimulation(game, job, cache, get, now);
  assert.equal(first.status, 'ready'); assert.equal(first.evidenceMode, 'limited'); assert.equal(first.refreshing, true);
  assert.ok(first.scenarios[0].home.players.some(player => player.estimate));
  assert.equal(calls, 36); assert.equal(first.history.home + first.history.away, 36);
  const second = await advanceSimulation(game, job, cache, get, now);
  assert.equal(calls, 72); assert.equal(second.progress.completed, 72);
  const failing = await advanceSimulation(game, job, cache, async () => { throw new Error('Feed issue'); }, now);
  assert.equal(failing.status, 'ready'); assert.equal(failing.evidenceMode, 'limited'); assert.equal(failing.progress.completed, 72); assert.ok(failing.scenarios.length > 0);
  assert.ok(failing.warnings.some(warning => warning.includes('Feed issue')));
  assert.equal(saved.size, 72);
});
test('SQL requires leases, pre-kickoff immutable forecasts and service-role-only storage; warm cron is configured', () => {
  const sql = readFileSync(new URL('../supabase/nfl-game-simulations.sql', import.meta.url), 'utf8');
  assert.match(sql, /lease_token=target_token and lease_until>clock_timestamp/);
  assert.match(sql, /started <= recorded/); assert.match(sql, /saved\.event_start <= recorded/);
  assert.match(sql, /old\.event_start <= clock_timestamp/);
  assert.match(sql, /revoke all on public\.gamewire_simulation_jobs,public\.gamewire_game_forecasts from public,anon,authenticated/);
  assert.match(sql, /"action":"warm-simulations"/);
  assert.match(sql, /greatest\(0,4-count\(\*\)\)/);
  assert.match(sql, /limit available for update skip locked/);
  assert.match(sql, /pg_advisory_xact_lock\(hashtextextended\('nfl-simulation-dispatch'/);
  assert.match(sql, /gamewire-dispatch-nfl-simulations','\* \* \* \* \*'/);
  assert.match(sql, /interval '3 minutes'/);
  assert.match(sql, /least\(30,power\(2,least\(attempts,5\)\)/);
});
test('The simulation action validates account requests and checks the guest limit without a bearer token', async () => {
  const code = ts.transpileModule(readFileSync(new URL('../supabase/functions/gamewire-bot/index.ts', import.meta.url), 'utf8')
    .replace(/if \(import\.meta\.main\) Deno\.serve[^;]+;/, ''), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  let fetched = false;
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'registered', is_anonymous: false } } }) },
    rpc: async (name, args) => {
      assert.equal(name, 'gamewire_claim_guest_simulation');
      assert.equal(args.target_event, '90000');
      assert.equal(args.target_sport, 'NFL');
      assert.equal(args.reserve, false);
      return { data: false };
    },
  };
  const context = vm.createContext({ exports: {}, Response, Request, Error, console, require(name) {
    if (name.startsWith('npm:')) return { createClient: () => client };
    if (name.endsWith('/gamewaire.ts')) return { object: v => v && typeof v === 'object' ? v : {}, text: v => typeof v === 'string' ? v : '' };
    return {};
  } });
  vm.runInContext(code, context);
  const env = { get: name => ({ SUPABASE_URL: 'https://test', SUPABASE_ANON_KEY: 'test', SUPABASE_SERVICE_ROLE_KEY: 'test' })[name] };
  const send = async (body, headers = { Authorization: 'Bearer test' }) => context.exports.handleGamewireBot(
    new Request('https://test', { method: 'POST', headers, body: JSON.stringify(body) }), env, async () => { fetched = true; throw new Error('Unexpected fetch'); });
  assert.equal((await send({ action: 'simulation', eventId: '../other' })).status, 400);
  assert.equal((await send({ action: 'simulation', eventId: '90000' }, {})).status, 401);
  const guestId = 'c909450d-4865-4db4-b017-e4a309ec0594';
  assert.equal((await send({ action: 'directory', guestId }, {})).status, 401);
  const blocked = await send({ action: 'simulation', eventId: '90000', kickoff: '2026-12-20T18:00:00Z', homeTeamId: '1', awayTeamId: '2', guestId }, {});
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).code, 'guest_simulation_limit');
  assert.equal(fetched, false);
});

function backendFixture({ ready = false, locked = false, archiveFailure = false, startsDuringRun = false, missing = false, stale = false, kickoffMinutes = 1440 } = {}) {
  const f = fixture(), kickoff = new Date(Date.now() + kickoffMinutes * 60000).toISOString(), initial = response(simulateNFLGame(game, f.history, f.players, f.observations, 500), { kickoff, forecastAt: new Date().toISOString() });
  const refs = boxes => boxes.map(box => ({ id: box.id, date: box.date, season: box.season, seasonType: box.seasonType, teamId: box.teams[0].id, opponentId: box.teams[1].id }));
  const job = { version: nflSimulationVersion, createdAt: new Date().toISOString(), history: { home: refs(f.history.home), away: refs(f.history.away) },
    rosterPlayers: f.players, players: f.players, warnings: [], injuries: [], logs: {} };
  if (stale) initial.forecastAt = new Date(Date.now() - 15 * 60000).toISOString();
  const cache = new Map([...f.history.home, ...f.history.away].map(box => [`nfl:simulation:box:v3:${box.id}`, box]));
  for (const p of f.players) {
    const observations = f.observations.get(p.id), references = observations.map(row => {
      const own = { ...row.team, players: { [p.id]: row.player } }, box = { id: row.eventId, date: row.date, season: 2026, seasonType: 2, regulationOnly: true, teams: [own, side(row.opponentId, false)] };
      cache.set(`nfl:simulation:box:v3:${box.id}`, box);
      return { id: box.id, date: box.date, season: 2026, seasonType: 2, teamId: own.id, opponentId: row.opponentId };
    });
    job.logs[p.id] = { done: true, season: 2026, refs: references };
  }
  const calls = [], updates = [];
  const admin = {
    from(table) {
      let keys = [], update;
      const builder = {
        select: () => builder, eq: () => builder, gt: () => builder, lt: () => builder, not: () => builder, range: () => builder,
        order: () => builder, limit: () => builder, in: (_field, values) => { keys = values; return builder; },
        update: value => { update = value; return builder; },
        maybeSingle: async () => ({ data: table === 'gamewire_game_forecasts' ? ready ? { payload: initial, event_start: kickoff } : null
          : missing ? null : { payload: job, response: response([], { status: 'collecting', forecastAt: null, kickoff }), model_version: nflSimulationVersion }, error: null }),
        then: resolve => {
          if (update) updates.push(update);
          return Promise.resolve({ data: table === 'gamewire_bot_cache' ? keys.filter(key => cache.has(key)).map(key => ({ cache_key: key, payload: cache.get(key) }))
            : table === 'gamewire_game_forecasts' ? [] : [{ event_id: game.id }], error: null }).then(resolve);
        },
        upsert: async () => ({ error: null }),
      };
      return builder;
    },
    rpc: async (name, args) => { calls.push(name); return name === 'gamewire_claim_simulation' ? { data: !locked, error: null }
      : name !== 'gamewire_save_game_simulation' ? { data: null, error: null }
        : { data: { ...args.forecast.payload, forecastAt: new Date().toISOString() }, error: archiveFailure ? { message: 'Write failed' } : null }; },
  };
  let fetched = 0;
  const get = async () => {
    fetched++;
    const raw = rawBox(f.history.home[0]), competition = raw.header.competitions[0];
    raw.header.id = game.id; raw.header.season = { year: 2026, type: 2 }; competition.date = kickoff;
    competition.status.type = { state: startsDuringRun && fetched > 1 ? 'in' : 'pre', completed: false };
    competition.competitors = [game.home, game.away].map((team, i) => ({ homeAway: i ? 'away' : 'home', team: { ...team, displayName: team.name, abbreviation: team.abbr } }));
    return raw;
  };
  return { admin, get, calls, updates, job, kickoff, initial, get fetched() { return fetched; } };
}
test('Locked QB monitoring checks the game roster without refreshing historical evidence or recomputing scores', async () => {
  const api = backendFixture({ ready: true, kickoffMinutes: 15 });
  Object.assign(api.initial, simulationWithQBSelection(api.initial, api.initial.scenarios[0].id));
  api.initial.qbMatchup.lockedAt = new Date().toISOString();
  api.job.createdAt = new Date(Date.now() - 10 * 60000).toISOString();
  api.job.players.reverse();
  const original = api.admin.from;
  api.admin.from = table => {
    assert.notEqual(table, 'gamewire_bot_cache', 'A stable lock must not fetch historical evidence');
    return original(table);
  };
  const result = await runNFLGameSimulation(api.admin, game.id, api.get);
  assert.deepEqual(result.scenarios, api.initial.scenarios);
  assert.equal(result.qbMatchup.revision, 0);
  assert.equal(api.fetched, 2, 'Check the roster again before saving without regenerating the model');
  const nextRun = Date.parse(api.updates.find(update => update.response?.status === 'ready').next_run_at);
  assert.ok(nextRun > Date.now() + 55000 && nextRun <= Date.now() + 60000, 'Continue minute-based pregame confirmation checks');
});
test('Fresh and stale forecasts load from storage without feed requests, CPU work or quota; existing progress does not claim a lease', async () => {
  for (const stale of [false, true]) {
    const fresh = backendFixture({ ready: true, stale });
    const result = await loadNFLGameSimulation(fresh.admin, game.id, fresh.kickoff, { home: '1', away: '2' }, async () => { throw new Error('Must not charge a cached forecast'); });
    assert.equal(result.status, 'ready'); assert.equal(result.refreshing, stale);
    assert.equal(fresh.calls.length, 0); assert.equal(fresh.fetched, 0);
  }
  const locked = backendFixture({ locked: true });
  assert.equal((await loadNFLGameSimulation(locked.admin, game.id, locked.kickoff, { home: '1', away: '2' }, async () => { throw new Error('Must not charge existing work'); })).status, 'collecting');
  assert.deepEqual(locked.calls, []); assert.equal(locked.fetched, 0);
  assert.equal(await runNFLGameSimulation(locked.admin, game.id, locked.get), null);
  assert.deepEqual(locked.calls, ['gamewire_claim_simulation']); assert.equal(locked.fetched, 0);
});
test('Started games read original v4/v5 archives without jobs, quota, regeneration or live data', async () => {
  for (const version of ['nfl-joint-bootstrap-v4', nflSimulationVersion]) {
    const api = backendFixture({ ready: true });
    api.initial.version = version;
    api.initial.refreshing = true;
    const from = api.admin.from;
    api.admin.from = table => {
      assert.equal(table, 'gamewire_game_forecasts');
      return from(table);
    };
    const result = await loadNFLGameSimulation(api.admin, game.id, api.kickoff, { home: '1', away: '2' },
      async () => { throw new Error('Archived reads must not consume quota'); }, Date.parse(api.kickoff) + 1000);
    assert.equal(result.version, version);
    assert.equal(result.refreshing, false);
    assert.deepEqual(result.scenarios, api.initial.scenarios);
    assert.equal(result.forecastAt, api.initial.forecastAt);
    assert.deepEqual(api.calls, []);
    assert.equal(api.fetched, 0);
  }
});
test('Earlier and later pregame moves serve the matching original while a replacement is prepared', async () => {
  const saved = backendFixture({ ready: true });
  const now = Date.parse(saved.initial.forecastAt) + 1;
  const claim = async () => { throw new Error('No quota for an existing forecast'); };
  for (const shift of [-60000, 86400000]) {
    const kickoff = new Date(Date.parse(saved.kickoff) + shift).toISOString();
    const result = await loadNFLGameSimulation(saved.admin, game.id, kickoff, { home: '1', away: '2' }, claim, now);
    assert.equal(result.status, 'ready');
    assert.equal(result.kickoff, saved.kickoff);
    assert.equal(result.refreshing, true);
    await assert.rejects(loadNFLGameSimulation(saved.admin, game.id, kickoff, { home: '2', away: '1' }, claim, now), /mismatched forecast/);
  }
});
test('Started games never manufacture forecasts and rescheduled games retain the locked original', async () => {
  const missing = backendFixture();
  await assert.rejects(loadNFLGameSimulation(missing.admin, game.id, missing.kickoff, { home: '1', away: '2' },
    async () => { throw new Error('No quota'); }, Date.parse(missing.kickoff) + 1000), /No saved pregame simulation/);
  assert.deepEqual(missing.calls, []);
  const saved = backendFixture({ ready: true });
  const original = await loadNFLGameSimulation(saved.admin, game.id, new Date(Date.parse(saved.kickoff) + 86400000).toISOString(),
    { home: '1', away: '2' }, async () => { throw new Error('No quota'); }, Date.parse(saved.kickoff) + 1000);
  assert.equal(original.status, 'ready');
  assert.equal(original.kickoff, saved.kickoff);
  assert.equal(original.refreshing, false);
  saved.initial.forecastAt = saved.kickoff;
  await assert.rejects(loadNFLGameSimulation(saved.admin, game.id, saved.kickoff, { home: '1', away: '2' },
    async () => { throw new Error('No quota'); }, Date.parse(saved.kickoff) + 1000), /invalid or mismatched forecast/);
  assert.deepEqual(saved.calls, []);
});
test('Fresh provisional snapshots keep background-refresh status; legacy v2 TD snapshots remain readable', async () => {
  const api = backendFixture({ ready: true });
  api.initial.refreshing = true;
  const load = () => loadNFLGameSimulation(api.admin, game.id, api.kickoff, { home: '1', away: '2' }, async () => { throw new Error('No quota needed'); });
  assert.equal((await load()).refreshing, true);
  api.initial.version = 'nfl-joint-bootstrap-v2';
  delete api.initial.evidenceMode;
  assert.equal((await load()).version, 'nfl-joint-bootstrap-v2');
});
test('Archived team-only preparation remains eligible for minute-by-minute backfill', async () => {
  const api = backendFixture(), f = fixture();
  api.job.history = { home: scoreReferences(f.history.home.slice(0, 8)), away: scoreReferences(f.history.away.slice(0, 8)) };
  api.job.history.home.push({ ...api.job.history.home[0], id: '99001' });
  api.job.players = []; api.job.rosterPlayers = []; api.job.logs = {};
  const started = Date.now(), data = await runNFLGameSimulation(api.admin, game.id, api.get);
  assert.equal(data.status, 'ready'); assert.equal(data.evidenceMode, 'team-only'); assert.equal(data.refreshing, true);
  assert.ok(api.calls.includes('gamewire_save_game_simulation'));
  const update = api.updates.find(update => update.response);
  assert.equal(update.response.refreshing, true);
  assert.ok(Date.parse(update.next_run_at) >= started + 60000 && Date.parse(update.next_run_at) < Date.now() + 65000);
});
test('Background simulations archive learning diagnostics and neutral baselines even before sufficient results exist', async () => {
  const api = backendFixture();
  const data = await runNFLGameSimulation(api.admin, game.id, api.get);
  assert.equal(data.learning.version, 'simulation-walk-forward-v2');
  assert.ok(Object.values(data.learning.adjustments).every(adjustment => !adjustment.active && adjustment.adjustment === 1));
  assert.ok(data.learning.baselines.length > 0);
  assert.equal(readNFLGameSimulation(data, game.id, api.kickoff, { home: '1', away: '2' }).learning.version, 'simulation-walk-forward-v2');
  const invalid = structuredClone(data); invalid.learning.adjustments.score.adjustment = 2;
  assert.throws(() => readNFLGameSimulation(invalid, game.id, api.kickoff, { home: '1', away: '2' }), /invalid/i);
  const invalidPlayer = structuredClone(data);
  invalidPlayer.learning.baselines[0].teams[0].players[0].stats.passingYards = NaN;
  assert.throws(() => readNFLGameSimulation(invalidPlayer, game.id, api.kickoff, { home: '1', away: '2' }), /invalid/i);
  const invalidCorrection = structuredClone(data);
  invalidCorrection.learning.playerAdjustments['WR:unknown'] = data.learning.adjustments.score;
  assert.throws(() => readNFLGameSimulation(invalidCorrection, game.id, api.kickoff, { home: '1', away: '2' }), /invalid/i);
});
test('Missing results enqueue once with quota, not foreground backfill; denied requests cannot enqueue', async () => {
  const api = backendFixture({ missing: true });
  const result = await loadNFLGameSimulation(api.admin, game.id, api.kickoff, { home: '1', away: '2' }, async () => true);
  assert.equal(result.status, 'collecting'); assert.deepEqual(api.calls, ['gamewire_request_simulation']); assert.equal(api.fetched, 0);
  const denied = backendFixture({ missing: true });
  await assert.rejects(loadNFLGameSimulation(denied.admin, game.id, denied.kickoff, { home: '1', away: '2' }, async () => false), /limit/);
  assert.deepEqual(denied.calls, []);
});
test('Warm-up uses supported weekly ESPN scoreboards, validates metadata and filters to the next 14 days', async () => {
  const api = backendFixture({ ready: true }), calls = [], clock = Date.now();
  let eventIds;
  api.admin.rpc = async (name, args) => { assert.equal(name, 'gamewire_queue_simulations'); eventIds = args.games.map(row => row.event_id); return { error: null }; };
  const get = async url => {
    if (url.includes('/summary')) return api.get(url);
    calls.push(url);
    const query = new URL(url).searchParams, week = Number(query.get('week') || 9);
    const event = { id: week === 9 ? game.id : String(week), date: new Date(clock + (week === 9 ? 1 : week === 10 ? 8 : 15) * 86400000).toISOString(),
      competitions: [{ status: { type: { state: 'pre' } } }] };
    return { season: { year: 2026, type: 2 }, week: { number: week }, events: [event] };
  };
  const warmed = await warmNFLGameSimulations(api.admin, get, clock);
  assert.equal(warmed.queued, 2); assert.equal(api.fetched, 0);
  assert.deepEqual(eventIds, [game.id, '10']);
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(1).every(url => new URL(url).searchParams.get('dates') === '2026'));
  assert.ok(calls.every(url => !/dates=\d{8}-/.test(url)));
  await assert.rejects(warmNFLGameSimulations(api.admin, async url => {
    const board = await get(url);
    if (url.includes('week=10')) board.week.number = 9;
    return board;
  }, clock), /different NFL/);
});
test('Week discovery queues new weeks, regular-season/playoff boundaries and opening-week games during preseason', async () => {
  for (const [phase, currentWeek] of [[2, 10], [2, 18], [3, 1], [1, 4]]) {
    const queued = [], clock = Date.now();
    const admin = { rpc: async (name, args) => { assert.equal(name, 'gamewire_queue_simulations'); queued.push(...args.games); return { error: null }; } };
    await warmNFLGameSimulations(admin, async url => {
      const query = new URL(url).searchParams;
      const seasonType = Number(query.get('seasontype') || phase), week = Number(query.get('week') || currentWeek);
      return { season: { year: 2026, type: seasonType }, week: { number: week }, events: [{ id: String(seasonType * 100 + week),
        date: new Date(clock + 86400000).toISOString(), competitions: [{ status: { type: { state: 'pre' } } }] }] };
    }, clock);
    assert.ok(queued.length >= 3);
    assert.ok(queued.every(row => ['2', '3'].includes(row.event_id[0])));
    assert.ok(queued.some(row => row.event_id === (phase === 1 ? '201' : `${phase}${String(currentWeek).padStart(2, '0')}`)));
    if (phase === 2 && currentWeek === 18) assert.ok(queued.some(row => row.event_id === '301'));
  }
});
test('Background workers archive verified evidence; write/kickoff failures persist retry errors and release leases', async () => {
  const successful = backendFixture();
  const result = await runNFLGameSimulation(successful.admin, game.id, successful.get);
  assert.equal(result.status, 'ready'); assert.equal(result.history.home, 100);
  assert.ok(successful.calls.includes('gamewire_save_game_simulation'));
  assert.ok(successful.updates.some(update => update.response?.status === 'ready'));
  for (const [options, pattern] of [[{ archiveFailure: true }, /archive/], [{ startsDuringRun: true }, /upcoming/]]) {
    const api = backendFixture(options);
    await assert.rejects(runNFLGameSimulation(api.admin, game.id, api.get), pattern);
    assert.ok(api.calls.includes('gamewire_fail_simulation'));
    assert.ok(api.updates.some(update => update.lease_token === null));
    assert.ok(!api.updates.some(update => update.response?.status === 'ready'));
  }
});
test('Stale completed simulations refresh current-season player logs without restarting unfinished historical backfill', async () => {
  for (const status of ['ready', 'collecting', 'provisional', 'legacy']) {
    const api = backendFixture(), original = api.admin.from;
    api.job.createdAt = new Date(Date.now() - 6 * 60000).toISOString();
    api.job.logs['11'].season = 2020;
    if (status === 'legacy') api.job.version = previousNFLSimulationVersion;
    api.admin.from = table => {
      const builder = original(table);
      if (table === 'gamewire_simulation_jobs') builder.maybeSingle = async () => ({ data: { payload: api.job, response: {
        status: ['provisional', 'legacy'].includes(status) ? 'ready' : status, refreshing: status === 'provisional',
      } }, error: null });
      return builder;
    };
    let refreshed;
    const code = ts.transpileModule(readFileSync(new URL('../supabase/functions/_shared/nflSimulationBackend.ts', import.meta.url), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const context = vm.createContext({ exports: {}, crypto, Date, Error, console, require(name) {
      if (name.includes('nflSimulationMatchup')) return qbMatchup;
      if (name.includes('nflSimulationLearning')) return { loadSimulationLearning };
      if (name.includes('nflSimulationSources')) return {
        prepareSimulation: async () => ({ ...api.job, version: nflSimulationVersion, createdAt: new Date().toISOString(), logs: {} }),
        advanceSimulation: async (_game, job) => { refreshed = structuredClone(job.logs); return response([], { status: 'collecting', forecastAt: null, kickoff: api.kickoff }); },
      };
      if (name.endsWith('/nflSimulation.ts')) return { simulationGame, nflSimulationVersion, previousNFLSimulationVersion, readNFLGameSimulation };
      if (name.endsWith('/gamewaire.ts')) return { object: value => value && typeof value === 'object' ? value : {}, text: value => typeof value === 'string' ? value : '' };
      return {};
    } });
    vm.runInContext(code, context);
    await context.exports.runNFLGameSimulation(api.admin, game.id, api.get);
    assert.equal(refreshed['11'].done, !['ready', 'legacy'].includes(status));
    assert.equal(refreshed['11'].season, ['ready', 'legacy'].includes(status) ? 2026 : 2020);
    assert.equal(refreshed['11'].refs.length, 30);
  }
});
test('Feed-stalled partial backfills retain progress and increasing retry state instead of hammering the provider each minute', async () => {
  const api = backendFixture();
  const code = ts.transpileModule(readFileSync(new URL('../supabase/functions/_shared/nflSimulationBackend.ts', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const context = vm.createContext({ exports: {}, crypto, Date, Error, console: { error() {} }, require(name) {
    if (name.includes('nflSimulationMatchup')) return qbMatchup;
    if (name.includes('nflSimulationLearning')) return { loadSimulationLearning };
    if (name.includes('nflSimulationSources')) return { advanceSimulation: async () => response([], {
      status: 'collecting', forecastAt: null, kickoff: api.kickoff, stage: 'Team history',
      progress: { completed: 0, total: 200 }, history: { home: 0, away: 0, target: 100 }, warnings: ['10001: Feed issue'],
    }) };
    if (name.endsWith('/nflSimulation.ts')) return { simulationGame, nflSimulationVersion, readNFLGameSimulation };
    if (name.endsWith('/gamewaire.ts')) return { object: value => value && typeof value === 'object' ? value : {}, text: value => typeof value === 'string' ? value : '' };
    return {};
  } });
  vm.runInContext(code, context);
  const result = await context.exports.runNFLGameSimulation(api.admin, game.id, api.get);
  assert.equal(result.status, 'collecting');
  assert.ok(api.calls.includes('gamewire_fail_simulation'));
  const saved = api.updates.find(update => update.response);
  assert.equal(Object.hasOwn(saved, 'attempts'), false);
  assert.deepEqual([...saved.response.warnings], ['10001: Feed issue']);
  assert.ok(api.updates.some(update => update.lease_token === null));
});
function simulationWithQBSelection(data, scenarioId) {
  const scenario = data.scenarios.find(row => row.id === scenarioId);
  const [home, away] = scenarioId.split(':');
  return { ...data, qbMatchup: {
    scenarioId, home: { id: home, name: scenario.quarterbacks.home, confirmed: false, source: 'projected' },
    away: { id: away, name: scenario.quarterbacks.away, confirmed: false, source: 'projected' },
    checkedAt: new Date(now).toISOString(), lockAt: new Date(Date.parse(data.kickoff) - 30 * 60000).toISOString(),
    lockedAt: null, revision: 0,
  } };
}
function simulationMarkup(data, error = '', scenarioId = '', admin = false, teamId = game.away.id) {
  if (scenarioId) data = simulationWithQBSelection(data, scenarioId);
  const code = ts.transpileModule(readFileSync(new URL('../src/NFLGameSimulation.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const state = [data, data?.status === 'ready' ? data : null, error, 0, false, false, admin, teamId];
  let i = 0;
  const context = vm.createContext({ exports: {}, Date, console, require(name) {
    if (name === 'react') return { useState: () => [state[i++], () => {}], useEffect() {} };
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name.endsWith('/nflOriginalKickoff')) return { originalNFLKickoff: () => undefined };
    if (name === './useSimulationGraphicAccess') return { useSimulationGraphicAccess: () => ({ allowed: admin, error: '' }) };
    if (name === './GamewaireResultsDownload') return { ResultsGraphicDownload: props => jsxRuntime.jsx('button', { children: props.label }) };
    if (name === './TeamAbbrMark') return { default: () => null };
    if (name === './SimulationParlayBuilder') return { default: () => null };
    if (name === './MyGamePlan') return { SaveResearchButton: () => jsxRuntime.jsx('button', { children: 'Save to My Game Plan' }) };
    if (name.includes('nflSimulation')) return { selectedSimulationScenario, projectedSimulationScore, roundedSimulationBox, legacyNFLSimulationVersion };
    return {};
  } });
  vm.runInContext(code, context);
  return renderToStaticMarkup(jsxRuntime.jsx(context.exports.default, { game: { ...game, eventId: game.id } }));
}
test('Simulation UI renders one automatic QB matchup, ranges, transfer coverage, errors and retained forecasts without photos', () => {
  const f = fixture(), data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const html = simulationMarkup(data, 'Feed issue', '', true);
  assert.match(html, /Archived projected QB matchup/); assert.doesNotMatch(html, /<select/);
  assert.match(html, /Includes prior teams/); assert.match(html, /10th/);
  assert.match(html, /Saved projections remain available/); assert.match(html, /Feed issue/);
  assert.match(html, /overtime was not separately simulated in this archived model/); assert.doesNotMatch(html, /<img/);
  assert.match(html, /role="region"/); assert.match(html, /scope="col"/);
  assert.match(html, /class="wire-box-title">Projected Box Score/);
  const tables = html.match(/<table class="wire-projected-table"[^>]*>[\s\S]*?<\/table>/g);
  assert.equal(tables.length, 3);
  assert.ok(tables.every(table => !/Expected|10th|verified games/.test(table)));
  for (const match of html.matchAll(/<td><b>([^<]+)<\/b><\/td>/g)) assert.match(match[1], /^\d+$/);
  assert.match(html, /PASS TD/); assert.match(html, /REC TD/); assert.match(html, /RUSH TD/);
  const qbHeader = html.match(/<h4>Quarterbacks<\/h4>[\s\S]*?<thead>([\s\S]*?)<\/thead>/)[1];
  assert.ok(qbHeader.indexOf('PASS YDS') < qbHeader.indexOf('RUSH YDS'));
  assert.ok(qbHeader.indexOf('RUSH YDS') < qbHeader.indexOf('CMP'), 'QB rushing is prominent before secondary passing counts');
  assert.equal((html.match(/projected team totals and score accounting/g) ?? []).length, 1);
  const accounting = html.match(/<details class="nfl-simulation-accounting"[\s\S]*?<\/details>/g);
  assert.equal(accounting.length, 1);
  assert.ok(accounting.every(section => !/<details[^>]* open/.test(section)));
  assert.ok(accounting.every(section => /WR\/TE\/RB receiving/.test(section) && /other points/.test(section) && /Passing and receiving TDs count once/.test(section)));
  const unavailable = response([{ id: 'missing', label: 'Missing QB', quarterbacks: { home: 'Unknown', away: 'Unknown' }, home: null, away: null, issue: 'Insufficient evidence', tieProbability: null }], { status: 'unavailable' });
  assert.match(simulationMarkup(unavailable, '', '', true), /automatically prepares the upcoming NFL week/);
  assert.doesNotMatch(simulationMarkup(unavailable), /role="alert"/);
  assert.match(simulationMarkup(data, '', data.scenarios[1].id, true), /Backup 2/);
  const publicHtml = simulationMarkup(data, 'Feed issue');
  assert.doesNotMatch(publicHtml, /Download game graphic|Download Instagram graphic/);
  assert.match(html, /Download game graphic/); assert.match(html, /Download Instagram graphic/);
  assert.doesNotMatch(publicHtml, /Feed issue|Admin:|player evidence|verified games|Limited evidence|Coverage:/);
  assert.doesNotMatch(publicHtml, /nfl-simulation-scenario|<select/);
  assert.ok(html.indexOf('Admin:') > html.lastIndexOf('</table>'));
});
test('Projected receiver names open game logs and rows sort by displayed catches then receiving yards', () => {
  const f = fixture(), data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const team = data.scenarios[0].away, receiver = team.players.find(player => player.position === 'WR');
  const range = mean => ({ mean, p10: mean, median: mean, p90: mean });
  const extra = (id, name, catches, yards) => ({ ...structuredClone(receiver), id, name,
    stats: { ...structuredClone(receiver.stats), receptions: range(catches), receivingYards: range(yards) } });
  team.players.push(extra('991', 'Highest catches', 14, 150), extra('992', 'Low catches', 1, 10),
    extra('993', 'More tie yards', 5, 95), extra('994', 'Fewer tie yards', 5, 40),
    { ...structuredClone(receiver), id: '995', name: 'Unavailable receiver', issue: 'Unavailable', stats: {} });
  const originalOrder = team.players.map(player => player.id);
  const box = roundedSimulationBox(team);
  const expected = team.players.filter(player => ['WR', 'TE', 'RB'].includes(player.position)).sort((a, b) =>
    (box.players[b.id].receptions ?? -1) - (box.players[a.id].receptions ?? -1)
    || (box.players[b.id].receivingYards ?? -1) - (box.players[a.id].receivingYards ?? -1)
    || a.name.localeCompare(b.name)).map(player => player.name);
  const html = simulationMarkup(data);
  const body = html.match(/<h4>Receiving<\/h4>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/)[1];
  const names = [...body.matchAll(/class="nfl-simulation-player-link"[^>]*>([^<]+)<\/button>/g)].map(match => match[1]);
  assert.deepEqual(names, expected);
  assert.equal(names[0], 'Highest catches');
  assert.equal(names.at(-1), 'Unavailable receiver');
  assert.ok(names.indexOf('More tie yards') < names.indexOf('Fewer tie yards'));
  assert.deepEqual(team.players.map(player => player.id), originalOrder);
  const css = readFileSync(new URL('../src/sports-theme.css', import.meta.url), 'utf8');
  assert.match(css, /\.nfl-simulation tbody th\[scope="row"\] > b, \.nfl-simulation td b \{ color: #fff; \}/);
  assert.match(body, /aria-label="View Highest catches game log" aria-expanded="false"/);
});

test('Simulation graphic uses reconciled box values, usage-ranked players and both teams without modifying the forecast', async () => {
  const { simulationPreview } = await import('../src/services/simulationPreview.ts');
  const f = fixture(), evidence = {
    home: f.history.home.flatMap(box => box.overtimeDrives).filter(row => row.teamId === game.home.id),
    away: f.history.away.flatMap(box => box.overtimeDrives).filter(row => row.teamId === game.away.id),
  }, data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500, undefined, evidence));
  const scenario = data.scenarios[0], before = JSON.stringify(scenario), drawn = [], positions = [];
  const code = ts.transpileModule(readFileSync(new URL('../src/services/nflSimulationGraphic.ts', import.meta.url), 'utf8').replace('import.meta.env.BASE_URL', "'/'"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const stops = [], roundedCards = [], shadows = [], turfCircles = [], translations = [], fieldTransforms = [];
  const gradient = { addColorStop: (_, color) => stops.push(color) };
  const ctx = { createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    roundRect: (...args) => roundedCards.push(args), scale() {}, translate: (...args) => translations.push(args), ellipse: (...args) => turfCircles.push(args), save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {}, clip() {},
    fillRect() {}, strokeRect() {}, drawImage(image) { if (canvas.height === 1350) previewImages.push(image.url); }, transform: (...args) => fieldTransforms.push(args),
    measureText: value => ({ width: String(value).length * 9 }),
    fillText: (value, x, y) => { assert.ok(x >= 0 && x < 1600 && y > 0 && y < (canvas.height === 1350 ? 2000 : 1000)); drawn.push(value); positions.push({ value, x, y }); } };
  const canvas = { width: 0, height: 0, getContext: () => ctx, toBlob: callback => callback(new Blob(['png'])) };
  Object.defineProperty(ctx, 'shadowBlur', { set: value => shadows.push(value) });
  class Image { set src(value) { this.url = value; if (value) queueMicrotask(() => this.onload()); } }
  const context = vm.createContext({ exports: {}, Intl, Date, Error, Image, setTimeout, clearTimeout, document: { createElement: () => canvas }, require(name) {
    if (name === './simulationPreview') return { simulationPreview };
    if (name === './parlayGraphicImage') return { loadGraphicImage: async url => ({ url }) };
    if (name.includes('nflSimulation')) return { projectedSimulationScore, roundedSimulationBox };
    if (name.includes('TeamAbbrMark')) return {
      teamMarkAbbr: abbr => (abbr ?? '').trim().toUpperCase().slice(0, 4) || '\u2014',
      teamMarkColor: color => /^[0-9a-f]{6}$/i.test((color ?? '').replace(/^#/, '')) ? `#${color.replace(/^#/, '')}` : '#8ba2c3',
    };
    if (name.includes('gamewaireResultsGraphic')) return { loadGamewireGraphicAssets: async () => ({ naturalWidth: 100, naturalHeight: 100 }) };
    throw new Error(name);
  } });
  vm.runInContext(code, context);
  const { simulationGraphicTeam, renderSimulationGraphic } = context.exports;
  for (const team of [scenario.away, scenario.home]) {
    const model = simulationGraphicTeam(team), box = roundedSimulationBox(team);
    assert.equal(model.quarterback.position, 'QB');
    assert.equal(model.runningBack.position, 'RB');
    assert.equal(model.receivers.length, 2);
    assert.ok(box.players[model.receivers[0].id].receptions >= box.players[model.receivers[1].id].receptions);
    assert.deepEqual(model.box, box);
  }
  await renderSimulationGraphic(scenario, game.date, { away: '#fb4f14', home: '241773' });
  assert.ok(stops.includes('#fb4f14')); assert.ok(stops.includes('#241773'));
  assert.ok(stops.includes('#fb4f1435')); assert.ok(stops.includes('#24177335'));
  assert.ok(stops.includes('#fb4f14d9')); assert.ok(stops.includes('#241773d9'));
  assert.ok(drawn.includes(scenario.away.abbr)); assert.ok(drawn.includes(scenario.home.abbr));
  assert.ok(!stops.includes('#39bcff'));
  assert.equal(canvas.width, 1600); assert.equal(canvas.height, 1000);
  const assertRunningBackRow = () => {
    const qbY = positions.find(row => row.value === 'PASS YDS').y;
    const qbLabels = positions.filter(row => row.y === qbY && ['CMP', 'ATT', 'PASS YDS', 'PASS TD', 'RUSH YDS'].includes(row.value));
    assert.equal(qbLabels.length, 10);
    assert.equal(new Set(qbLabels.map(row => row.y)).size, 1);
    for (const teamX of [40, 830]) {
      const columns = qbLabels.filter(row => row.x >= teamX && row.x < teamX + 730);
      assert.equal(columns.length, 5);
      assert.ok(columns.every((column, i) => i === 0 || column.x > columns[i - 1].x));
    }
    const rbRows = positions.filter(row => row.y !== qbY && row.value === 'RUSH YDS');
    const rbCounts = [scenario.away, scenario.home].map(team => simulationGraphicTeam(team).runningBacks.length);
    assert.equal(rbRows.length, rbCounts[0] + rbCounts[1], 'Only supported running-back rows are drawn');
    assert.equal(new Set(rbRows.map(row => row.y)).size, Math.max(...rbCounts));
    for (const [index, teamX] of [40, 830].entries()) for (const y of [...new Set(rbRows.map(row => row.y))].slice(0, rbCounts[index])) {
      const columns = positions.filter(row => row.y === y && row.x >= teamX && row.x < teamX + 730
        && ['ATT', 'RUSH YDS', 'TD'].includes(row.value));
      assert.equal(columns.length, 3);
      assert.ok(columns[0].x < columns[1].x && columns[1].x < columns[2].x);
    }
    assert.equal(drawn.filter(value => value === 'REC YDS').length, 4, 'Receiving yards only appear for the four receiving players');
    for (const [index, team] of [scenario.away, scenario.home].entries()) {
      const model = simulationGraphicTeam(team), label = qbLabels.filter(row => row.value === 'RUSH YDS')[index];
      assert.ok(positions.some(row => row.x === label.x && row.y === label.y + (canvas.height === 1350 ? 54 : 36)
        && row.value === String(model.box.players[model.quarterback.id].rushingYards)), 'QB rushing uses the published reconciled forecast');
    }
  };
  assertRunningBackRow();
  assert.equal(roundedCards.length, 2, 'Landscape keeps its angled panels and rounded team badges');
  assert.deepEqual(turfCircles.map(row => row.slice(0, 4)), [[800, 690, 70, 70], [800, 690, 76, 76]],
    'Midfield badge and outline share the exact center and circular geometry');
  assert.ok(translations.some(([x, y]) => x === 0 && y === 270.5), 'Perspective puts midfield at canvas center x=800, y=650');
  const fieldNumbers = positions.filter(row => row.y === 577 || row.y === 765);
  for (const y of [577, 765]) assert.deepEqual(fieldNumbers.filter(row => row.y === y).map(row => row.value),
    ['10', '20', '30', '40', '50', '40', '30', '20', '10'], 'Field numbers are correct and symmetric, not generated text');
  assert.equal(fieldTransforms.length, 18);
  for (const [index, [a, b, c, d, e, f]] of fieldTransforms.entries()) {
    const far = index % 2 === 0, x = far ? 548 + Math.floor(index / 2) * 63 : 200 + Math.floor(index / 2) * 150;
    const y = far ? 577 : 765;
    assert.equal(a, far ? -1 : 1, 'Far-side numbers face the opposite sideline');
    assert.equal(d, far ? -.38 : .46, 'Both rows lie flat in the field perspective');
    assert.ok(Math.abs(a * x + c * y + e - x) < 1e-8);
    assert.ok(Math.abs(b * x + d * y + f - y) < 1e-8, 'Perspective preserves each yard-number anchor');
  }
  const landscapeText = [...drawn]; drawn.length = 0; positions.length = 0; roundedCards.length = 0; shadows.length = 0; stops.length = 0;
  const previewImages = [];
  await renderSimulationGraphic(scenario, game.date, { away: '#fb4f14', home: '#241773' }, 'instagram');
  assert.deepEqual(previewImages, ['/nfl-preview.png', ...[scenario.away, scenario.home].map(team =>
    `https://a.espncdn.com/i/teamlogos/nfl/500/${team.abbr.toLowerCase()}.png`)]);
  assert.ok(!drawn.includes(scenario.away.abbr) && !drawn.includes(scenario.home.abbr));
  assert.equal(canvas.width, 1080); assert.equal(canvas.height, 1350);
  assert.equal(roundedCards.length, 0, 'The supplied template already contains all panels');
  const scores = projectedSimulationScore(scenario);
  for (const [index, team] of [scenario.away, scenario.home].entries()) {
    const score = index ? scores.home : scores.away;
    assert.ok(positions.some(row => row.x === (index ? 692 : 430) && row.value === String(score)));
    const model = simulationGraphicTeam(team, score);
    for (const player of [model.quarterback, ...model.runningBacks, ...model.receivers]) {
      assert.ok(positions.some(row => row.value.startsWith(player.name) && (row.x > 561) === Boolean(index)));
    }
  }
  assert.equal(landscapeText[0], scenario.home.abbr, 'Landscape stadium adds an abbreviation-only midfield mark');
  assert.ok(drawn.includes(scenario.away.name)); assert.ok(drawn.includes(scenario.home.name));
  assert.ok(positions.some(row => row.value.endsWith(' ET') && row.y === 1243));
  assert.equal(JSON.stringify(scenario), before);
  assert.equal(simulationGraphicTeam({ ...scenario.away, players: [], totals: null }).quarterback, undefined);
  for (const format of ['landscape', 'instagram']) {
    const copy = structuredClone(scenario), qb = simulationGraphicTeam(copy.away).quarterback;
    qb.estimate = { method: 'team-position-average-v1', games: 8 };
    drawn.length = 0;
    await renderSimulationGraphic(copy, game.date, {}, format);
    assert.ok(drawn.includes(`${qb.name} [team avg]`), 'Exported estimates retain their provenance');
  }
  for (const format of ['landscape', 'instagram']) {
    const copy = structuredClone(scenario);
    copy.away.players = [];
    copy.away.totals = null;
    drawn.length = 0;
    await renderSimulationGraphic(copy, game.date, {}, format);
    assert.ok(!drawn.includes('Projection unavailable'), 'Missing players never produce placeholder rows');
    const qbLabel = format === 'instagram' ? 'RUSH YDS' : 'QUARTERBACK';
    assert.equal(drawn.filter(value => value === qbLabel).length, 1, 'Only the supported QB is drawn');
  }
  for (const format of ['landscape', 'instagram']) for (const missing of [false, true]) {
    const copy = structuredClone(scenario), qb = simulationGraphicTeam(copy.away).quarterback;
    if (missing) delete qb.stats.rushingYards;
    else {
      qb.stats.rushingYards = { mean: 0, p10: 0, median: 0, p90: 0 };
      qb.stats.rushingAttempts = { mean: 0, p10: 0, median: 0, p90: 0 };
      qb.stats.rushingTouchdowns = { mean: 0, p10: 0, median: 0, p90: 0 };
    }
    positions.length = 0;
    await renderSimulationGraphic(copy, game.date, {}, format);
    const label = positions.find(row => row.value === 'RUSH YDS');
    assert.ok(positions.some(row => row.x === label.x && row.y === label.y + (format === 'instagram' ? 26 : 36)
      && row.value === (missing ? '\u2014' : '0')), 'Missing QB rush yards stay unavailable; a supported zero stays zero');
  }
  const tied = overtimeProjectionFixture();
  const final = modelProjectedOvertime(tied.scenario, archivedProjectionOvertimeEvidence(tied.boxes, tied.scenario, new Date(now).toISOString()), 'fixture');
  await renderSimulationGraphic(final, game.date);
  assert.ok(drawn.includes('PROJECTED F/OT'));
  await assert.rejects(renderSimulationGraphic(tied.scenario, game.date), /No tied final or invented winner/);
  await assert.rejects(renderSimulationGraphic({ ...scenario, home: null }, game.date), /available simulation/);
  canvas.toBlob = callback => callback(null);
  await assert.rejects(renderSimulationGraphic(scenario, game.date), /export the PNG/);
});

function panelRuntime(load, supabase, cached = null) {
  const code = ts.transpileModule(readFileSync(new URL('../src/NFLGameSimulation.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const state = [], effects = [], timers = new Map(), listeners = new Map();
  let slot = 0, timerId = 0;
  const context = vm.createContext({ exports: {}, AbortController, Date, Error, console: { error() {} }, window: {
    setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; }, clearTimeout: id => timers.delete(id),
    addEventListener: (event, listener) => listeners.set(event, listener), removeEventListener: event => listeners.delete(event),
  }, require(name) {
    if (name === 'react') return {
      useState(initial) { const index = slot++; if (!(index in state)) state[index] = initial; return [state[index], value => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; },
      useEffect: effect => effects.push(effect),
    };
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name.endsWith('/nflOriginalKickoff')) return { originalNFLKickoff: () => undefined };
    if (name.includes('supabaseClient')) return { supabase };
    if (name.includes('useSimulationGraphicAccess')) return { useSimulationGraphicAccess: () => ({ allowed: false, error: '' }) };
    if (name.includes('nflSimulation')) return { selectedSimulationScenario, projectedSimulationScore, roundedSimulationBox, legacyNFLSimulationVersion };
    return { loadGameSimulation: load, readSavedGameSimulation: async () => cached };
  } });
  vm.runInContext(code, context);
  const render = () => { slot = 0; effects.length = 0; return context.exports.default({ game: { ...game, eventId: game.id } }); };
  render();
  return { state, effects, timers, listeners, render };
}
test('Simulation detail restores a saved device forecast without waiting for a stalled network request', async () => {
  const f = fixture(), forecast = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const panel = panelRuntime(() => new Promise(() => {}), null, forecast);
  const stop = panel.effects[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(panel.state[1], forecast);
  assert.doesNotMatch(JSON.stringify(panel.render()), /Loading the saved GamewAIre simulation/);
  stop();
  assert.equal(panel.timers.size, 0);
});
test('Simulation team buttons retain the visible team across provider-selected QB revisions and refreshes without a chooser', () => {
  const f = fixture(), data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const runtime = panelRuntime(async () => data);
  runtime.state[0] = data; runtime.state[1] = data;
  const nodes = node => !node || typeof node !== 'object' ? [] : Array.isArray(node)
    ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
  const render = () => nodes(runtime.render());
  const boxes = tree => tree.filter(node => node.props?.team);
  let tree = render();
  assert.equal(boxes(tree).length, 1);
  assert.equal(boxes(tree)[0].props.team.id, game.away.id);
  const buttons = tree.filter(node => node.type === 'button' && typeof node.props['aria-pressed'] === 'boolean');
  assert.deepEqual(buttons.map(node => node.props['aria-pressed']), [true, false]);
  buttons[1].props.onClick(); tree = render();
  assert.equal(boxes(tree).length, 1);
  assert.equal(boxes(tree)[0].props.team.id, game.home.id);
  assert.ok(!tree.some(node => node.type === 'select'));
  runtime.state[1] = simulationWithQBSelection(data, data.scenarios[1].id);
  tree = render();
  assert.equal(boxes(tree)[0].props.team, data.scenarios[1].home);
  runtime.state[1] = structuredClone(data); tree = render();
  assert.equal(boxes(tree)[0].props.team.id, game.home.id);
  const html = simulationMarkup(data, '', '', false, game.home.id);
  assert.match(html, /aria-label="Home Team projected box score"/);
  assert.doesNotMatch(html, /aria-label="Away Team passing projections"/);
  assert.doesNotMatch(html, /aria-label="Projected final score"|simulated tie chance/);
});
test('Runtime refresh errors retain the last verified forecast, while leaving aborts stale requests and polling', async () => {
  const f = fixture(), data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  let fail = false;
  const runtime = panelRuntime(async () => { if (fail) throw new Error('Offline feed'); return data; });
  const stopClock = runtime.effects[0](), stop = runtime.effects[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.state[1], data);
  fail = true; stop(); runtime.render();
  const stopRetry = runtime.effects[1]();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.state[1], data); assert.match(runtime.state[2], /Offline feed/);
  stopRetry(); stopClock();
  let resolveRequest, signal;
  const delayed = panelRuntime((_game, s) => { signal = s; return new Promise(resolve => { resolveRequest = resolve; }); });
  const stopDelayedClock = delayed.effects[0](), stopDelayed = delayed.effects[1]();
  stopDelayed(); stopDelayedClock(); resolveRequest(data);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(signal.aborted, true); assert.equal(delayed.state[1], null); assert.equal(delayed.timers.size, 0);
});
test('Offline retries back off to five minutes and reconnect resumes automatically without clearing the draft forecast', async () => {
  const f = fixture(), data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  let fail = true;
  const runtime = panelRuntime(async () => { if (fail) throw new Error('Offline'); return data; });
  const stopClock = runtime.effects[0](), stop = runtime.effects[1]();
  await new Promise(resolve => setImmediate(resolve));
  for (const expected of [15000, 30000, 60000, 120000, 240000, 300000, 300000]) {
    const [id, timer] = [...runtime.timers].find(([, timer]) => timer.delay <= 300000);
    assert.equal(timer.delay, expected); runtime.timers.delete(id); timer.fn();
    await new Promise(resolve => setImmediate(resolve));
  }
  fail = false; runtime.listeners.get('online')();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.state[1], data); assert.equal(runtime.state[2], '');
  stop(); stopClock(); assert.equal(runtime.timers.size, 0); assert.equal(runtime.listeners.size, 0);
});
test('Team-only UI shows scores without fabricated box scores, QB assumptions or blocking alerts', () => {
  const f = fixture(), history = { home: scoreReferences(f.history.home.slice(0, 8)), away: scoreReferences(f.history.away.slice(0, 8)) };
  const data = response([simulateNFLTeamScore(game, history, 500)], { evidenceMode: 'team-only', history: { home: 8, away: 8, target: 100 } });
  const html = simulationMarkup(data);
  assert.match(html, /Verified score history/); assert.match(html, /No missing player production is filled with zeros/);
  assert.doesNotMatch(html, /<table|Quarterback scenario|nfl-simulation-accounting|role="alert"/);
  assert.match(simulationMarkup(data, '', '', true), /8 home-team \/ 8 away-team/);
});

test('Player observations retain up to 100 cross-team appearances, not 30', () => {
  const f = fixture({ qbGames: 110 }), player = f.players[0];
  const rows = f.observations.get(player.id), refs = rows.map(row => ({
    id: row.eventId, date: row.date, season: 2026, seasonType: 2, teamId: row.teamId, opponentId: row.opponentId,
  }));
  const boxes = new Map(rows.map(row => [row.eventId, {
    id: row.eventId, date: row.date, season: 2026, seasonType: 2,
    teams: [{ ...row.team, players: { [player.id]: row.player } }, side(row.opponentId, false)],
  }]));
  const observations = simulationObservations(player, refs, boxes, now);
  assert.equal(observations.length, 100);
  assert.equal(observations[0].eventId, rows[0].eventId);
  const scenarios = simulateNFLGame(game, f.history, f.players,
    new Map([...f.observations].map(([id, rows]) => [id, id === player.id ? observations : rows.slice(0, 100)])), 500);
  const parsed = readNFLGameSimulation(response(scenarios), game.id, game.date, { home: '1', away: '2' });
  assert.equal(parsed.scenarios[0].home.players.find(row => row.id === player.id).games, 100);
});

test('Background collection continues to older career seasons after 30 player references', async () => {
  const f = fixture(), player = f.players[0];
  const refs = side => f.history[side].map(box => ({ id: box.id, date: box.date, season: box.season, seasonType: box.seasonType,
    teamId: box.teams[0].id, opponentId: box.teams[1].id }));
  const state = { season: 2026, refs: refs('home').slice(0, 30), done: false };
  const job = { version: nflSimulationVersion, createdAt: new Date(now).toISOString(), history: { home: refs('home'), away: refs('away') },
    rosterPlayers: [player], players: [player], injuries: [], warnings: [], logs: { [player.id]: state } };
  const values = new Map([...f.history.home, ...f.history.away].map(box => [`nfl:simulation:box:v3:${box.id}`, simulationBox(rawBox(box), box.id, now)]));
  const extra = { ...f.history.home[1], id: '901000', date: new Date(now - 86400000).toISOString(), season: 2026, seasonType: 2 };
  values.set(`nfl:simulation:box:v3:${extra.id}`, simulationBox(rawBox(extra), extra.id, now));
  const logs = { filters: [{ name: 'season', value: '2026', options: [{ value: '2026' }, { value: '2025' }] }],
    names: ['passingAttempts'], events: { [extra.id]: { gameDate: extra.date, team: { id: '1' }, opponent: { id: '3' } } },
    seasonTypes: [{ displayName: '2026 Regular Season', categories: [{ events: [{ eventId: extra.id, stats: ['35'] }] }] }] };
  await advanceSimulation(game, job, simulationCache(values), async url => {
    assert.match(url, /gamelog\?season=2026/);
    return logs;
  }, now);
  assert.equal(state.refs.length, 31);
  assert.equal(state.done, false, '30 appearances must not prematurely finish the career backfill');
  assert.equal(state.season, 2025);
});

test('Current-season hot receiving form increases production without unrelated sparse rushing evidence labels', () => {
  const baseline = fixture(), hot = fixture();
  const rows = hot.observations.get('14');
  rows.forEach((row, index) => {
    if (index < 5) row.player.receivingYards = 180;
    if (index < 4) Object.assign(row.player, { rushingAttempts: 1, rushingYards: 3, rushingTouchdowns: 0 });
  });
  const baseTeam = simulateNFLGame(game, baseline.history, baseline.players, baseline.observations, 1000)[0].home;
  const hotTeam = simulateNFLGame(game, hot.history, hot.players, hot.observations, 1000)[0].home;
  const baseReceiver = baseTeam.players.find(player => player.id === '14'), hotReceiver = hotTeam.players.find(player => player.id === '14');
  assert.ok(hotReceiver.stats.receivingYards.mean > baseReceiver.stats.receivingYards.mean + 10);
  assert.equal(hotReceiver.limited, false, 'WR rushing appearances are not part of the modeled receiving evidence');
  const weights = simulationPlayerWeights(rows, 2026, '2');
  assert.ok(weights[0] > weights[10]);
  assert.ok(weights.at(-1) > 0, 'Older verified career history still contributes');
  assert.ok(weights.slice(0, 5).reduce((a, b) => a + b) > weights.slice(5, 10).reduce((a, b) => a + b));
});

test('NFL moneylines align to the rounded default simulated winner; ties, missing games and wrong identities are suppressed', () => {
  const f = fixture(), data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  data.scenarios[0].home.score.mean = 24.4; data.scenarios[0].away.score.mean = 20.4;
  const quote = { sport: 'NFL', market: 'h2h', start: game.date, home: game.home.name, away: game.away.name, subject: game.home.name };
  assert.equal(simulationAllowsMoneyline(quote, data), true);
  assert.equal(simulationAllowsMoneyline({ ...quote, subject: game.away.name }, data), false);
  assert.equal(simulationAllowsMoneyline(quote, undefined), false);
  assert.equal(simulationAllowsMoneyline({ ...quote, home: 'Another team' }, data), false);
  assert.equal(simulationAllowsMoneyline({ ...quote, start: '2026-11-16T18:00:00Z' }, data), false);
  assert.equal(simulationAllowsMoneyline({ ...quote, sport: 'NBA' }, undefined), true);
  assert.equal(simulationAllowsMoneyline({ ...quote, market: 'spreads' }, data), true);
  data.scenarios[0].away.score.mean = 24.3;
  assert.equal(simulationAllowsMoneyline(quote, data), false, 'Displayed tied scores do not authorize a winner pick');
});

test('Chat projections and archived player forecasts reconcile to game lines after independent settled-result learning', async () => {
  const f = fixture(), data = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const original = { market: 'player_reception_yds', label: 'Receiving yards', estimate: 80, unit: 'yards', yards: 80,
    explanation: 'Independent player calculation.', evidence: { observations: Array.from({ length: 10 }, (_, i) => ({ eventId: String(i), date: date(i), value: 60 + i, opportunity: 6 })) } };
  const expected = roundedSimulationBox(data.scenarios[0].home).players['14'].receivingYards;
  const aligned = reconcileSimulationProjections([original], data, '1', '14')[0];
  assert.equal(aligned.estimate, expected); assert.equal(aligned.yards, expected);
  assert.equal(aligned.simulation.originalEstimate, 80);
  assert.equal(aligned.distribution.expected, expected);
  assert.equal(reconcileSimulationProjections([original], data, '2', '14')[0], original);
  const report = { matchup: { eventId: game.id, start: game.date, state: 'pre', opponent: 'Away Team' },
    eligibleForGuidance: true, week: 10, season: 2026, format: 'ppr', player: { id: '14', teamId: '1', position: 'WR' }, projections: [original] };
  let archived;
  const query = new Proxy({}, { get: (_target, key) => key === 'then' ? resolve => resolve({ data: [], error: null }) : () => query });
  const admin = { from: () => query, rpc: async (_name, input) => { archived = input.forecast; return { data: true, error: null }; } };
  await archivePlayerForecast(admin, report, now, data);
  assert.equal(report.projections[0].estimate, expected);
  assert.equal(archived.projections[0].estimate, expected);
  assert.equal(archived.projections[0].simulation.version, nflSimulationVersion);
  report.projections = [{ ...original, estimate: null, yards: null }];
  await archivePlayerForecast(admin, report, now, data);
  assert.equal(report.projections[0].estimate, expected, 'A verified game line can reconcile an unavailable independent estimate');
  assert.equal(archived.projections[0].estimate, expected);
  assert.equal(archived.projections[0].simulation.originalEstimate, null);
});

test('Saved NFL simulation alignment validates archival identities, kickoff and database failures', async () => {
  const api = backendFixture({ ready: true });
  const saved = await savedNFLGameSimulation(api.admin, game.id, api.kickoff);
  assert.equal(saved.eventId, game.id);
  assert.equal(await savedNFLGameSimulation(api.admin, game.id, game.date), undefined);
  api.initial.eventId = '123456';
  await assert.rejects(savedNFLGameSimulation(api.admin, game.id, api.kickoff), /invalid or mismatched/);
  const failed = new Proxy({}, { get: (_target, key) => key === 'maybeSingle' ? async () => ({ error: { message: 'Offline' } }) : () => failed });
  await assert.rejects(savedNFLGameSimulation({ from: () => failed }, game.id, api.kickoff), /Could not verify/);
});

test('Automatic NFL picks retain simulation-winner alignment but ignore odds value', () => {
  const f = fixture(), forecast = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  forecast.scenarios[0].home.score.mean = 27; forecast.scenarios[0].away.score.mean = 20;
  const candidate = { key: 'home-ml', sport: 'NFL', market: 'h2h', modelVersion, home: game.home.name, away: game.away.name,
    subject: game.home.name, side: game.home.name, start: game.date, line: null, american: -110, noVig: .5, quality: .9, probability: .7,
    ev: .3, edge: .15, conservativeEV: .1, updatedAt: new Date(now - 1000).toISOString(), dataAt: new Date(now).toISOString(),
    pushProbability: 0, sampleSize: 20,
    samples: Array.from({ length: 20 }, (_, i) => ({ value: 10, date: new Date(now - (i + 1) * 86400000).toISOString() })),
    risks: [], facts: [], identifiers: { espnEventId: game.id } };
  const options = { nflSimulations: new Map([[game.id, forecast]]) };
  assert.equal(scoreboardPicks([candidate], now, options).length, 1);
  assert.equal(scoreboardPicks([{ ...candidate, subject: game.away.name, side: game.away.name }], now, options).length, 0);
  assert.equal(scoreboardPicks([{ ...candidate, ev: -.1, edge: -.1, conservativeEV: -.1 }], now, options).length, 1);
  assert.equal(scoreboardPicks([candidate], now, { nflSimulations: new Map() }).length, 0);
  assert.equal(scoreboardPicks([{ ...candidate, market: 'spreads', line: 3.5, subject: game.away.name }], now, options).length, 0);
  assert.equal(scoreboardPicks([{ ...candidate, market: 'spreads', line: 100, subject: game.away.name }], now, options).length, 1);
  assert.equal(scoreboardPicks([candidate], Date.parse(game.date) + 1, options).length, 1, 'Original picks are retained after kickoff');
});

test('Four-prop evidence resolves saved simulation players by verified team and athlete IDs, rejecting mismatches', () => {
  const f = fixture(), forecast = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  const quote = { key: 'prop', sport: 'NFL', market: 'player_reception_yds', start: game.date, home: game.home.name, away: game.away.name };
  const evidence = { eligible: true, identifiers: { teamId: '1', playerId: '14', espnEventId: game.id } };
  const source = new Map([[quote.key, evidence]]);
  const expected = roundedSimulationBox(forecast.scenarios[0].home).players['14'].receivingYards;
  assert.equal(alignSimulationEvidence([quote], source, forecast).get(quote.key).simulationProjection, expected);
  assert.equal(source.get(quote.key), evidence);
  assert.equal(evidence.simulationProjection, undefined);
  for (const invalid of [undefined, { ...forecast, kickoff: '2026-11-16T18:00:00Z' }])
    assert.equal(alignSimulationEvidence([quote], source, invalid).get(quote.key).eligible, false);
  assert.equal(alignSimulationEvidence([{ ...quote, home: 'Wrong Team' }], source, forecast).get(quote.key).eligible, false);
  assert.equal(alignSimulationEvidence([quote], new Map([[quote.key, { ...evidence, identifiers: { teamId: '2', playerId: '14' } }]]), forecast).get(quote.key).eligible, false);
});
test('Team markets and cache/publication stamps follow the same selected simulation without relying on JSON key order', () => {
  const f = fixture(), forecast = response(simulateNFLGame(game, f.history, f.players, f.observations, 500));
  forecast.scenarios[0].home.score = { mean: 27, median: 27, p10: 27, p90: 27 };
  forecast.scenarios[0].away.score = { mean: 20, median: 20, p10: 20, p90: 20 };
  const home = { key: 'home-spread', sport: 'NFL', market: 'spreads', start: game.date,
    home: game.home.name, away: game.away.name, subject: game.home.name, side: game.home.name, line: -6.5 };
  const away = { ...home, key: 'away-spread', subject: game.away.name, side: game.away.name, line: 7.5 };
  const total = { ...home, key: 'total', market: 'totals', side: 'Over', line: 46.5 };
  const source = new Map([home, away, total].map(quote => [quote.key, { eligible: true, identifiers: { espnEventId: game.id } }]));
  const aligned = alignSimulationEvidence([home, away, total], source, forecast);
  assert.equal(aligned.get(home.key).simulationProjection, 7);
  assert.equal(aligned.get(away.key).simulationProjection, -7);
  assert.equal(aligned.get(total.key).simulationProjection, 47);
  for (const quote of [home, away, total]) assert.equal(simulationAllowsTeamPick(quote, forecast), true);
  for (const quote of [{ ...home, line: -7.5 }, { ...away, line: 6.5 }, { ...total, line: 47.5 }])
    assert.equal(simulationAllowsTeamPick(quote, forecast), false);
  assert.equal(alignSimulationEvidence([home], source, undefined).get(home.key).eligible, false);
  const stamp = simulationAlignmentStamp(forecast);
  assert.equal(matchesSimulationAlignment(Object.fromEntries(Object.entries(stamp).reverse()), forecast), true);
  for (const changed of [{ ...stamp, version: 'old' }, { ...stamp, forecastAt: '2026-11-01T18:00:00Z' },
    { ...stamp, scenarioId: 'another-pair' }, null]) assert.equal(matchesSimulationAlignment(changed, forecast), false);
  assert.equal(matchesSimulationAlignment(stamp, undefined), false);
  const legacy = { ...forecast, version: 'nfl-joint-bootstrap-v5', evidenceMode: 'limited' };
  assert.equal(readNFLGameSimulation(legacy, game.id, game.date, { home: '1', away: '2' }).version, legacy.version);
});

test('Simulation diagnostics permissions reset on account changes and ignore stale admin checks', async () => {
  let listener, grant;
  const client = { rpc: () => new Promise(resolve => { grant = resolve; }), auth: {
    onAuthStateChange(fn) { listener = fn; return { data: { subscription: { unsubscribe() { listener = null; } } } }; },
  } };
  const runtime = panelRuntime(async () => null, client);
  const stop = runtime.effects[3]();
  grant({ data: true, error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.state[6], true);
  listener();
  assert.equal(runtime.state[6], false);
  for (const [id, timer] of runtime.timers) if (timer.delay === 0) { runtime.timers.delete(id); timer.fn(); }
  const stale = grant;
  listener();
  stale({ data: true, error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(runtime.state[6], false, 'An old permission result cannot reopen admin diagnostics after account change');
  stop();
  assert.equal(listener, null);
});
