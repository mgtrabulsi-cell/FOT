import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as engine from '../supabase/functions/_shared/gamewaire.ts';
import * as sources from '../supabase/functions/_shared/gamewaireSources.ts';
import * as touchdownOdds from '../supabase/functions/_shared/nflTouchdownOdds.ts';
import * as pickLearningTools from '../supabase/functions/_shared/gamewirePickLearning.ts';
import * as settlementTools from '../supabase/functions/_shared/gamewaireSettlement.ts';
import * as schedule from '../supabase/functions/_shared/gamewaireSchedule.ts';
import * as scoreboard from '../supabase/functions/_shared/gamewaireScoreboard.ts';
import * as automaticTools from '../supabase/functions/_shared/gamewaireAutomaticPicks.ts';
import * as simulationBackend from '../supabase/functions/_shared/nflSimulationBackend.ts';
import * as simulationAlignment from '../supabase/functions/_shared/nflSimulationAlignment.ts';
test('Soccer shortcuts open league analysis without requesting or publishing odds', () => {
  const source = readFileSync(new URL('../src/Gamewaire.tsx', import.meta.url), 'utf8');
  const helper = source.match(/const openSoccerGames =[\s\S]*?\n  };/)?.[0];
  assert.ok(helper);
  const code = ts.transpileModule(helper, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  for (const canAnalyze of [true, false]) {
    const changes = [], workspace = { open: false, scrollIntoView() { changes.push('scroll'); },
      querySelector() { return { focus() { changes.push('focus'); } }; } };
    const context = vm.createContext({ status: { canAnalyze },
      setSection: value => changes.push(['section', value]), setMemberSport: value => changes.push(['memberSport', value]),
      setMemberGame: value => changes.push(['memberGame', value]), openPublishedPicks: () => changes.push('published'),
      changeSport: value => changes.push(['sport', value]), setPickView: value => changes.push(['view', value]),
      setSelectedRun: value => changes.push(['run', value]), setSettings: update => changes.push(['player', update({ player: 'Old NBA player' }).player]),
      setActionError() {}, setNotice() {}, window: { requestAnimationFrame: callback => callback(), matchMedia: () => ({ matches: true }) },
      document: { getElementById: id => { assert.equal(id, 'gai-analysis-workspace'); return workspace; } },
      engineRequest: () => { throw new Error('Shortcut must not request odds'); },
    });
    vm.runInContext(`${code}\nopenSoccerGames('Serie A');`, context);
    assert.ok(changes.some(value => Array.isArray(value) && value[0] === 'memberSport' && value[1] === 'Serie A'));
    assert.equal(workspace.open, canAnalyze);
    if (canAnalyze) {
      assert.ok(changes.some(value => Array.isArray(value) && value[0] === 'sport' && value[1] === 'Serie A'));
      assert.ok(changes.some(value => Array.isArray(value) && value[0] === 'player' && value[1] === ''));
    } else assert.ok(changes.includes('published'));
  }
});
test('New selections are Over-only even with legacy both/under settings; team markets remain allowed', () => {
  for (const market of ['totals', 'player_points', 'player_rush_yds', 'player_shots']) {
    assert.equal(engine.isAllowedPickSide({ market, side: 'Under' }), false);
    assert.equal(engine.isAllowedPickSide({ market, side: 'Over' }), true);
  }
  for (const market of ['h2h', 'spreads']) assert.equal(engine.isAllowedPickSide({ market, side: 'Home' }), true);
  for (const direction of ['both', 'under', 'over']) {
    assert.equal(engine.readSettings({ ...engine.defaultSettings, markets: ['totals'], direction }, 'NFL').direction, 'over');
    assert.equal(engine.fullAnalysisSettings({ ...engine.defaultSettings, direction }, 'NFL').direction, 'over');
    const under = { ...quote, key: 'under-policy', side: 'Under' };
    const result = engine.evaluate([under], new Map([[under.key, evidence]]), { ...settings, direction }, now);
    assert.equal(result.picks.length, 0);
    assert.match(result.rejected[0].reason, /Over-only/);
  }
});
test('NFL matchup loading includes every upcoming provider event across dates, while NBA stays date-scoped', () => {
  const time = Date.parse('2026-11-13T22:00:00Z');
  const events = [
    { id: 'monday', start: '2026-11-17T01:15:00Z' },
    { id: 'sunday', start: '2026-11-15T18:00:00Z' },
    { id: 'started', start: '2026-11-13T22:00:00Z' },
    { id: 'next-week', start: '2026-11-22T18:00:00Z' },
  ];
  assert.deepEqual(engine.upcomingAnalysisEvents(events, 'NFL', '2026-11-13', time).map(event => event.id),
    ['sunday', 'monday', 'next-week']);
  assert.deepEqual(engine.upcomingAnalysisEvents(events, 'NBA', '2026-11-16', time).map(event => event.id), ['monday']);
  assert.equal(events[0].id, 'monday', 'Provider list is not mutated');
});
import * as soccer from '../supabase/functions/_shared/gamewaireSoccer.ts';
import { completedSavedGames, isSavedGamePastReview, loadCompletedSavedGames } from '../src/services/gamewaireGames.ts';

const now = Date.parse('2026-10-27T18:00:00Z');
const quote = { key: 'event|player_points|Player|Over|20.5', eventId: 'event', sport: 'NBA',
  start: new Date(now + 86_400_000).toISOString(), home: 'Boston Celtics', away: 'Atlanta Hawks',
  market: 'player_points', subject: 'Player', side: 'Over', line: 20.5, american: 150,
  book: 'Book A', updatedAt: new Date(now - 60_000).toISOString(), noVig: 0.5 };
const settings = { ...engine.defaultSettings, markets: ['player_points', 'player_rebounds', 'h2h'] };
const evidence = { eligible: true, fetchedAt: new Date(now).toISOString(), quality: 0.8, risks: ['Experimental'],
  samples: Array.from({ length: 30 }, (_, index) => ({ date: new Date(now - (index + 1) * 86_400_000).toISOString(), value: index < 27 ? 30 : 10 })) };
const evaluate = (quotes = [quote], data = evidence, options = settings, time = now) => engine.evaluate(quotes, new Map(quotes.map((q) => [q.key, data])), options, time);

test('Sim-aligned NFL margins can be negative and keep exact projected-side agreement; production cannot be negative', () => {
  const spread = { ...quote, sport: 'NFL', market: 'spreads', key: 'sim-spread', subject: quote.home, side: quote.home, line: 7.5 };
  const aligned = { ...evidence, simulationProjection: -4 };
  const result = evaluate([spread], aligned, { ...settings, markets: ['spreads'] });
  assert.equal(result.picks.length, 1);
  assert.ok(Math.abs(result.picks[0].projection - -4) < 1e-8);
  assert.equal(evaluate([{ ...spread, line: 3.5 }], aligned, { ...settings, markets: ['spreads'] }).picks.length, 0);
  const prop = { ...quote, sport: 'NFL', market: 'player_reception_yds' };
  const invalid = evaluate([prop], aligned, { ...settings, markets: ['player_reception_yds'] });
  assert.equal(invalid.picks.length, 0);
  assert.match(invalid.rejected[0].reason, /Invalid saved simulation projection/);
});

test('Saved games leave review only after a matching confirmed final, not at tipoff, delay or postponement', async () => {
  const game = { sport: 'NBA', event_id: 'odds-id', event_start: '2026-10-27T23:00:00Z', matchup: 'LA Lakers @ Boston Celtics' };
  const event = { date: game.event_start, competitions: [{ status: { type: { completed: true, state: 'post' } },
    competitors: [{ homeAway: 'away', team: { displayName: 'Los Angeles Lakers' } }, { homeAway: 'home', team: { displayName: 'Boston Celtics' } }] }] };
  assert.deepEqual(completedSavedGames([game], [event]), ['NBA:odds-id']);
  for (const state of ['pre', 'in', 'postponed', 'delayed']) {
    assert.deepEqual(completedSavedGames([game], [{ ...event, competitions: [{
      ...event.competitions[0], status: { type: { completed: false, state } },
    }] }]), [], state);
  }
  assert.deepEqual(completedSavedGames([game], [{ ...event, date: '2026-10-20T23:00:00Z' }]), [], 'A prior meeting cannot clear this game');
  assert.deepEqual(completedSavedGames([game], [{ ...event, date: 'invalid' }]), [], 'An invalid start cannot confirm a matching game');
  assert.deepEqual(completedSavedGames([{ ...game, matchup: 'Atlanta Hawks @ Boston Celtics' }], [event]), []);
  const requested = [];
  const duringGame = Date.parse('2026-10-27T23:30:00Z');
  const result = await loadCompletedSavedGames([game, { ...game, event_id: 'same-day' }], new AbortController().signal,
    async (url) => {
      assert.ok(String(url).startsWith('https://site.api.espn.com/'));
      requested.push(String(url));
      return Response.json({ events: [event] });
    }, duringGame);
  assert.deepEqual(result.completed.sort(), ['NBA:odds-id', 'NBA:same-day']);
  assert.equal(result.completionWarning, '');
  assert.equal(requested.length, 2, 'Multiple saved reports share the two date-boundary feeds');
  assert.ok(requested.some((url) => url.includes('dates=20261027')));
  assert.ok(requested.some((url) => url.includes('dates=20261028')));
  const future = await loadCompletedSavedGames([{ ...game, event_start: new Date(Date.now() + 86_400_000).toISOString() }],
    new AbortController().signal, async () => { throw new Error('Pregame reports do not need a completion request'); });
  assert.deepEqual(future, { completed: [], completionWarning: '' });
  const missing = await loadCompletedSavedGames([game], new AbortController().signal, async () => Response.json({ events: [] }), duringGame);
  assert.deepEqual(missing.completed, []);
  assert.match(missing.completionWarning, /Unconfirmed games remain/);
  assert.equal(isSavedGamePastReview(game, duringGame), false);
  assert.equal(isSavedGamePastReview(game, Date.parse('2026-10-28T04:00:00Z')), true);
  const finished = await loadCompletedSavedGames([game], new AbortController().signal, async () => Response.json({ events: [] }),
    Date.parse('2026-10-28T04:00:00Z'));
  assert.deepEqual(finished.completed, ['NBA:odds-id'], 'Finished games leave review after the game window even without a feed match');
  const identified = { ...game, payload: { picks: [{ ...evaluate().picks[0], identifiers: { espnEventId: '401234567' } }] } };
  const rescheduled = { ...event, id: '401234567', date: '2026-10-29T23:00:00Z' };
  const moved = await loadCompletedSavedGames([identified], new AbortController().signal, async (url) =>
    String(url).includes('/summary?event=401234567') ? Response.json({ header: rescheduled }) : Response.json({ events: [] }), duringGame);
  assert.deepEqual(moved, { completed: ['NBA:odds-id'], completionWarning: '' }, 'Saved ESPN IDs still identify a rescheduled final');
  assert.deepEqual(completedSavedGames([identified], [{ ...rescheduled, id: 'different-game' }]), [], 'Known ESPN IDs must match');
  const nfl = { ...game, sport: 'NFL', event_id: 'nfl-id', matchup: 'New York Jets @ New England Patriots' };
  const nflEvent = { ...event, competitions: [{ ...event.competitions[0], competitors: [
    { homeAway: 'away', team: { displayName: 'New York Jets' } }, { homeAway: 'home', team: { displayName: 'New England Patriots' } },
  ] }] };
  const mixed = await loadCompletedSavedGames([game, nfl], new AbortController().signal, async (url) =>
    Response.json({ events: String(url).includes('football/nfl') ? [nflEvent] : [event] }), duringGame);
  assert.deepEqual(mixed.completed.sort(), ['NBA:odds-id', 'NFL:nfl-id']);
  const original = console.error;
  console.error = () => {};
  try {
    const failed = await loadCompletedSavedGames([game], new AbortController().signal, async () => new Response('', { status: 503 }), duringGame);
    assert.deepEqual(failed.completed, []);
    assert.match(failed.completionWarning, /Unconfirmed games remain/);
  } finally { console.error = original; }
});

test('American conversion, raw implied, no-vig and exact push-aware EV are deterministic', () => {
  assert.equal(engine.decimalOdds(150), 2.5);
  assert.equal(engine.decimalOdds(-200), 1.5);
  assert.equal(engine.impliedProbability(-200), 2 / 3);
  assert.deepEqual(engine.noVigProbabilities([-110, -110]), [0.5, 0.5]);
  assert.ok(Math.abs(engine.expectedValue(0.5, 0.1, 100) - 0.1) < 1e-10);
  assert.equal(engine.expectedValue(0, 1, -110), 0);
  for (const bad of [0, -99, 99, NaN, Infinity]) assert.throws(() => engine.decimalOdds(bad));
  assert.throws(() => engine.expectedValue(0.9, 0.2, 100));
  assert.throws(() => engine.noVigProbabilities([100]));
});

test('Provider quotes preserve exact lines and prices, match two-way markets and choose the best fresh price', () => {
  const raw = { id: 'event', home_team: quote.home, away_team: quote.away, commence_time: quote.start,
    bookmakers: ['A', 'B'].map((book, i) => ({ key: book, title: book, markets: [{ key: 'player_points', last_update: quote.updatedAt,
      outcomes: [{ name: 'Over', description: 'Player', point: 20.5, price: i ? 160 : 150 }, { name: 'Under', description: 'Player', point: 20.5, price: -180 }] }] })) };
  const quotes = engine.readQuotes(raw, 'NBA');
  assert.equal(quotes.length, 4);
  assert.equal(quotes[0].line, 20.5);
  assert.notEqual(quotes[0].noVig, null);
  const result = evaluate(quotes);
  assert.equal(result.picks.length, 1);
  assert.equal(result.picks[0].american, 160);
  assert.equal(result.picks[0].book, 'B');
  assert.equal(evaluate([quote, { ...quote, american: 200, noVig: null }]).picks[0].american, 150,
    'An incomplete better-priced book cannot hide a valid complete two-way offer');
  raw.bookmakers[0].markets[0].outcomes[1].point = 21.5;
  assert.equal(engine.readQuotes(raw, 'NBA')[0].noVig, null, 'Different exact opposing lines never form a no-vig pair');
});

test('Qualifying estimates retain a complete output shape and a moved line is reevaluated, not reused', () => {
  const result = evaluate();
  assert.equal(result.status, 'completed');
  const pick = result.picks[0];
  for (const key of ['projection', 'probability', 'pushProbability', 'implied', 'edge', 'ev', 'conservativeEV', 'quality', 'dataAt', 'modelVersion', 'facts', 'risks', 'samples']) assert.ok(key in pick);
  assert.equal(pick.sampleSize, 30);
  assert.ok(pick.ev > 0 && pick.conservativeEV > 0);
  assert.equal(evaluate([{ ...quote, line: 35.5 }]).picks.length, 0);
  assert.equal(evaluate([{ ...quote, american: -1000 }]).picks.length, 1, 'Negative EV and shorter favorite prices do not exclude supported consistent production');
  assert.equal(evaluate([{ ...quote, american: -200 }]).picks.length, 1);
});

test('The engine abstains for missing, stale, future, incomplete, unverified and early-season data', () => {
  for (const change of [
    { eligible: false }, { quality: 0.4 }, { samples: [] }, { samples: evidence.samples.slice(0, 11) },
    { fetchedAt: new Date(now - 3_600_001).toISOString() }, { fetchedAt: 'invalid' },
    { samples: [{ date: new Date(now + 1).toISOString(), value: 30 }, ...evidence.samples] },
  ]) assert.equal(evaluate([quote], { ...evidence, ...change }).picks.length, 0);
  assert.equal(evaluate([{ ...quote, updatedAt: new Date(now - 600_001).toISOString() }]).status, 'stale_odds');
  assert.equal(evaluate([{ ...quote, start: new Date(now).toISOString() }]).picks.length, 0);
  assert.equal(evaluate([{ ...quote, noVig: null }]).picks.length, 0);
  const allPushes = { ...evidence, samples: evidence.samples.map((row) => ({ ...row, value: 20 })) };
  assert.equal(evaluate([{ ...quote, line: 20 }], allPushes).picks.length, 0, 'Floating-point push mass never exceeds one or claims positive EV');
});

test('Settings affect actual selection, minimum quality, recent weighting and direction', () => {
  assert.equal(evaluate([quote], evidence, { ...settings, direction: 'under' }).picks.length, 0);
  assert.equal(evaluate([quote], evidence, { ...settings, player: 'Another player' }).picks.length, 0);
  assert.equal(evaluate([quote], evidence, { ...settings, minQuality: 0.9 }).picks.length, 0);
  assert.equal(evaluate([{ ...quote, american: 100 }], evidence, { ...settings, minEV: 1 }).picks.length, 1);
  assert.notEqual(evaluate([quote], evidence, { ...settings, recentWeight: 0 }).picks[0].probability,
    evaluate([quote], evidence, { ...settings, recentWeight: 0.6 }).picks[0].probability);
  assert.throws(() => engine.readSettings({ ...settings, markets: ['invented'] }, 'NBA'));
  assert.throws(() => engine.readSettings({ ...settings, markets: ['h2h', 'h2h'] }, 'NBA'));
  assert.throws(() => engine.readSettings({ ...settings, minQuality: 0.1 }, 'NBA'));
});

test('Duplicate player markets and team markets are controlled without forcing four picks', () => {
  const quotes = [quote, { ...quote, key: 'same-player-rebounds', market: 'player_rebounds', line: 3.5 },
    { ...quote, key: 'different-player', subject: 'Another player' }];
  const result = evaluate(quotes);
  assert.equal(result.picks.length, 2);
  assert.equal(new Set(result.picks.map((pick) => pick.subject)).size, 2);
  assert.ok(result.rejected.some((row) => row.reason.includes('correlated')));
  const teamQuotes = ['Boston Celtics', 'Atlanta Hawks'].map((team) => ({ ...quote, key: team, subject: team, side: team, market: 'h2h', line: null }));
  assert.equal(evaluate(teamQuotes).picks.length, 1);
  const many = Array.from({ length: 12 }, (_, i) => ({ ...quote, key: `player-${i}`, subject: `Player ${i}` }));
  const data = new Map(many.map((q) => [q.key, evidence]));
  assert.equal(engine.evaluate(many, data, settings, now, 8).picks.length, 8);
  assert.equal(engine.evaluate(many, data, settings, now).picks.length, 4);
  assert.equal(engine.evaluate(many, new Map(many.map((q) => [q.key, { ...evidence, samples: [] }])), settings, now, 8).picks.length, 0);
});

test('GamewAIre grade is a bounded transparent rubric, not a probability', () => {
  assert.deepEqual(engine.gamewaireGrade({ conservativeEV: 0.15, edge: 0.15, ev: 0.25, quality: 1 }), { score: 100, letter: 'A' });
  assert.deepEqual(engine.gamewaireGrade({ conservativeEV: 0, edge: 0, ev: 0, quality: 0 }), { score: 0, letter: 'D' });
  assert.equal(engine.gamewaireGrade({ conservativeEV: 10, edge: 10, ev: 10, quality: 1 }).score, 100);
  const low = { conservativeEV: 0.01, edge: 0.03, ev: 0.05, quality: 0.8 };
  assert.ok(engine.gamewaireGrade({ ...low, conservativeEV: 0.1 }).score > engine.gamewaireGrade(low).score);
});

test('Probability grades use exact agreed thresholds, independently of value and odds', () => {
  for (const [probability, expected] of [
    [0, 'C'], [0.499999, 'C'], [0.50, 'B-'], [0.549999, 'B-'],
    [0.55, 'B'], [0.649999, 'B'], [0.65, 'B+'], [0.699999, 'B+'],
    [0.70, 'A-'], [0.749999, 'A-'], [0.75, 'A'], [1, 'A'],
  ]) assert.equal(engine.probabilityGrade(probability), expected);
  for (const probability of [NaN, Infinity, -0.01, 1.01]) assert.throws(() => engine.probabilityGrade(probability), /Invalid win probability/);
});

test('Conversational blurbs use only saved player or team evidence without invented matchup context', () => {
  const pick = { ...evaluate().picks[0], subject: 'Cade Cunningham', market: 'player_assists', side: 'Under',
    line: 7.5, projection: 4.2, seasonAverage: 5.1, rotation: { label: 'Core rotation', minutes: 32, involvement: 18 } };
  const blurb = engine.pickBlurb(pick);
  assert.match(blurb, /Cade Cunningham averages 5\.1 assists/);
  assert.match(blurb, /32\.0 minutes/);
  assert.match(blurb, /GamewAIre's selection is under 7\.5 assists/);
  assert.match(blurb, /under 7\.5 assists/);
  assert.doesNotMatch(blurb, /unbeaten|LeBron|home court|injur|lock to|guaranteed/i);
  const team = engine.pickBlurb({ ...pick, market: 'spreads', side: 'Boston Celtics', subject: 'Boston Celtics', line: 4.5 });
  assert.match(team, /We're taking Boston Celtics \+4\.5 to cover/);
  assert.doesNotMatch(team, /minutes per game|averaging.*assists/);
});

test('Supported team leans qualify independently of odds value, without relaxing evidence checks', () => {
  const team = { ...quote, key: 'team', market: 'h2h', subject: 'Boston Celtics', side: 'Boston Celtics', line: null, american: -10000 };
  const data = new Map([[team.key, evidence]]);
  const failed = engine.evaluate([team], data, settings, now, 8);
  assert.ok(failed.teamLean);
  assert.equal(failed.teamLean.qualifies, true);
  assert.equal(failed.picks.length, 1);
  assert.match(failed.teamLean.reason, /not EV or odds value/);
  for (const change of [{ eligible: false }, { samples: [] }, { quality: 0.1 }]) {
    assert.equal(engine.evaluate([team], new Map([[team.key, { ...evidence, ...change }]]), settings, now).teamLean, undefined);
  }
  assert.equal(engine.evaluate([{ ...team, updatedAt: new Date(now - 600001).toISOString() }], data, settings, now).teamLean, undefined);
  const qualified = { ...team, american: 150 };
  const players = Array.from({ length: 10 }, (_, i) => ({ ...quote, key: `p-${i}`, subject: `P ${i}`, american: 300 }));
  const all = [...players, qualified];
  const full = engine.evaluate(all, new Map(all.map(q => [q.key, evidence])), settings, now, 8);
  assert.equal(full.teamLean.qualifies, true);
  assert.equal(full.picks.length, 8);
  assert.equal(full.picks.filter(p => p.market === 'h2h').length, 1, 'Reserve a team candidate even when props fill the pool');
  assert.ok(!full.rejected.some(row => row.key === qualified.key), 'A reserved team candidate must not also be described as rejected');
});
test('Conversational team blurbs use recorded form without revealing the formula or mixing seasons', () => {
  const base = { ...evaluate().picks[0], market: 'h2h', subject: 'Los Angeles Lakers', line: null, seasonAverage: 13,
    projection: 5.2, probability: 0.69, baseline: '50/50', samples: [
      { season: 2027, date: '2026-10-26', value: 30, opponent: 'Utah Jazz' },
      { season: 2027, date: '2026-10-24', value: -4, opponent: 'Boston Celtics' },
      { season: 2026, date: '2026-04-10', value: -50, opponent: 'Old opponent' },
    ] };
  const ml = engine.pickBlurb(base);
  assert.match(ml, /Los Angeles Lakers are 1-1 across 2 recorded games this season/);
  assert.doesNotMatch(ml, /outscored|won by|lost by/);
  assert.match(ml, /last 2 games: 1-1 \(W-L\)/);
  assert.match(ml, /We're taking Los Angeles Lakers to win outright/);
  assert.doesNotMatch(ml, /Old opponent|scoring margin|weight|50\/50|model|projection|5\.2|69\.0|LowVig|guaranteed win/i);
  const negative = engine.pickBlurb({ ...base, seasonAverage: -3.2, projection: -2 });
  assert.doesNotMatch(negative, /outscored|shift the outlook/);
  assert.match(negative, /We're taking Los Angeles Lakers to win outright/);
  for (const line of [4.5, -4, 0]) {
    const spread = engine.pickBlurb({ ...base, market: 'spreads', line });
    assert.ok(spread.includes(`Los Angeles Lakers ${line > 0 ? '+' : ''}${line}`));
    assert.doesNotMatch(spread, /they need to|push \(stake returned\)|model|50\/50/i);
  }
});
test('All prop units and totals use relevant statistics and honest trends rather than betting lessons', () => {
  const base = { ...evaluate().picks[0], side: 'Over', line: 7.5, projection: 6, seasonAverage: 6,
    samples: [9, 7, 2].map((value, i) => ({ value, date: `2026-10-${26 - i}`, season: 2027 })) };
  for (const [market, unit] of Object.entries({ player_points: 'points', player_rebounds: 'rebounds',
    player_assists: 'assists', player_threes: 'made threes', player_pass_yds: 'passing yards',
    player_rush_yds: 'rushing yards', player_reception_yds: 'receiving yards', player_receptions: 'receptions' })) {
    const blurb = engine.pickBlurb({ ...base, market });
    assert.ok(blurb.includes(`over 7.5 ${unit}`));
    assert.ok(blurb.includes(`last 3 outings, the average is 6.0 ${unit}`));
    assert.match(blurb, /1 of those 3 outings cleared the 7\.5 line/);
    assert.match(blurb, /season average leans the other way/);
    assert.doesNotMatch(blurb, /needs|push \(stake returned\)|model|weight|Estimated chance/i);
    const under = engine.pickBlurb({ ...base, market, side: 'Under', line: 7 });
    assert.ok(under.includes(`under 7 ${unit}`));
    assert.match(under, /1 of those 3 outings stayed below the 7 line/);
  }
  const total = engine.pickBlurb({ ...base, market: 'totals', line: 220.5, projection: 225 });
  assert.match(total, /over 220\.5 combined points/);
  assert.match(total, /separate past games, not a head-to-head average/);
  assert.doesNotMatch(total, /they went|point win|minutes per game|scoring margin/);
  const equal = engine.pickBlurb({ ...base, market: 'player_points', seasonAverage: 7.5 });
  assert.match(equal, /season average sits on the line/);
  const historical = engine.pickBlurb({ ...base, market: 'player_points', previousSeasonAverage: 12.3, baseline: '50/50' });
  assert.match(historical, /averaged 12\.3 points in the available prior-season games/);
  assert.doesNotMatch(historical, /50\/50|weight|algorithm|model/i);
});
const defenseFixture = (sport = 'NBA', season = 2027) => ({ season: { year: season }, children: [{ standings: {
  entries: Array.from({ length: sport === 'NBA' ? 30 : 32 }, (_, i) => ({
    team: { displayName: i === 0 ? quote.home : i === 1 ? quote.away : `Team ${i}` },
    stats: [{ name: 'wins', value: 2 }, { name: 'losses', value: 1 }, { name: 'ties', value: 0 },
      { name: 'pointsAgainst', value: i < 2 ? 300 : 300 + i * 3 }, { name: 'pointsFor', value: 330 }],
  })),
} }] });
test('Defensive context ranks actual points allowed per game across a complete same-season league', () => {
  for (const sport of ['NBA', 'NFL']) {
    const raw = defenseFixture(sport);
    const result = sources.defensiveStandings(raw, sport, 2027, new Date(now).toISOString());
    const team = result.get(engine.normalize(quote.away));
    assert.equal(team.rank, 1);
    assert.equal(team.tied, true);
    assert.equal(team.pointsAllowed, 100);
    assert.equal(team.pointsScored, 110);
    assert.equal(team.games, 3);
    assert.equal(result.get('team2').rank, 3);
    assert.equal(team.leagueSize, sport === 'NBA' ? 30 : 32);
    raw.children[0].standings.entries.pop();
    assert.throws(() => sources.defensiveStandings(raw, sport, 2027, ''), /requires all/);
    assert.throws(() => sources.defensiveStandings(defenseFixture(sport), sport, 2026, ''), /wrong season/);
  }
  const nfl = defenseFixture('NFL');
  nfl.children[0].standings.entries[0].stats.find((row) => row.name === 'ties').value = 1;
  assert.equal(sources.defensiveStandings(nfl, 'NFL', 2027, '').get(engine.normalize(quote.home)).pointsAllowed, 75);
});
test('Opponent context is persisted without changing the picks, probability, projection or value screens', () => {
  const opponents = [...sources.defensiveStandings(defenseFixture(), 'NBA', 2027, quote.updatedAt).values()].slice(1, 2);
  const original = evaluate();
  const enriched = evaluate([quote], { ...evidence, opponents });
  assert.deepEqual(enriched.picks[0].opponents, opponents);
  for (const field of ['probability', 'projection', 'ev', 'conservativeEV', 'quality', 'edge']) {
    assert.equal(enriched.picks[0][field], original.picks[0][field]);
  }
  const blurb = engine.pickBlurb(enriched.picks[0]);
  assert.match(blurb, /Atlanta Hawks rank 1 of 30 \(tied\) in scoring defense, allowing 100\.0 points per game/);
  assert.doesNotMatch(blurb, /50\/50|weight|efficiency rating|defense boosts|algorithm/i);
  assert.doesNotMatch(engine.pickBlurb(original.picks[0]), /No\. \d|points allowed per game/);
});
test('Props stay concise while game leans expand into paragraphs, preserving verified defense and matchup history', () => {
  const base = evaluate().picks[0];
  const opponent = { team: quote.away, games: 3, pointsAllowed: 110, pointsScored: 115, rank: 12, tied: false, leagueSize: 30, season: 2027, fetchedAt: quote.updatedAt };
  for (const sport of ['NBA', 'NFL']) for (const market of engine.markets[sport]) {
    const pick = { ...base, sport, market, subject: market.startsWith('player_') ? base.subject : quote.home, side: 'Over', line: 7.5, previousSeasonAverage: 12.3,
      rotation: { label: 'Core rotation', minutes: 32 }, opponents: [opponent],
      samples: Array.from({ length: 10 }, (_, index) => ({ date: `2026-10-${26 - index}`, season: 2027, value: 10 + index, opponent: quote.away })) };
    const text = engine.pickBlurb(pick);
    if (market === 'h2h' || market === 'spreads') {
      assert.equal(text.split('\n\n').length, 2);
      assert.match(text, /We're taking/);
    } else assert.ok(text.split(/[.!?](?:\s|$)/).filter(Boolean).length <= 5, `${market}: ${text}`);
    assert.ok(text.split(/\s+/).length <= 220, `${market} should remain concise`);
    if (['player_points', 'totals', 'h2h', 'spreads'].includes(market)) assert.match(text, /110\.0 points per game/);
    else assert.doesNotMatch(text, /scoring defense|110\.0 points per game/, 'Unrelated scoring rankings do not explain this prop market');
    if (market !== 'totals') {
      assert.match(text, /recorded current-season meeting/);
      assert.doesNotMatch(text, /prior-season games/, 'Verified direct matchup is prioritized over extra historical context');
    }
    assert.doesNotMatch(text, /50\/50|algorithm|saved probability|weighting|projection/i);
  }
  const total = engine.pickBlurb({ ...base, market: 'totals', opponents: [opponent, { ...opponent, team: quote.home }] });
  assert.ok(total.split(/[.!?](?:\s|$)/).filter(Boolean).length <= 5, 'Two-team context remains one sentence');
});
test('Matchup history uses verified opponent matches only and never counts prior-season logs as current form', () => {
  const opponent = { team: quote.away, games: 20, pointsAllowed: 110, pointsScored: 115, rank: 12, tied: false, leagueSize: 30, season: 2027, fetchedAt: quote.updatedAt };
  const pick = { ...evaluate().picks[0], opponents: [opponent], samples: [
    { date: '2026-10-25', season: 2027, value: 20, opponent: quote.away },
    { date: '2026-10-24', season: 2027, value: 10, opponent: 'Other Team' },
    { date: '2026-04-01', season: 2026, value: 99, opponent: quote.away },
  ] };
  assert.match(engine.pickBlurb(pick), /1 recorded current-season meeting with Atlanta Hawks, Player averaged 20\.0 points/);
  assert.doesNotMatch(engine.pickBlurb(pick), /99|early-season ranking/);
  assert.doesNotMatch(engine.pickBlurb({ ...pick, samples: pick.samples.slice(1) }), /recorded current-season meeting/);
});

test('Top Picks rank model win probability before value, with deterministic ties', () => {
  const base = evaluate().picks[0];
  const candidate = (key, probability, extra = {}) => ({ ...base, key, probability, ...extra });
  const picks = [
    candidate('famous-lower-band', 0.709, { rotation: { label: 'Core rotation', minutes: 38, involvement: 35 } }),
    candidate('high-usage', 0.731, { rotation: { label: 'Core rotation', minutes: 34, involvement: 24 } }),
    candidate('moneyline', 0.730, { market: 'h2h', line: null }),
    candidate('highest', 0.81, { conservativeEV: 0.001, ev: 0.06 }),
    candidate('lower-usage', 0.739, { rotation: { label: 'Core rotation', minutes: 32, involvement: 14 } }),
  ];
  assert.deepEqual(engine.rankTopPicks(picks).map((pick) => pick.key),
    ['highest', 'lower-usage', 'high-usage', 'moneyline', 'famous-lower-band']);
  assert.equal(picks[0].key, 'famous-lower-band', 'Ranking does not mutate saved reports');
  for (const a of picks) for (const b of picks) {
    const forward = engine.rankTopPicks([a, b]), backward = engine.rankTopPicks([b, a]);
    if (a.key !== b.key) assert.equal(forward[0].key, backward[0].key, 'Tie rules are deterministic');
  }
  const q = [{ ...quote, key: 'high-probability', subject: 'Primary', american: 100 },
    { ...quote, key: 'high-payout', subject: 'Secondary', american: 300 }];
  const data = new Map([
    [q[0].key, evidence],
    [q[1].key, { ...evidence, samples: evidence.samples.map((row, i) => ({ ...row, value: i < 21 ? 30 : 10 })) }],
  ]);
  const result = engine.evaluate(q, data, settings, now, 8);
  assert.equal(result.picks.length, 2);
  assert.equal(result.picks[0].key, 'high-probability', 'Generation prioritizes model hit probability rather than higher payout');
  assert.ok(result.picks[0].probability > result.picks[1].probability);
  assert.ok(result.picks[0].conservativeEV < result.picks[1].conservativeEV);
  const ml = { ...quote, key: 'unqualified-ml', market: 'h2h', side: 'Boston Celtics', line: null, american: -10000 };
  assert.equal(engine.evaluate([ml], new Map([[ml.key, evidence]]), { ...settings, markets: ['h2h'] }, now).picks.length, 1,
    'Moneyline selection ignores value thresholds');
});

test('Game leans choose highest model probability even when a lower-probability alternative passes value screens', () => {
  const quotes = [
    { ...quote, key: 'likely', market: 'h2h', subject: quote.home, side: quote.home, line: null, american: -10000 },
    { ...quote, key: 'valuable', market: 'spreads', subject: quote.away, side: quote.away, line: 4.5, american: 300 },
  ];
  const lower = { ...evidence, samples: evidence.samples.map((row, i) => ({ ...row, value: i < 21 ? 20 : -20 })) };
  const result = engine.evaluate(quotes, new Map([[quotes[0].key, evidence], [quotes[1].key, lower]]), settings, now);
  assert.equal(result.teamLean.pick.key, 'likely');
  assert.equal(result.teamLean.qualifies, true);
  assert.match(result.teamLean.reason, /Highest supported model win probability/);
  assert.ok(result.teamLean.pick.probability > engine.evaluate([quotes[1]], new Map([[quotes[1].key, lower]]), settings, now).teamLean.pick.probability);
});

test('NBA rotation pool keeps five high-minute players per team and verified high-usage reserves only', () => {
  const player = (name, minutes, involvement, teamId = 'home') => ({ name, teamId,
    samples: Array.from({ length: 3 }, () => ({ date: quote.updatedAt, value: 10, minutes, offensiveInvolvement: involvement })) });
  const players = [player('A', 36, 20), player('B', 34, 18), player('C', 33, 17), player('D', 30, undefined), player('E', 28, 8),
    player('Bench scorer', 22, 14), player('Limited reserve', 20, 6), player('Small cameo', 17.9, 20),
    player('Unknown bench usage', 19, undefined), player('Away starter', 32, 8, 'away')];
  const pool = sources.nbaRotationPool(players);
  assert.equal(pool.size, 7);
  assert.equal(pool.get('A').label, 'Core rotation');
  assert.equal(pool.get('D').label, 'Core rotation', 'Core-minute players need not invent missing usage data');
  assert.equal(pool.get('Bench scorer').label, 'High-usage rotation');
  assert.equal(pool.get('Away starter').label, 'Core rotation', 'Each team gets its own five-player ranking');
  assert.equal(pool.has('Limited reserve'), false);
  assert.equal(pool.has('Small cameo'), false);
  assert.equal(pool.has('Unknown bench usage'), false);
  assert.equal(sources.nbaRotationPool([player('At threshold', 18, 12)]).get('At threshold').label, 'High-usage rotation');
  assert.equal(sources.nbaRotationPool([player('No minutes', undefined, 20)]).size, 0);
  assert.equal(sources.nbaRotationPool([{ name: 'No history', teamId: 'home', samples: [] }]).size, 0);
});

test('NBA early season uses exactly half of each real cohort and switches off at twelve games', () => {
  const current = evidence.samples.slice(0, 3).map((row) => ({ ...row, value: 40 }));
  const previous = Array.from({ length: 82 }, (_, i) => ({ date: new Date(now - (200 + i) * 86_400_000).toISOString(), value: 20 }));
  const samples = sources.nbaSeasonBlend(current, previous, 2027);
  assert.equal(samples.length, 85);
  const mass = (season) => samples.filter((row) => row.season === season).reduce((sum, row) => sum + row.weight, 0);
  assert.ok(Math.abs(mass(2027) - 0.5) < 1e-10);
  assert.ok(Math.abs(mass(2026) - 0.5) < 1e-10);
  const data = { ...evidence, samples, currentSeason: 2027 };
  const blendedQuote = { ...quote, line: 15.5 };
  const pick = evaluate([blendedQuote], data).picks[0];
  assert.ok(pick);
  assert.ok(Math.abs(pick.projection - 30) < 1e-10, 'Projection equals 50% current mean plus 50% previous full-season mean');
  assert.equal(pick.seasonAverage, 40);
  assert.equal(pick.previousSeasonAverage, 20);
  assert.ok(pick.effectiveSample < 12, 'Three current games do not become 85 equal-weight observations');
  assert.match(pick.baseline, /50\/50/);
  assert.equal(evaluate([blendedQuote], data, { ...settings, recentWeight: 0 }).picks[0].projection, pick.projection);
  const eleven = sources.nbaSeasonBlend(evidence.samples.slice(0, 11), previous, 2027);
  assert.equal(eleven.filter((row) => row.season === 2026).length, 82);
  const twelve = sources.nbaSeasonBlend(evidence.samples.slice(0, 12), previous, 2027);
  assert.equal(twelve.length, 12);
  assert.ok(twelve.every((row) => row.weight === undefined && row.season === 2027));
  assert.deepEqual(sources.nbaSeasonBlend([], previous, 2027), []);
  assert.deepEqual(sources.nbaSeasonBlend(current, previous.slice(0, 11), 2027), []);
  assert.equal(evaluate([{ ...quote, sport: 'NFL' }], data).picks.length, 0, 'NBA cohort weighting cannot apply to NFL');
  assert.equal(evaluate([quote], { ...data, samples: samples.map((row) => ({ ...row, weight: 1 })) }).picks.length, 0);
  assert.equal(evaluate([quote], { ...data, samples: [{ ...samples[0], date: new Date(now + 1).toISOString() }, ...samples.slice(1)] }).picks.length, 0);
});

test('Early-season NBA totals and player minutes use real previous-season evidence with equal cohort weights', async () => {
  const matchup = { eventId: 'espn-event', season: 2027, home: { id: '1', name: quote.home }, away: { id: '2', name: quote.away } };
  const fetcher = async (url) => {
    const parsed = new URL(url), year = Number(parsed.searchParams.get('season')), n = year === 2027 ? 3 : 82;
    if (parsed.pathname.endsWith('/standings')) return Response.json(defenseFixture());
    if (parsed.pathname.endsWith('/schedule')) return Response.json({ events: Array.from({ length: n }, (_, i) => ({
      id: `${year}-${i}`, date: new Date(now - (year === 2027 ? i + 1 : 200 + i) * 86_400_000).toISOString(), seasonType: { type: 2 },
      competitions: [{ status: { type: { completed: true } }, competitors: [
        { team: { id: '1', displayName: quote.home }, score: year === 2027 ? 120 : 100 },
        { team: { id: '2', displayName: quote.away }, score: 90 },
      ] }],
    })) });
    if (parsed.pathname.endsWith('/roster')) return Response.json({ athletes: parsed.pathname.includes('/teams/1/') ? [
      { id: 'player', displayName: 'Player', status: { type: 'active' }, injuries: [] },
    ] : [] });
    if (parsed.pathname.endsWith('/gamelog')) {
      const rows = Array.from({ length: n }, (_, i) => ({ eventId: `${year}-${i}`, stats: [year === 2027 ? '40' : '20', '30'] }));
      return Response.json({ names: ['points', 'minutes'], events: Object.fromEntries(rows.map((row, i) => [row.eventId, {
        gameDate: new Date(now - (year === 2027 ? i + 1 : 200 + i) * 86_400_000).toISOString(),
      }])), seasonTypes: [{ type: 2, categories: [{ events: rows }] }] });
    }
    throw new Error('Unexpected public request');
  };
  const total = { ...quote, key: 'total', market: 'totals', side: 'Over', line: 180.5 };
  const data = await sources.collectEvidence([total, quote], matchup, now, fetcher);
  for (const q of [total, quote]) {
    const item = data.evidence.get(q.key);
    assert.equal(item.samples.length, 85, 'Shared team totals are deduplicated without losing probability mass');
    assert.equal(item.eligible, true);
    assert.ok(Math.abs(item.samples.filter((row) => row.season === 2027).reduce((sum, row) => sum + row.weight, 0) - 0.5) < 1e-10);
    assert.ok(Math.abs(item.samples.filter((row) => row.season === 2026).reduce((sum, row) => sum + row.weight, 0) - 0.5) < 1e-10);
  }
  assert.ok(engine.evaluate([{ ...quote, line: 15.5 }], data.evidence, settings, now).picks[0], 'Three valid current games with minutes can use the prior-season baseline');
  assert.equal(data.evidence.get(quote.key).rotation.label, 'Core rotation');
  assert.equal(data.evidence.get(quote.key).opponents[0].team, quote.away, 'A home player gets the away defense');
  assert.equal(data.evidence.get(total.key).opponents.length, 2, 'Totals get both defenses');
  for (const [minutes, attempts, expected] of [['20', '5', false], ['20', '12', true], ['17', '20', false]]) {
    const calls = [];
    const tested = await sources.collectEvidence([quote], matchup, now, async (url) => {
      calls.push(String(url));
      const response = await fetcher(url);
      if (!String(url).includes('/gamelog')) return response;
      const body = await response.json();
      body.names.push('fieldGoalsMade-fieldGoalsAttempted', 'freeThrowsMade-freeThrowsAttempted', 'turnovers');
      for (const type of body.seasonTypes) for (const category of type.categories) for (const row of category.events) {
        row.stats[1] = minutes; row.stats.push(`3-${attempts}`, '0-0', '0');
      }
      return Response.json(body);
    });
    const item = tested.evidence.get(quote.key);
    assert.equal(item.eligible, expected);
    if (expected) assert.equal(item.rotation.label, 'High-usage rotation');
    else {
      assert.match(item.reason, /Outside the core/);
      assert.equal(calls.some((url) => url.includes('/gamelog?season=2026')), false, 'Do not download prior logs for ineligible reserves');
    }
  }
});

test('Adjusted team forecasts retain real observed averages and valid point/push outcomes', () => {
  const team = { ...quote, market: 'spreads', side: 'Boston Celtics', line: -24.5 };
  const pick = evaluate([team], { ...evidence, adjustment: -1.5 }, { ...settings, markets: ['spreads'] }).picks[0];
  assert.ok(pick);
  assert.equal(pick.pushProbability, 0, 'Half-point spreads cannot push after a fractional opponent adjustment');
  assert.equal(pick.last5, 30, 'Historical averages remain actual, unadjusted observations');
  assert.equal(pick.seasonAverage, 28);
  const moneyline = { ...team, market: 'h2h', line: null };
  const tied = { ...evidence, samples: evidence.samples.map((row, i) => ({ ...row, value: i < 27 ? 30 : 0 })) };
  assert.equal(evaluate([moneyline], tied).picks[0].pushProbability, 0, 'NBA moneylines do not return a modeled tie as a push');
});

test('Performance includes losses, pushes, withdrawals, real prices, calibration and closing price value', () => {
  const rows = [
    { probability: 0.6, pushProbability: 0, american: 150, result: 'win', closingAmerican: 100 },
    { probability: 0.6, pushProbability: 0, american: -200, result: 'loss', withdrawn: true },
    { probability: 0.5, pushProbability: 0.1, american: -110, result: 'push' },
    { probability: 0.5, pushProbability: 0, american: 100, result: 'pending' },
  ];
  const result = engine.performance(rows);
  assert.equal(result.total, 4); assert.equal(result.settled, 3); assert.equal(result.profit, 0.5);
  assert.equal(result.roi, 0.5 / 3); assert.equal(result.winRate, 0.5); assert.equal(result.withdrawn, 1);
  assert.ok(Math.abs(result.brier - 0.26) < 1e-10); assert.equal(result.closingPriceValue, 0.25);
  assert.equal(engine.performance([]).roi, null);
  const reset = engine.performance(rows.map((row) => row.result === 'win' ? { ...row, result: 'pending' } : row));
  assert.equal(reset.wins, 0);
  assert.equal(reset.pending, 2);
  assert.equal(reset.settled, 2);
  assert.equal(reset.winRate, 0);
  assert.equal(reset.profit, -1);
  const groups = engine.performanceGroups(rows.map((row) => ({ ...row, sport: 'NBA', market: 'player_points', edge: 0.05, createdAt: quote.updatedAt })));
  assert.equal(groups.sport[0].total, 4);
  assert.equal(groups.price.length, 2);
});

test('Historical replay is separate and rejects future odds, observations and post-cutoff data snapshots', () => {
  const item = { quote, evidence, asOf: new Date(now).toISOString(), outcome: 'loss' };
  const result = engine.replayBacktest([item], settings);
  assert.equal(result.total, 1); assert.equal(result.profit, -1); assert.match(result.label, /simulation/);
  assert.equal(result.benchmarks.market.total, 1);
  assert.equal(engine.replayBacktest([item, item], settings).total, 1, 'A repeated archived quote does not create multiple simulated wagers');
  assert.throws(() => engine.replayBacktest([item, { ...item, outcome: 'win' }], settings), /conflicting outcomes/);
  assert.throws(() => engine.replayBacktest([{ ...item, outcome: 'invented' }], settings), /valid settled outcome/);
  for (const change of [
    { quote: { ...quote, updatedAt: new Date(now + 1).toISOString() } },
    { evidence: { ...evidence, fetchedAt: new Date(now + 1).toISOString() } },
    { evidence: { ...evidence, samples: [{ date: new Date(now).toISOString(), value: 30 }] } },
  ]) assert.throws(() => engine.replayBacktest([{ ...item, ...change }], settings), /future information/);
});

test('Sports adapters preserve real zero, made-attempted threes, minutes, completed regular-season games and cutoff', () => {
  const value = { names: ['points', 'minutes', 'threePointFieldGoalsMade-threePointFieldGoalsAttempted'], events: {
    one: { gameDate: '2026-10-26T20:00:00Z' }, future: { gameDate: '2026-10-28T20:00:00Z' },
  }, seasonTypes: [{ displayName: '2026-27 Regular Season', categories: [{ events: [
    { eventId: 'one', stats: ['0', '32:30', '2-7'] }, { eventId: 'future', stats: ['90', '48', '10-10'] },
  ] }] }] };
  assert.equal(sources.playerSamples(value, 'player_points', now)[0].value, 0);
  assert.equal(sources.playerSamples(value, 'player_threes', now)[0].value, 2);
  assert.equal(sources.playerSamples(value, 'player_points', now)[0].minutes, 32.5);
  assert.equal(sources.playerSamples(value, 'player_points', now).length, 1);
  assert.throws(() => sources.playerSamples(value, 'player_assists', now), /does not report/);
  const teams = sources.teamSamples({ events: [{ date: '2026-10-26T20:00:00Z', seasonType: { type: 2 }, competitions: [{
    status: { type: { completed: true } }, competitors: [{ team: { id: '1' }, score: { value: 100 } }, { team: { id: '2' }, score: { value: 90 } }],
  }] }] }, '1', now);
  assert.equal(teams[0].margin, 10); assert.equal(teams[0].total, 190);
});

test('Evidence deduplicates shared event IDs, not coincidental same-date scores, and rejects inactive injuries', async () => {
  const matchup = { eventId: 'espn-event', season: 2027, home: { id: '1', name: quote.home }, away: { id: '2', name: quote.away } };
  const fetcher = async (url) => {
    const id = String(url).match(/teams\/(\d+)/)?.[1];
    if (String(url).includes('/schedule')) return Response.json({ events: Array.from({ length: 12 }, (_, i) => ({
      id: i === 0 ? 'shared' : `${id}-${i}`, date: new Date(now - (i + 1) * 86_400_000).toISOString(), seasonType: { type: 2 },
      competitions: [{ status: { type: { completed: true } }, competitors: [
        { team: { id, displayName: id === '1' ? quote.home : quote.away }, score: 100 },
        { team: { id: id === '1' ? '2' : '1', displayName: 'Opponent' }, score: 90 },
      ] }],
    })) });
    if (String(url).includes('/roster')) return Response.json({ athletes: id === '1' ? [
      { id: 'player', displayName: 'Player', status: { type: 'active' }, injuries: [{ status: 'Inactive' }] },
    ] : [] });
    throw new Error('Inactive players must not trigger game-log retrieval');
  };
  const total = { ...quote, key: 'total', market: 'totals', side: 'Over', line: 180.5 };
  const data = await sources.collectEvidence([total, quote], matchup, now, fetcher);
  assert.equal(data.evidence.get(total.key).samples.length, 23);
  assert.equal(data.evidence.get(quote.key).eligible, false);
  assert.ok(data.warnings.some((warning) => warning.includes('injury availability')));
});

test('Matchup resolution uses supported individual scoreboard dates and deduplicates boundary games', async () => {
  const requests = [];
  const matchup = await sources.resolveMatchup(quote, async (url) => {
    requests.push(String(url));
    const dates = new URL(url).searchParams.get('dates');
    assert.match(dates, /^\d{8}$/, 'NBA scoreboard does not support a multi-day range');
    return Response.json({ events: [{ id: 'espn-event', date: quote.start, season: { year: 2027 },
      competitions: [{ status: { type: { state: 'pre' } }, competitors: [
        { homeAway: 'home', team: { id: '2', displayName: quote.home } },
        { homeAway: 'away', team: { id: '17', displayName: quote.away } },
      ] }] }] });
  });
  assert.equal(requests.length, 2);
  assert.equal(matchup.eventId, 'espn-event');
});

test('GamewAIre navigation is ordered correctly and AI styling is bold red without loading the engine at startup', () => {
  const source = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const nav = source.slice(source.indexOf('<PrimaryNavigation>'), source.indexOf('</PrimaryNavigation>'));
  assert.ok(nav.indexOf("setView('Analyst')") < nav.indexOf("setView('Gamewaire')"));
  assert.doesNotMatch(nav, /setView\('LiveWire'\)/);
  assert.match(nav, /Gamew<strong>AI<\/strong>re/);
  assert.match(source, /lazy\(\(\) => import\('\.\/Gamewaire'\)\)/);
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.gamewaire-name strong \{ color: #ff5965; font-weight: 900;/);
});

test('GamewAIre renders provider setup, real reports and complete metrics without fabricated empty-state picks', async () => {
  const breakdownComponent = ts.transpileModule(readFileSync(new URL('../src/GamewaireBreakdown.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } }).outputText
    .replace(/from ["']react\/jsx-runtime["']/g, `from '${import.meta.resolve('react/jsx-runtime')}'`);
  const breakdownURL = `data:text/javascript;base64,${Buffer.from(breakdownComponent).toString('base64')}`;
  const raw = readFileSync(new URL('../src/Gamewaire.tsx', import.meta.url), 'utf8')
    .replaceAll('import.meta.env.BASE_URL', JSON.stringify('/'));
  const component = ts.transpileModule(raw.replace('function Settlement(', 'export function Settlement('), { compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX } }).outputText
    .replace(/from ['"]\.\.\/supabase\/functions\/_shared\/gamewaireNarrative\.ts['"]/g, `from '${new URL('../supabase/functions/_shared/gamewaireNarrative.ts', import.meta.url)}'`)
    .replace(/from ['"]\.\/GamewaireBreakdown['"]/g, `from '${breakdownURL}'`)
    .replace(/import GamewaireResultsDownload from [^;]+;/, 'const GamewaireResultsDownload=()=>"Download results graphic";')
    .replace(/import GamewaireBestBetsDownload from [^;]+;/, 'const GamewaireBestBetsDownload=()=>"Download Instagram Best Bets";')
    .replace(/import GamewireBot from [^;]+;/, 'const GamewireBot=()=>"GameWire player analysis";')
    .replace(/import PropPercentage from [^;]+;/, 'const PropPercentage=()=>"Prop percentage calculator";')
    .replace(/import GamewireRankings from [^;]+;/, 'const GamewireRankings=()=>rankingAccess?"Admin weekly ranking editor":null;')
    .replace(/import GamewairePickOrder from [^;]+;/, 'const GamewairePickOrder=({picks,visibleKeys,renderPick})=>{const visible=picks.filter(p=>!visibleKeys||visibleKeys.includes(p.key));return visible.map((p,i)=>renderPick(p,i+1,visible.map(p=>p.key)));};')
    .replace(/import \{ subscribePickOrderRefresh \} from [^;]+;/, 'const subscribePickOrderRefresh=()=>()=>{};')
    .replace(/import \{ loadPublishedNFLWeek \} from [^;]+;/, 'const loadPublishedNFLWeek=()=>{};')
    .replace(/from ['"]\.\/services\/gamewaireOrder['"]/g, `from '${new URL('../src/services/gamewaireOrder.ts', import.meta.url)}'`)
    .replace(/from ['"]\.\/services\/gamewairePresentation['"]/g, `from '${new URL('../src/services/gamewairePresentation.ts', import.meta.url)}'`)
    .replace(/from ['"]\.\/services\/gamewaireGames['"]/g, `from '${new URL('../src/services/gamewaireGames.ts', import.meta.url)}'`)
    .replace(/import ['"]\.\/gamewaire\.css['"];/, '')
    .replace(/import \{ useEffect, useState \} from ['"]react['"];/, `let slot = 0, states = [], rankingAccess = false; export const fixture = (values, canEditRankings = !!values[0]?.canAnalyze) => { states=values; slot=0; rankingAccess=canEditRankings; }; const useEffect=()=>{}; const useState=(initial)=>[slot in states?states[slot++]:((slot++),typeof initial==='function'?initial():initial),()=>{}];`)
    .replace(/from ['"]react\/jsx-runtime['"]/g, `from '${import.meta.resolve('react/jsx-runtime')}'`)
    .replace(/from ['"]lucide-react['"]/g, `from '${import.meta.resolve('lucide-react')}'`)
    .replace(/import \{[^;]+\} from ['"]\.\/services\/gamewaire['"];/, `    import { defaultSettings, fullAnalysisSettings, isAllowedPickSide, markets, modelVersion, performance, performanceGroups, gamewaireGrade, probabilityGrade, rankTopPicks, pickBlurb, isSoccer, soccerSports, soccerModelVersion } from '${new URL('../supabase/functions/_shared/gamewaire.ts', import.meta.url)}'; const engineRequest=()=>{}; const loadEngineHistory=()=>{};`)
    .replace(/import \{ nbaCalendarDate \} from [^;]+;/, `const nbaCalendarDate=(date=new Date())=>date.toISOString().slice(0,10);`)
    .replace(/import \{ subscribeForegroundRefresh \} from [^;]+;/, 'const subscribeForegroundRefresh=()=>()=>{};');
  const { default: Page, fixture, PickCard, Settlement } = await import(`data:text/javascript;base64,${Buffer.from(component).toString('base64')}`);
  fixture([]);
  const settlement = renderToStaticMarkup(createElement(Settlement, { pick: { id: 'pick', result: 'pending', subject: 'Player' }, refresh() {} }));
  assert.match(settlement, />Hit<\/label>/);
  assert.match(settlement, />Missed<\/label>/);
  assert.match(settlement, />Pending<\/label>/);
  assert.match(settlement, /checked="" value="pending"/);
  assert.match(settlement, /Save result/);
  assert.equal((settlement.match(/type="radio"/g) ?? []).length, 5);
  assert.doesNotMatch(settlement, /Source|reason|Closing|Withdrawn|<select/);
  assert.doesNotMatch(settlement, /Delete game lean/);
  fixture([]);
  const leanSettlement = renderToStaticMarkup(createElement(Settlement, { pick: { id: 'lean', result: 'pending', subject: 'Team', is_game_lean: true }, refresh() {} }));
  assert.match(leanSettlement, /Delete game lean/);
  for (const result of ['win', 'loss', 'push', 'void']) {
    fixture([]);
    const settled = renderToStaticMarkup(createElement(Settlement, { pick: { id: 'pick', result, subject: 'Player' }, refresh() {} }));
    assert.match(settled, new RegExp(`checked="" value="${result}"`));
    assert.match(settled, /value="pending"/, 'Settled picks can be reset to Pending');
  }
  const status = { canAnalyze: true, oddsReady: false, aiReady: false, model: engine.modelVersion, experimental: true };
  fixture([status, [], [], true]);
  const empty = renderToStaticMarkup(createElement(Page));
  assert.match(empty, /role="tablist" aria-label="GamewAIre sections"/);
  assert.match(empty, /id="gai-percentage-tab" role="tab" aria-selected="true" aria-controls="gai-percentage-panel" tabindex="0"/);
  assert.match(empty, /id="gai-bets-tab" role="tab" aria-selected="false" aria-controls="gai-bets-panel" tabindex="-1"/);
  assert.match(empty, /GamewAIre Best Bets and Leans/);
  assert.match(empty, /id="gai-rankings-panel"[^>]*hidden=""/);
  assert.match(empty, /id="gai-bets-panel"[^>]*hidden=""/);
  assert.match(empty, /id="gai-percentage-tab".*id="gai-bets-tab".*id="gai-rankings-tab"/);
  assert.doesNotMatch(empty, /gai-bot-|GameWire player analysis|Player Lab &amp; Props/);
  assert.match(empty, /Prop percentage calculator/);
  const betsState = [status, [], [], true];
  betsState[34] = 'bets';
  fixture(betsState);
  const betsTab = renderToStaticMarkup(createElement(Page));
  assert.match(betsTab, /id="gai-bets-tab" role="tab" aria-selected="true"/);
  assert.match(betsTab, /id="gai-rankings-panel"[^>]*hidden=""/);
  assert.doesNotMatch(betsTab, /id="gai-bets-panel"[^>]*hidden/);
  assert.doesNotMatch(betsTab, /GameWire player analysis|Player Lab &amp; Props/);
  const rankingsState = [status, [], [], true];
  rankingsState[34] = 'rankings';
  fixture(rankingsState);
  const rankingsTab = renderToStaticMarkup(createElement(Page));
  assert.match(rankingsTab, /id="gai-rankings-tab" role="tab" aria-selected="true"/);
  assert.match(rankingsTab, /Admin weekly ranking editor/);
  assert.match(empty, /Download results graphic/);
  assert.doesNotMatch(empty, /gai-stadium-/, 'The stadium background has no logo, pulse or artificial floodlight overlays');
  assert.match(empty, /ANALYSIS ENGINE/);
  assert.match(empty, /class="gai-dashboard"/);
  assert.match(empty, /aria-label="Game filters"/);
  assert.match(empty, /aria-label="Top Picks"/);
  assert.match(empty, /aria-label="How picks are ranked"/);
  assert.match(empty, /Sportsbook analysis is unavailable/);
  assert.match(empty, /No model analyses yet/);
  assert.doesNotMatch(empty, /class="gai-pick/);
  assert.match(empty, /disabled=""[^>]*>Load upcoming games/);
  const candidate = { ...evaluate().picks[0], baseline: 'Early-season 50/50 blend', previousSeasonAverage: 20,
    rotation: { label: 'Core rotation', minutes: 32, involvement: 18 } };
  const stretchCard = renderToStaticMarkup(createElement(PickCard, { pick: { ...candidate, edge: -0.02, ev: -0.04 }, rank: 1, stretch: true, technical: true }));
  assert.match(stretchCard, /Stretch · only you/);
  assert.match(stretchCard, /-2\.0 pp/);
  assert.doesNotMatch(stretchCard, /\+-/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(PickCard, { pick: candidate, rank: 1 })), /Stretch/);
  const bestBet = renderToStaticMarkup(createElement(PickCard, { pick: candidate, rank: 1, bestBet: 'Top Pick' }));
  assert.match(bestBet, /gai-best-bet-banner/);
  assert.match(bestBet, /Gamew<strong>AI<\/strong>re/);
  assert.match(bestBet, /BEST BET/);
  assert.match(bestBet, /#1 Top Pick/);
  assert.doesNotMatch(renderToStaticMarkup(createElement(PickCard, { pick: candidate, rank: 2 })), /BEST BET/);
  const run = { id: 'run', sport: 'NBA', event_id: 'event', event_start: new Date().toISOString(), matchup: 'Away at Home', settings, created_at: quote.updatedAt, status: 'completed', payload: { picks: [candidate], warnings: [] } };
  const pick = { ...candidate, id: 'pick', event_start: quote.start, created_at: quote.updatedAt, push_probability: candidate.pushProbability,
    result: 'loss', data: candidate, closing_american: null, withdrawn: true, revision: 1, is_top_pick: true, is_game_lean: false };
  const memberState = [{ ...status, canAnalyze: false, oddsReady: true }, [run], [pick], true];
  memberState[22] = [{ sport: 'NBA', event_id: 'event', event_start: quote.start, matchup: 'Away at Home', picks: [candidate], published_at: quote.updatedAt }];
  memberState[23] = 'event'; memberState[25] = quote.start.slice(0, 10);
  fixture(memberState);
  const report = renderToStaticMarkup(createElement(Page));
  assert.match(report, /aria-label="GamewAIre quick access"/);
  assert.match(report, /Top Picks &amp; Game Leans/);
  assert.doesNotMatch(report, /Player Lab &amp; Props|GameWire player analysis/);
  assert.match(report, /Results &amp; History/);
  assert.match(report, /class="gai-engine-featured"/);
  assert.match(report, /TOP PUBLISHED ADMIN PICK/);
  assert.match(report, /Saved price/);
  assert.equal((report.match(/class="gai-engine-stat"/g) ?? []).length, 4);
  for (const label of ['Top Picks', 'Game Leans', 'Wire Picks', 'All Picks']) {
    assert.ok(report.includes(`aria-label="View ${label} results"`));
  }
  assert.doesNotMatch(report, /Admin weekly ranking editor/);
  memberState[34] = 'rankings';
  fixture(memberState, true);
  const adminReport = renderToStaticMarkup(createElement(Page));
  assert.match(adminReport, /Admin weekly ranking editor/, 'A non-designated admin can enter rankings');
  assert.doesNotMatch(adminReport, /Admin analysis controls/, 'Ranking access does not grant paid analysis management');
  assert.match(report, /class="gai-pick angle-card gai-best-bet"/);
  assert.match(report, /Book A/);
  assert.match(report, /loss/);
  assert.match(report, /withdrawn/);
  assert.doesNotMatch(report, /Admin analysis controls/);
  assert.doesNotMatch(report, /Arrange published Top Picks/);
  assert.doesNotMatch(report, /Saved analysis reports|Choose up to four member picks/);
  assert.doesNotMatch(report, /Download results graphic/);
  assert.match(report, /Probability grade/);
  assert.doesNotMatch(report, /class="gai-evidence"|Value\/quality score \(not probability\)|class="gai-metrics gai-row-metrics"/, 'Members receive prose, not technical detail boxes');
  assert.doesNotMatch(report, /Brier score|Profit \/ loss|<dt>ROI|<th>ROI|1 unit per recorded pick|Model diagnostics/);
  assert.match(report, /gai-grade-positive/);
  assert.match(report, /32\.0 minutes per game/);
  assert.match(report, /minutes per game recently/);
  assert.match(report, /available prior-season games/);
  assert.match(report, /class="gai-pick-summary" aria-label="Why this pick:/);
  assert.ok(report.includes(`${candidate.subject} averages ${candidate.seasonAverage.toFixed(1)} points`));
  assert.match(report, /GamewAIre&#x27;s selection is/);
  assert.match(report, /<details id="gai-results" class="gai-history">/);
  assert.match(report, /aria-label="GamewAIre results"/);
  assert.match(report, /aria-label="View Top Picks results"/);
  assert.match(report, /aria-label="View Game Leans results"/);
  assert.match(report, /aria-label="View All Picks results"/);
  assert.ok(report.indexOf('GamewAIre results') < report.indexOf('class="gai-dashboard"'));
  const heroEnd = report.indexOf('</header>');
  assert.ok(report.indexOf('class="gai-engine-stat"') < heroEnd);
  assert.ok(report.indexOf('class="gai-engine-featured"') < heroEnd);
  assert.ok(heroEnd < report.indexOf('aria-label="GamewAIre quick access"'));
  assert.match(empty, /Loading recorded results|GamewAIre results/);
  fixture([status, [run], [], true]);
  const admin = renderToStaticMarkup(createElement(Page));
  assert.match(admin, /Profit \/ loss/);
  assert.match(admin, /<dt>ROI/);
  assert.match(admin, /Model diagnostics/);
  assert.match(admin, /Choose up to four props \/ totals/);
  assert.match(admin, /Run analysis · up to 7 credits/);
  assert.match(admin, /reusing a fresh cached report costs 0 credits/);
  const costState = [status, [run], [], true];
  costState[10] = { ...settings, markets: ['player_points'] };
  fixture(costState);
  const propCost = renderToStaticMarkup(createElement(Page));
  assert.match(propCost, /Run analysis · up to 7 credits/, 'Full NBA analysis expands inherited settings to all supported markets');
  costState[10] = { ...settings, markets: ['h2h', 'spreads'] };
  fixture(costState);
  assert.match(renderToStaticMarkup(createElement(Page)), /Run analysis · up to 7 credits/, 'Run analysis expands lean-only settings to full NBA coverage');
  assert.match(admin, /Publish 0\/4 picks/);
  assert.match(admin, /ODDS_API_KEY/);
  assert.match(admin, /<details id="gai-analysis-workspace" class="gai-workspace"><summary>New analysis &amp; settings/);
  assert.match(admin, /aria-label="Soccer game analysis"/);
  assert.match(admin, /aria-label="Soccer leagues"/);
  assert.match(admin, /Soccer games &amp; picks/);
  assert.match(admin, /Pull picks from soccer games/);
  assert.doesNotMatch(report, /aria-label="Soccer game analysis"/, 'Member soccer access must not expose analysis controls');
  assert.match(report, /Published soccer picks/);
  assert.doesNotMatch(admin, /class="feed-warning"[^>]*>This baseline/);
  assert.match(admin, /<summary>Data notes &amp; excluded markets/);
  assert.match(admin, /class="gai-evidence"><summary>Admin stats &amp; source observations/);
  const css = readFileSync(new URL('../src/gamewaire.css', import.meta.url), 'utf8');
  assert.match(css, /\.gai-grade-positive \{ color: #8bf0b3;/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /\.gai-dashboard \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(css, /font-size: 16px/);
  assert.match(css, /\.gai-hero-features b \{ display: none; \}/);
  assert.match(css, /url\('\/bet-stadium-night\.png'\)/);
  assert.doesNotMatch(css, /gai-stadium-|gai-wire-travel/);
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) 94px/);
  const pickSummary = admin.slice(admin.indexOf('<summary class="gai-pick-summary"'), admin.indexOf('</summary>', admin.indexOf('<summary class="gai-pick-summary"')));
  assert.doesNotMatch(pickSummary, /<input|<button/, 'The expandable pick is separate from the admin publication checkbox');
  assert.match(pickSummary, /gai-pick-identity gai-history-pick/, 'Top Picks share the results row identity styling');
  assert.match(pickSummary, /class="gai-history-price"><b>87.4%<\/b><small>Model win probability<\/small><small>\+150 · Book A<\/small>/);
  assert.match(pickSummary, /Probability grade/);
  assert.match(pickSummary, /aria-label="Rank 1"/);
  assert.match(pickSummary, /Atlanta Hawks @ Boston Celtics/);
  assert.doesNotMatch(pickSummary, /gai-rank|gai-metrics|Unvalidated estimate/, 'Closed rows stay compact; expanded content keeps the context and metrics');
  assert.match(admin, /class="gai-pick-context"/);
  assert.match(admin, /Moneyline \(game winner\)/);
  assert.match(admin, /Player props/);
  assert.match(admin, /Admin candidates · unpublished/);
  assert.equal((admin.match(/class="gai-pick angle-card"/g) ?? []).length, 1, 'Selection and evidence share one card, not duplicated rows');
  const scheduledRun = { ...run, event_start: new Date(Date.now() + 60_000).toISOString(),
    payload: { ...run.payload, scheduled: { jobId: 'job', selectionNote: 'Standings-ranked matchup.' },
      teamLean: { qualifies: true, reason: 'Saved overnight lean', pick: { ...candidate, market: 'h2h',
        modelVersion: engine.modelVersion, updatedAt: new Date(Date.now() - 43_200_000).toISOString(),
        dataAt: new Date(Date.now() - 43_200_000).toISOString() } },
      providerUsage: { requestCost: 7, creditsUsed: 21, creditsRemaining: 479, checkedAt: quote.updatedAt } } };
  const scheduledState = [status, [scheduledRun], [], true];
  scheduledState[7] = scheduledRun.event_start.slice(0, 10);
  scheduledState[28] = [{ id: 'batch', sport: 'NBA', game_date: scheduledRun.event_start.slice(0, 10), status: 'ready', note: 'Top three.', error: null }];
  scheduledState[29] = [{ id: 'job', batch_id: 'batch', sport: 'NBA', event_id: 'event', matchup: 'Away at Home', event_start: scheduledRun.event_start, status: 'completed', run_id: 'run' }];
  fixture(scheduledState);
  const scheduledView = renderToStaticMarkup(createElement(Page));
  assert.match(scheduledView, /Scheduled shortlists/);
  assert.match(scheduledView, /Review saved report/);
  assert.match(scheduledView, /<section id="gai-saved-games" class="gai-scheduled" aria-label="Saved analyses">/);
  assert.match(scheduledView, /class="gai-saved-chooser">Saved game<select/);
  assert.match(scheduledView, /<option value="run" selected="">NBA · Away at Home/);
  assert.doesNotMatch(scheduledView, /gai-saved-list|Open saved picks for/);
  assert.match(scheduledView, /<details class="gai-schedule-details"><summary>Scheduled shortlists/);
  assert.match(scheduledView, /<details class="gai-top-pick-tools"><summary>Prop &amp; total candidates/);
  assert.match(scheduledView, /0 credits to view picks and explanations/);
  assert.match(scheduledView, /Overnight shortlist · Standings-ranked matchup/);
  assert.match(scheduledView, /Odds API: 7 credits for this saved request · 479 remaining/);
  assert.match(scheduledView, /Refresh prices &amp; review picks · up to 7 credits/);
  assert.match(scheduledView, /No game lean or Top Pick publishes automatically/);
  const finishedState = scheduledState.slice();
  finishedState[30] = { completed: ['NBA:event'], completionWarning: '' };
  fixture(finishedState);
  const finishedView = renderToStaticMarkup(createElement(Page));
  assert.doesNotMatch(finishedView, /<option value="run"|Review saved report · 0 credits|Review game lean/);
  assert.match(finishedView, /No saved games awaiting review/);
  assert.match(finishedView, /Results &amp; pick history/, 'Published results history remains available');
  assert.match(scheduledView, /Publish game lean · 0 credits/);
  assert.match(scheduledView, /<button>Publish game lean · 0 credits<\/button>/, 'An overnight lean remains publishable without paid refresh');
  assert.match(scheduledView, /These are not live prices/);
  assert.match(scheduledView, /Refresh game lean only · up to 2 credits/);
  assert.match(scheduledView, /Analyze players &amp; full game · up to 7 credits/);
  assert.match(raw, /<ReviewGameLean key=\{`lean:\$\{report\.id\}`\}/, 'Lean review and sibling Top Pick publication have distinct React keys');
  const more = { ...candidate, key: 'top-probability', subject: 'Higher hit estimate', probability: 0.99 };
  const adminState = [status, [{ ...run, payload: { picks: [candidate, more] } }], [], true];
  fixture(adminState);
  const rankedAdmin = renderToStaticMarkup(createElement(Page));
  assert.ok(rankedAdmin.indexOf('Higher hit estimate') < rankedAdmin.indexOf('Player · Over'));
  const nflFilter = [...adminState]; nflFilter[6] = 'NFL';
  fixture(nflFilter);
  const wrongLeague = renderToStaticMarkup(createElement(Page));
  assert.doesNotMatch(wrongLeague, /class="gai-pick angle-card(?: gai-best-bet)?"/, 'Changing league never displays an unrelated saved NBA report');
  const archived = [...adminState]; archived[7] = '2025-01-01';
  fixture(archived);
  assert.doesNotMatch(renderToStaticMarkup(createElement(Page)), /class="gai-pick angle-card(?: gai-best-bet)?"/, 'Report date follows the Eastern game date filter');
  fixture([status, [{ ...run, payload: { picks: [
    { ...candidate, key: 'spread', market: 'spreads', subject: 'Boston Celtics', side: 'Boston Celtics', line: 4.5 },
    { ...candidate, key: 'ml', market: 'h2h', subject: 'Denver Nuggets', side: 'Denver Nuggets', line: null },
  ] } }], [], true]);
  const teamMarkets = renderToStaticMarkup(createElement(Page));
  assert.doesNotMatch(teamMarkets, /aria-label="Select Boston Celtics \+4\.5"/);
  assert.doesNotMatch(teamMarkets, /<h3>Denver Nuggets ML<\/h3>/);
  assert.match(teamMarkets, /Moneylines and spreads belong in Game Leans/);
  assert.doesNotMatch(teamMarkets, /outscored opponents by|lost by|shift the outlook/);
  assert.doesNotMatch(teamMarkets, /Unvalidated estimates, not betting value\. Probability-first; close ties/);
  for (const [market, label] of Object.entries({
    player_points: 'Points', player_rebounds: 'Rebounds', player_assists: 'Assists', player_threes: 'Made threes',
    player_pass_yds: 'Passing yards', player_rush_yds: 'Rushing yards', player_reception_yds: 'Receiving yards', player_receptions: 'Receptions',
  })) {
    fixture([status, [{ ...run, payload: { picks: [{ ...candidate, market, subject: 'Cade Cunningham', line: 7.5, side: 'Over', probability: 0.65 }] } }], [], true]);
    const namedStat = renderToStaticMarkup(createElement(Page));
    assert.ok(namedStat.includes(`<h3>Cade Cunningham · Over 7.5 ${label}</h3>`));
    assert.match(namedStat, /gai-grade-positive">Probability grade B\+/);
  }
  fixture([status, [{ ...run, payload: { picks: [{ ...candidate, probability: 0.49 }] } }], [], true]);
  assert.match(renderToStaticMarkup(createElement(Page)), /gai-grade-neutral">Probability grade C/);
  fixture([status, [{ ...run, payload: { picks: [{
    ...candidate, side: 'Under', market: 'player_assists', line: 7.5, baseline: undefined, rotation: undefined,
    previousSeasonAverage: undefined, risks: [], projection: 4.2, last5: 4, last10: 4.5, seasonAverage: 5.1,
  }] } }], [], true]);
  const under = renderToStaticMarkup(createElement(Page));
  assert.doesNotMatch(under, /averages 5\.1 assists|selection is under 7\.5 assists/, 'Legacy Under candidates cannot be newly selected for publication');
  assert.doesNotMatch(under, /Core rotation|Previous full-season average:|Key limitation:/, 'Reasoning never invents rotation, baseline or risks missing from this pick');
  const navCSS = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  assert.match(navCSS, /font-size: clamp\(9px, 2\.5vw, 11px\)/);
  assert.match(navCSS, /\.primary-nav button > span:last-child[^}]+min-height: 24px/);
  const leanState = memberState.slice();
  leanState[27] = [{ sport: 'NBA', event_id: 'lean-game', event_start: quote.start, matchup: 'Lean game', team_lean: {
    pick: { ...candidate, key: 'lean-game|h2h', eventId: 'lean-game', market: 'h2h', line: null }, qualifies: false, reason: 'Failed value checks. Not a Top Pick.',
  } }];
  leanState[23] = 'lean-game';
  fixture(leanState);
  const leanView = renderToStaticMarkup(createElement(Page));
  assert.match(leanView, /Game Lean · Not a Top Pick/);
  assert.doesNotMatch(leanView, /No published picks yet/);
  assert.equal((leanView.match(/class="gai-pick angle-card(?: gai-best-bet)?"/g) ?? []).length, 1, 'Selecting an unpublished lean game never shows another game\'s published picks');
  assert.match(leanView, /#1 Game Lean/);
  const publishedLean = leanState[27][0].team_lean.pick;
  for (const canAnalyze of [false, true]) {
    for (const result of ['win', 'loss', 'pending', 'push', 'void']) {
      const state = leanState.slice();
      state[0] = { ...status, canAnalyze };
      state[26] = 'published';
      state[2] = [{ ...pick, is_top_pick: false, is_game_lean: true, result, data: publishedLean, american: publishedLean.american }];
      fixture(state);
      const html = renderToStaticMarkup(createElement(Page));
      const publishedArea = html.slice(html.indexOf('<section id="gai-top-picks"'), html.indexOf('<aside class="gai-why'));
      const label = { win: 'Won', loss: 'Lost', pending: 'Pending', push: 'Push', void: 'Void' }[result];
      assert.ok(publishedArea.includes(`gai-result-${result}">${label}`), `Published lean shows ${result}, owner=${canAnalyze}`);
    }
  }
  for (const mismatch of [
    { american: publishedLean.american + 5 },
    { data: { ...publishedLean, book: 'Other book' } },
    { data: { ...publishedLean, modelVersion: 'older-model' } },
    { data: { ...publishedLean, key: 'other-pick' } },
    { is_game_lean: false },
  ]) {
    const state = leanState.slice();
    state[2] = [{ ...pick, is_top_pick: false, is_game_lean: true, result: 'win', data: publishedLean, american: publishedLean.american, ...mismatch }];
    fixture(state);
    const html = renderToStaticMarkup(createElement(Page));
    const publishedArea = html.slice(html.indexOf('<section id="gai-top-picks"'), html.indexOf('<aside class="gai-why'));
    assert.doesNotMatch(publishedArea, /gai-result-win/, 'A different selection, price, book, model or removed lean cannot supply the outcome');
  }
  const nflCandidate = { ...candidate, key: 'nfl-pick', sport: 'NFL', subject: 'NFL Player', market: 'player_pass_yds', line: 250.5 };
  const postingState = memberState.slice();
  postingState[0] = { ...status, canAnalyze: true, oddsReady: true }; postingState[26] = 'published';
  fixture(postingState);
  const postControls = renderToStaticMarkup(createElement(Page, { onCreatePost() {} }));
  assert.match(postControls, /Create Angle post/);
  assert.match(postControls, /Download Instagram Best Bets/);
  assert.match(postControls, /Review and publish in The Angle to send the notification/);
  fixture(memberState);
  assert.doesNotMatch(renderToStaticMarkup(createElement(Page, { onCreatePost() {} })), /Create Angle post|Download Instagram Best Bets/,
    'Only the designated account can create a post from published picks');
  const nbaRecord = { ...pick, sport: 'NBA', event_start: quote.start };
  const nflRecord = { ...pick, id: 'nfl-record', sport: 'NFL', subject: 'NFL Player', market: 'player_pass_yds',
    event_start: quote.start, result: 'win', withdrawn: false, data: nflCandidate };
  const mixed = memberState.slice();
  mixed[2] = [nbaRecord, nflRecord];
  mixed[22] = [...memberState[22], { ...memberState[22][0], sport: 'NFL', event_id: 'nfl', picks: [nflCandidate] }];
  mixed[23] = ''; mixed[24] = 'all';
  fixture(mixed);
  const allSports = renderToStaticMarkup(createElement(Page));
  assert.match(allSports, /aria-label="Published sport"/);
  assert.match(allSports, /aria-pressed="true">All sports/);
  assert.match(allSports, /<h3>NFL Player · Over 250\.5 Passing yards<\/h3>/);
  assert.match(allSports, /class="gai-history-list" aria-label="Published pick history"/);
  assert.match(allSports, /gai-result-win">Won/);
  assert.match(allSports, /gai-result-loss">Lost/);
  assert.match(allSports, /graded from verified final scores and player statistics/);
  assert.match(allSports, /More filters/);
  const leanRecord = { ...nbaRecord, id: 'lean-record', is_top_pick: false, is_game_lean: true, result: 'win' };
  const sharedRecord = { ...nflRecord, is_game_lean: true };
  const sourceState = mixed.slice();
  sourceState[2] = [nbaRecord, leanRecord, sharedRecord];
  for (const [view, count, label, rate] of [['top', 2, 'Top Picks record only', '50.0%'], ['leans', 2, 'Published Game Leans record only', '100.0%'], ['all', 3, 'All published Top Picks, Game Leans and Wire Picks', '66.7%']]) {
    sourceState[33] = view;
    fixture(sourceState);
    const output = renderToStaticMarkup(createElement(Page));
    assert.equal((output.match(/class="gai-history-row"/g) ?? []).length, count);
    assert.match(output, /aria-label="Results type"/);
    assert.ok(output.includes(label));
    assert.ok(output.includes(`<dt>Win rate</dt><dd${view === 'top' ? '' : ' class="gai-hit-rate-positive"'}>${rate}`),
      'Each record calculates its own summary and colors only rates above 50 percent green');
    assert.match(output, /Top Pick \+ Game Lean/);
    assert.match(output, /class="gai-engine-stat"/);
  }
  sourceState[33] = 'automatic';
  sourceState[2] = [...sourceState[2], { ...leanRecord, id: 'automatic-record', is_game_lean: false, is_automatic: true, result: 'loss' }];
  fixture(sourceState);
  const automaticRecord = renderToStaticMarkup(createElement(Page));
  assert.equal((automaticRecord.match(/class="gai-history-row"/g) ?? []).length, 1);
  assert.match(automaticRecord, /Wire Pick<\/span>/);
  assert.match(automaticRecord, /Winner leans grade the winner; spread picks grade the saved spread/);
  sourceState[2] = [nbaRecord, leanRecord, sharedRecord];
  sourceState[33] = 'leans'; sourceState[20] = 'NFL';
  fixture(sourceState);
  assert.equal((renderToStaticMarkup(createElement(Page)).match(/class="gai-history-row"/g) ?? []).length, 1, 'Lean results sport filter is isolated');
  mixed[24] = 'NFL'; mixed[20] = 'NFL';
  mixed[35] = 7; mixed[36] = { season: 2026, week: 7, eventIds: ['nfl'] };
  fixture(mixed);
  const nflOnly = renderToStaticMarkup(createElement(Page));
  assert.equal((nflOnly.match(/class="gai-pick angle-card gai-best-bet"/g) ?? []).length, 1);
  assert.equal((nflOnly.match(/class="gai-history-row"/g) ?? []).length, 1);
  assert.match(nflOnly, /NFL regular-season week/);
  assert.match(nflOnly, /selected="">Week 7/);
  assert.match(nflOnly, /Summary: all NFL history/);
  assert.match(nflOnly, /<dt>Win rate<\/dt><dd class="gai-hit-rate-positive">100\.0%/);
  assert.doesNotMatch(nflOnly, /gai-result-loss">Lost/);
  mixed[21] = '2025-01-01';
  fixture(mixed);
  assert.match(renderToStaticMarkup(createElement(Page)), /No published picks match these filters/);
});

const endpointSource = readFileSync(new URL('../supabase/functions/gamewaire/index.ts', import.meta.url), 'utf8')
  .replace(/if \(import\.meta\.main\) Deno\.serve[^;]+;/, '');
const endpointCode = ts.transpileModule(endpointSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
for (const sport of engine.soccerSports) test(`${sport} on-demand backend targets four aligned player props and a private game lean`, async () => {
  const fixture = endpoint({ configured: true });
  const path = soccer.soccerPaths[sport], league = path.split('/')[1];
  const calls = [];
  const games = Array.from({ length: 12 }, (_, index) => ({
    id: `soccer-game-${index}`, date: new Date(now - (index + 1) * 86400000).toISOString(), season: { year: 2026 },
    competitions: [{ status: { period: 2, type: { name: 'STATUS_FULL_TIME', completed: true } }, competitors: [
      { homeAway: 'home', team: { id: '1', displayName: 'Home' }, score: { value: 1, $ref: `https://sports.core.api.espn.com/v2/sports/${path}/leagues/${league}/scores/1` } },
      { homeAway: 'away', team: { id: '2', displayName: 'Away' }, score: { value: 1, $ref: `https://sports.core.api.espn.com/v2/sports/${path}/leagues/${league}/scores/2` } },
    ] }],
  }));
  const fetcher = async input => {
    const url = String(input); calls.push(url);
    if (url.includes('api.the-odds-api.com')) {
      assert.ok(url.includes(sources.oddsSport[sport]));
      assert.ok(!url.includes('spreads'));
      return Response.json({ id: 'event', home_team: 'Home', away_team: 'Away', commence_time: quote.start,
        bookmakers: [{ key: 'book', markets: [
          { key: 'h2h', last_update: quote.updatedAt, outcomes: [{ name: 'Home', price: 150 }, { name: 'Away', price: 150 }, { name: 'Draw', price: 300 }] },
          { key: 'player_shots', last_update: quote.updatedAt, outcomes: [{ name: 'Over', description: 'Player', point: .5, price: 200 }, { name: 'Under', description: 'Player', point: .5, price: -240 }] },
        ] }] });
    }
    assert.ok(url.includes(path));
    if (url.includes('/scoreboard')) return Response.json({ events: [{ id: 'espn-event', date: quote.start, season: { year: 2026 },
      competitions: [{ status: { type: { state: 'pre' } }, competitors: games[0].competitions[0].competitors }] }] });
    if (url.includes('/schedule')) return Response.json({ season: { year: 2026 }, events: games });
    const game = games.find(game => url.includes(game.id));
    return Response.json({ header: { id: game.id, competitions: [{ ...game.competitions[0], date: game.date }] },
      rosters: [{ team: { id: '1' }, roster: [{ athlete: { id: 'verified-player', displayName: 'Player' },
        stats: [{ name: 'appearances', value: 1 }, { name: 'totalShots', value: 3 }] }] }] });
  };
  const response = await fixture.run({ action: 'analyze', sport, eventId: 'event', settings: { ...engine.defaultSettings, markets: ['h2h', 'player_shots'] } }, true, fetcher);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.run.payload.modelVersion, engine.soccerModelVersion);
  assert.equal(body.run.payload.coverage.league, sport);
  assert.equal(body.run.payload.playerPropMinimum, 4);
  assert.equal(body.run.payload.pickLayoutVersion, 'one-lean-four-props-v1');
  assert.ok(body.run.payload.teamLean.pick.pushProbability === 0);
  assert.ok(body.run.payload.picks.some(pick => pick.market === 'player_shots' && pick.identifiers.playerId === 'verified-player'));
  assert.equal(calls.filter(url => url.includes('api.the-odds-api.com')).length, 1);
  assert.ok(fixture.rpc.some(call => call.name === 'gamewaire_claim'));
  assert.ok(fixture.rpc.some(call => call.name === 'gamewaire_analysis_lock'));
  assert.ok(fixture.rpc.some(call => call.name === 'gamewaire_finish'));
  assert.ok(fixture.rpc.every(call => !call.name.includes('publish') && !call.name.includes('schedule')));
});
function endpoint({ role = 'admin', allowed = role === 'admin' || role === 'owner', configured = false, failClaim = false, creditBudget = true, publicationVersion = engine.modelVersion, publicationPicks = [], eventCache = null, scheduledJob = null, cachedRun = null, lockBusy = false,
  publicationSport = 'NBA', publicationAlignment = null, savedSimulation,
  scoreboardRows = [], scoreboardError = null, scoreboardJobs = [], scoreboardJobsError = null, learningErrors = [],
  settlementPick = { event_start: new Date(now - 86400000).toISOString(), american: -110, line: 20.5 }, settlementConflict = false } = {}) {
  const rpc = [], tables = [], fetches = [], writes = [], env = { get: (name) => ({
    SUPABASE_URL: 'https://test.supabase.co', SUPABASE_ANON_KEY: 'public-fixture', SUPABASE_SERVICE_ROLE_KEY: 'fixture-service',
    GAMEWIRE_CRON_SECRET: 'fixture-cron',
    ...(configured ? { ODDS_API_KEY: 'fixture-odds' } : {}),
  })[name] };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'admin-fixture' } }, error: null }) },
    from(table) {
      tables.push(table);
      const builder = {
        select: (columns) => { builder.columns = columns; return builder; }, eq: () => builder, order: () => builder, limit: () => builder, lt: () => builder,
        gt: () => builder, gte: () => builder, in: () => builder, or: () => builder, is: () => builder, lte: () => builder, abortSignal: () => builder,
        range: (first, last) => { builder.first = first; builder.last = last; return builder; }, returns: () => builder,
        update: (value) => { writes.push({ table, value }); return builder; }, insert: (value) => { builder.value = value; return builder; },
        upsert: () => builder,
        delete: () => builder,
        maybeSingle: async () => ({ data: table === 'livewire_roles' ? { role }
          : table === 'gamewaire_picks' ? settlementConflict ? null : { id: 'pick' }
          : table === 'sports_resources' ? eventCache
          : table === 'gamewaire_runs' && builder.columns === 'payload,sport,event_start' ? { sport: publicationSport, event_start: quote.start,
            payload: { modelVersion: publicationVersion, picks: publicationPicks, simulationAlignment: publicationAlignment } }
          : table === 'gamewaire_runs' ? cachedRun : null, error: null }),
        single: async () => ({ data: table === 'gamewaire_picks' ? settlementPick : { ...builder.value, id: 'run-fixture' }, error: null }),
        then: (resolve) => Promise.resolve({ data: table === 'gamewaire_runs' && builder.columns?.includes('event_start,payload,status')
          ? scoreboardRows.slice(builder.first, builder.last + 1) : table === 'gamewaire_runs' ? [] : table === 'gamewaire_schedule_jobs' ? scoreboardJobs : table === 'gamewaire_picks' ? [] : null,
          error: table === 'gamewaire_runs' ? scoreboardError : table === 'gamewaire_schedule_jobs' ? scoreboardJobsError
            : table === 'gamewaire_picks' ? learningErrors.shift() ?? null : null }).then(resolve),
      };
      return builder;
    },
    rpc: async (name, args) => {
      if (name === 'gamewaire_can_admin') return { data: allowed, error: null };
      rpc.push({ name, args }); return { data: name === 'gamewaire_reserve_credits' ? creditBudget : name === 'gamewaire_claim' ? !failClaim
      : name === 'gamewaire_analysis_lock' ? lockBusy ? null : 'lock-fixture'
      : name === 'gamewaire_schedule_claim' ? scheduledJob : null, error: null }; },
  };
  const fetcher = async (url) => {
    fetches.push(String(url));
    return Response.json({ id: 'event', home_team: quote.home, away_team: quote.away, commence_time: quote.start,
      bookmakers: [{ key: 'book', title: 'Book', markets: [{ key: 'player_points', last_update: quote.updatedAt,
        outcomes: [{ name: 'Over', description: 'Player', point: 20.5, price: 150 }, { name: 'Under', description: 'Player', point: 20.5, price: -180 }] }] }] });
  };
  const context = vm.createContext({ exports: {}, Response, Request, URL, AbortSignal, Error, Date: class extends Date { static now() { return now; } }, console,
    require(name) {
      if (name.startsWith('npm:')) return { createClient: () => client };
      if (name.includes('gamewirePickLearning')) return pickLearningTools;
      if (name.includes('nflTouchdownOdds')) return touchdownOdds;
      if (name.includes('gamewaireSettlement')) return settlementTools;
      if (name.includes('gamewaireAutomaticPicks')) return automaticTools;
      if (name.includes('gamewaireSchedule')) return { ...schedule, planScheduledAnalyses: async () => {} };
      if (name.includes('gamewaireScoreboard')) return scoreboard;
      if (name.includes('nflSimulationBackend')) return { ...simulationBackend, savedNFLGameSimulation: async () => savedSimulation };
      if (name.includes('nflSimulationAlignment')) return simulationAlignment;
      if (name.includes('gamewaireSoccer')) return soccer;
      if (name.includes('gamewaireSources')) return { ...sources, resolveMatchup: async () => ({}), collectEvidence: async (quotes) => ({
        evidence: new Map(quotes.map((q) => [q.key, evidence])), warnings: [], coverage: {},
      }) };
      return engine;
    },
  });
  vm.runInContext(endpointCode, context);
  return { rpc, tables, fetches, writes,
    cron: (body = { action: 'scheduled' }, secret = 'fixture-cron', customFetcher = fetcher) => context.exports.handleGamewaire(new Request('https://test/engine', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-gamewire-cron-secret': secret }, body: JSON.stringify(body),
    }), env, customFetcher),
    run: (body, auth = true, customFetcher = fetcher) => context.exports.handleGamewaire(new Request('https://test/engine', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: 'Bearer fixture' } : {}) }, body: JSON.stringify(body),
  }), env, customFetcher), exports: context.exports };
}
test('Publication rejects saved Under candidates without changing existing published results', async () => {
  const api = endpoint({ publicationPicks: [{ ...quote, key: 'under', side: 'Under' }, { ...quote, key: 'over' }] });
  const body = { action: 'publish', runId: '00000000-0000-4000-8000-000000000001', keys: ['under'] };
  const rejected = await api.run(body);
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /Under selections cannot/);
  assert.ok(!api.rpc.some(call => call.name === 'gamewaire_publish'));
  assert.equal((await api.run({ ...body, keys: ['over'] })).status, 200);
  assert.equal(api.writes.length, 0, 'Policy enforcement does not edit historical picks');
});
test('NFL publication and cache reuse require the exact saved simulation revision, without depending on JSON field order', async () => {
  const forecast = { status: 'ready', eventId: '123', version: 'test-model', forecastAt: new Date(now - 60000).toISOString(),
    scenarios: [{ id: 'one:two', issue: null, home: {}, away: {} }] };
  const stamp = simulationAlignment.simulationAlignmentStamp(forecast);
  const publicationAlignment = Object.fromEntries(Object.entries(stamp).reverse());
  const options = { publicationSport: 'NFL', publicationAlignment, savedSimulation: forecast };
  const body = { action: 'publish', runId: '00000000-0000-4000-8000-000000000001', keys: ['over'] };
  const current = endpoint(options);
  assert.equal((await current.run(body)).status, 200);
  assert.equal(current.fetches.length, 0);
  const changed = endpoint({ ...options, savedSimulation: { ...forecast, forecastAt: new Date(now).toISOString() } });
  assert.equal((await changed.run(body)).status, 409);
  assert.equal((await changed.run({ action: 'publishLean', runId: body.runId })).status, 409);
  assert.ok(!changed.rpc.some(row => row.name.startsWith('gamewaire_publish')));
  const cacheSettings = { ...engine.defaultSettings, markets: ['h2h', 'spreads'] };
  const cachedRun = { id: body.runId, sport: 'NFL', event_id: 'event', event_start: quote.start,
    created_at: new Date(now - 1000).toISOString(), status: 'no_qualifying', settings: cacheSettings,
    payload: { modelVersion: engine.modelVersion, playerPropMinimum: 0, picks: [], simulationAlignment: publicationAlignment, anytimeTouchdownOddsVersion: 'pregame-v1' } };
  const request = { action: 'analyze', sport: 'NFL', eventId: 'event', settings: cacheSettings };
  const cache = endpoint({ configured: true, cachedRun, savedSimulation: forecast });
  assert.equal((await (await cache.run(request)).json()).cached, true);
  assert.equal(cache.fetches.length, 0);
  const stale = endpoint({ configured: true, cachedRun, savedSimulation: { ...forecast, forecastAt: new Date(now).toISOString() } });
  assert.notEqual((await (await stale.run(request)).json()).cached, true);
  assert.equal(stale.fetches.length, 1);
});
test('NFL events endpoint ignores date restriction and returns the full upcoming slate in kickoff order', async () => {
  const events = [
    { id: 'next-week', home: 'Home', away: 'Away', start: new Date(now + 10 * 86400000).toISOString() },
    { id: 'sunday', home: 'Home', away: 'Away', start: new Date(now + 5 * 86400000).toISOString() },
    { id: 'finished', home: 'Home', away: 'Away', start: new Date(now - 86400000).toISOString() },
  ];
  const api = endpoint({ configured: true, eventCache: { payload: { events }, updated_at: new Date(now).toISOString() } });
  const response = await api.run({ action: 'events', sport: 'NFL' });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).events.map(event => event.id), ['sunday', 'next-week']);
  assert.equal(api.fetches.length, 0, 'Cached game loading makes no odds analysis calls');
});
test('automatic published-result cron needs the job secret, not an odds subscription or admin browser', async () => {
  const fixture = endpoint({ allowed: false, configured: false });
  const response = await fixture.cron({ action: 'settlePublished' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).checked, 0);
  assert.equal(fixture.fetches.length, 0);
  assert.equal(fixture.rpc.length, 0);
  assert.equal((await fixture.cron({ action: 'settlePublished' }, 'wrong')).status, 401);
  assert.equal((await fixture.run({ action: 'settlePublished' })).status, 403);
  const failedScan = endpoint({ allowed: false, scoreboardError: { message: 'Unavailable' } });
  const partial = await failedScan.cron({ action: 'settlePublished' });
  assert.equal(partial.status, 207);
  const diagnostic = await partial.json();
  assert.equal(diagnostic.checked, 0, 'Result grading still runs if automatic registration fails');
  assert.match(diagnostic.issues[0], /Could not load upcoming automatic-pick slates/);
});

test('Member scoreboard shortlist ranks every saved matchup, records only selected pregame picks, and never requests odds', async () => {
  const base = evaluate().picks[0];
  const rows = Array.from({ length: 5 }, (_, index) => {
    const pick = { ...base, key: `team-${index}`, market: 'h2h', subject: quote.home,
      identifiers: { espnEventId: `espn-${index}` }, probability: .6 + index / 100, conservativeEV: .1 - index / 100, risks: ['Uncalibrated'] };
    return { event_id: `provider-${index}`, event_start: quote.start, status: 'completed',
      payload: { modelVersion: engine.modelVersion, teamLean: { pick, qualifies: index !== 4 } } };
  });
  test('NBA analysis saves a separate winner estimate even when a spread qualifies and the moneyline fails value screens', () => {
    const moneyline = { ...quote, key: 'event|h2h|Boston', market: 'h2h', subject: quote.home, side: quote.home, line: null, american: -3000, noVig: .9 };
    const spread = { ...moneyline, key: 'event|spreads|Boston', market: 'spreads', line: -20.5, american: 150, noVig: .5 };
    const report = evaluate([moneyline, spread], evidence, { ...settings, markets: ['h2h', 'spreads'] });
    assert.equal(report.winnerLean.pick.market, 'h2h');
    assert.equal(report.winnerLean.qualifies, true);
    assert.equal(report.teamLean.pick.market, 'h2h');
    assert.ok(report.picks.some(pick => pick.key === moneyline.key), 'The highest-probability supported side remains eligible despite negative EV');
  });
  test('NBA daily coverage fills three distinct games with labeled winner leans, but short slates get one winner total', () => {
    const base = evaluate([{ ...quote, market: 'h2h', line: null, subject: quote.home, side: quote.home }]).picks[0];
    const picks = Array.from({ length: 4 }, (_, i) => ({ ...base, key: `daily-${i}`, eventId: `provider-${i}`,
      identifiers: { espnEventId: `nba-${i}` }, probability: .65 + i * .04 }));
    const winners = picks.slice(1).map(pick => ({ pick: { ...pick, ev: -.1, edge: -.05, conservativeEV: -.3 }, qualifies: true }));
    const result = scoreboard.scoreboardPicks([picks[0]], now, { nbaGames: 4, winnerLeans: [...winners, winners[0]] });
    assert.equal(result.length, 3);
    assert.equal(new Set(result.map(pick => pick.eventId)).size, 3);
    assert.equal(result[0].label, 'GamewAIre Pick');
    assert.deepEqual(result.map(pick => pick.eventId), ['nba-3', 'nba-2', 'nba-1']);
    assert.ok(result.every(pick => pick.label === 'GamewAIre Pick' && !/value-qualified/.test(pick.reason)));
    for (const count of [1, 2]) {
      const short = scoreboard.scoreboardPicks([], now, { nbaGames: count, winnerLeans: winners.slice(0, count) });
      assert.equal(short.length, 1);
      assert.equal(short[0].eventId, `nba-${count}`);
      assert.match(short[0].reason, /ML/);
    }
    const stale = structuredClone(winners[0]); stale.pick.dataAt = stale.pick.start;
    const missing = structuredClone(winners[1]); missing.pick.samples = [];
    assert.equal(scoreboard.scoreboardPicks([], now, { nbaGames: 3, winnerLeans: [stale, missing] }).length, 0);
    assert.equal(scoreboard.scoreboardPicks(picks, now, { nbaGames: 0, winnerLeans: winners }).length, 0);
  });
  test('Pending NBA games count toward daily coverage without triggering the 1–2-game rule or additional paid requests', async () => {
    const base = evaluate([{ ...quote, market: 'h2h', line: null, subject: quote.home, side: quote.home }]).picks[0];
    const rows = [0, 1].map(i => ({ event_id: `provider-${i}`, event_start: quote.start, status: 'no_qualifying',
      payload: { modelVersion: engine.modelVersion, winnerLean: { qualifies: true,
        pick: { ...base, key: `winner-${i}`, identifiers: { espnEventId: `nba-${i}` }, ev: -.1, edge: -.05, conservativeEV: -.3 } } } }));
    const api = endpoint({ role: 'member', scoreboardRows: rows,
      scoreboardJobs: [{ event_id: 'provider-2', event_start: quote.start, status: 'pending' }] });
    const response = await (await api.run({ action: 'scoreboardPicks', sport: 'NBA', firstDate: '2026-10-28', lastDate: '2026-10-28' })).json();
    assert.equal(response.dailyTarget, 3);
    assert.equal(response.picks.length, 2);
    assert.equal(response.pendingGames, 1);
    assert.deepEqual(api.fetches, []); assert.deepEqual(api.writes, []);
    assert.equal(api.rpc.length, 2);
    assert.ok(api.rpc.every(call => call.name === 'gamewaire_track_automatic_pick'));
  });
  const api = endpoint({ role: 'member', scoreboardRows: rows });
  const response = await api.run({ action: 'scoreboardPicks', sport: 'NBA', firstDate: '2026-10-28', lastDate: '2026-10-28' });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.analyzedGames, 5);
  assert.equal(body.upcomingAnalyzedGames, 5);
  assert.deepEqual(body.picks.map(pick => pick.eventId), ['espn-3', 'espn-2', 'espn-1']);
  assert.deepEqual(Object.keys(body.picks[0]).sort(), ['eventId', 'evidenceAt', 'label', 'market', 'opponent', 'rank', 'reason', 'savedAt', 'start', 'team']);
  assert.match(body.picks[0].reason, /to win outright/);
  assert.doesNotMatch(body.picks[0].reason, /conservative expected value|uncalibrated|Saved pregame price/);
  assert.deepEqual(api.fetches, []);
  assert.deepEqual(api.writes, []);
  assert.equal(api.rpc.length, 3);
  assert.ok(api.rpc.every(call => call.name === 'gamewaire_track_automatic_pick'));
  assert.ok(api.tables.every(table => ['gamewaire_runs', 'gamewaire_schedule_jobs'].includes(table)));
  const failed = { ...rows[3], payload: { error: 'Provider unavailable' }, status: 'provider_error' };
  const refreshed = endpoint({ role: 'member', scoreboardRows: [failed, ...rows] });
  const fewer = await refreshed.run({ action: 'scoreboardPicks', sport: 'NBA', firstDate: '2026-10-28', lastDate: '2026-10-28' });
  assert.ok(!(await fewer.json()).picks.some(pick => pick.eventId === 'espn-3'), 'A failed latest attempt cannot resurrect an older qualifying report');
});
test('Learning-history failures stop analysis before reserving credits or fetching paid odds', async () => {
  const error = { code: '57014', message: 'statement timeout' };
  const api = endpoint({ configured: true, learningErrors: [error, error] });
  const response = await api.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /learning history/);
  assert.deepEqual(api.fetches, []);
  assert.ok(!api.rpc.some(call => call.name === 'gamewaire_reserve_credits'));
  assert.equal(api.tables.filter(table => table === 'gamewaire_picks').length, 2);
  const recovered = endpoint({ configured: true, learningErrors: [error, null] });
  assert.equal((await recovered.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings })).status, 200);
  assert.equal(recovered.fetches.length, 1, 'Only the database read is retried, never the paid odds request');
});
test('Started games retain earlier successful pregame analyses after a failed refresh, without hiding failures or writing new forecasts', async () => {
  const started = new Date(now - 60_000).toISOString();
  const base = evaluate([{ ...quote, market: 'h2h', line: null, subject: quote.home, side: quote.home }]).picks[0];
  const pick = { ...base, start: started, updatedAt: new Date(now - 180_000).toISOString(), dataAt: new Date(now - 120_000).toISOString(),
    identifiers: { espnEventId: 'saved-game' } };
  const saved = { id: 'saved-run', event_id: 'provider', event_start: started, status: 'completed',
    payload: { modelVersion: engine.modelVersion, teamLean: { qualifies: true, pick } } };
  const failed = { ...saved, status: 'provider_error', payload: { error: 'Learning-history database timed out' } };
  const body = { action: 'scoreboardPicks', sport: 'NBA', firstDate: '2026-10-27', lastDate: '2026-10-27' };
  const jobs = [{ event_id: 'provider', event_start: started, status: 'failed' }];
  const api = endpoint({ role: 'member', scoreboardRows: [failed, saved], scoreboardJobs: jobs });
  const result = await (await api.run(body)).json();
  assert.equal(result.analyzedGames, 1);
  assert.equal(result.failedGames, 0);
  assert.equal(result.failedRefreshGames, 1);
  assert.equal(result.picks[0].eventId, 'saved-game');
  assert.equal(result.picks[0].evidenceAt, pick.dataAt);
  assert.deepEqual(api.fetches, []);
  assert.deepEqual(api.writes, []);
  assert.deepEqual(api.rpc, [], 'Started-game recovery does not record new automatic picks');
  for (const payload of [{ modelVersion: 'older-model' }, { modelVersion: engine.modelVersion }]) {
    const changed = endpoint({ role: 'member', scoreboardRows: [failed, { ...saved, payload }], scoreboardJobs: jobs });
    const response = await (await changed.run(body)).json();
    assert.deepEqual(response.picks, [], 'No unsupported winner is invented');
    assert.equal(response.failedRefreshGames, payload.modelVersion === engine.modelVersion ? 1 : 0);
  }
  const missing = endpoint({ role: 'member', scoreboardRows: [failed], scoreboardJobs: jobs });
  const missingResult = await (await missing.run(body)).json();
  assert.equal(missingResult.failedGames, 1);
  assert.equal(missingResult.failedRefreshGames, 0);
});
test('Scoreboard summaries paginate saved reports, reject invalid slate scopes and report storage failures', async () => {
  const rows = Array.from({ length: 501 }, (_, index) => ({ event_id: String(index), event_start: quote.start,
    status: 'no_qualifying', payload: { modelVersion: engine.modelVersion } }));
  const api = endpoint({ role: 'member', scoreboardRows: rows });
  const valid = { action: 'scoreboardPicks', sport: 'NBA', firstDate: '2026-10-28', lastDate: '2026-10-28' };
  const response = await api.run(valid);
  assert.deepEqual((await response.json()).picks, []);
  assert.equal(api.tables.filter(table => table === 'gamewaire_runs').length, 2);
  for (const patch of [{ firstDate: 'invalid' }, { firstDate: '2026-02-30' }, { lastDate: '2026-10-29' },
    { sport: 'NFL', lastDate: '2026-11-04' }, { sport: 'MLB' }]) {
    assert.equal((await api.run({ ...valid, ...patch })).status, 400);
  }
  assert.equal((await api.run(valid, false)).status, 401);
  const broken = endpoint({ role: 'member', scoreboardError: { message: 'Unavailable' } });
  assert.equal((await broken.run(valid)).status, 502);
  const progress = endpoint({ role: 'member', scoreboardJobs: [
    { event_id: 'a', event_start: quote.start, status: 'pending' },
    { event_id: 'b', event_start: quote.start, status: 'running' },
    { event_id: 'b', event_start: quote.start, status: 'running' },
    { event_id: 'c', event_start: quote.start, status: 'failed' },
    { event_id: 'other-day', event_start: '2026-10-29T23:00:00Z', status: 'pending' },
  ] });
  const coverage = await (await progress.run(valid)).json();
  assert.equal(coverage.pendingGames, 2);
  assert.equal(coverage.failedGames, 1);
  assert.equal(coverage.analyzedGames, 0);
  const unavailable = endpoint({ role: 'member', scoreboardJobsError: { message: 'Progress unavailable' } });
  assert.equal((await unavailable.run(valid)).status, 502);
});
test('Full NFL analysis upgrades inherited lean-only settings before cache and provider requests while explicit lean refresh stays cheap', async () => {
  const leanSettings = { ...engine.defaultSettings, markets: ['h2h', 'spreads'] };
  const full = engine.fullAnalysisSettings(leanSettings, 'NFL');
  assert.deepEqual(full.markets, [...engine.markets.NFL]);
  assert.deepEqual(leanSettings.markets, ['h2h', 'spreads']);
  assert.deepEqual(engine.fullAnalysisSettings(leanSettings, 'NBA').markets, [...engine.markets.NBA]);
  const sunday = '2026-11-01T18:00:00Z';
  const cachedRun = { id: 'lean-cache', sport: 'NFL', event_id: 'event', event_start: sunday, created_at: new Date(now - 1000).toISOString(),
    settings: leanSettings, status: 'no_qualifying', payload: { modelVersion: engine.modelVersion, playerPropMinimum: 0, picks: [] } };
  const api = endpoint({ configured: true, cachedRun });
  let requested;
  const fetcher = async (url) => {
    requested = new URL(url).searchParams.get('markets');
    return Response.json({ id: 'event', home_team: quote.home, away_team: quote.away, commence_time: sunday,
      bookmakers: [{ key: 'book', title: 'Book', markets: ['One', 'Two', 'Three'].map((name) => ({
        key: 'player_pass_yds', last_update: quote.updatedAt, outcomes: [
          { name: 'Over', description: name, point: 20.5, price: -110 },
          { name: 'Under', description: name, point: 20.5, price: -110 },
        ],
      })) }] });
  };
  const response = await api.run({ action: 'analyze', sport: 'NFL', eventId: 'event', settings: leanSettings, fullAnalysis: true }, true, fetcher);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.notEqual(body.cached, true, 'Fresh lean-only cache must not swallow a full-player request');
  assert.equal(body.run.payload.playerPropMinimum, 4, 'Every full game targets four distinct props');
  assert.equal(body.run.payload.picks.filter((pick) => pick.market.startsWith('player_')).length, 0, 'Missing saved simulation blocks conflicting NFL props');
  for (const market of full.markets) assert.ok(requested.split(',').includes(market));
  const leanOnly = endpoint({ configured: true });
  await leanOnly.run({ action: 'analyze', sport: 'NFL', eventId: 'event', settings: leanSettings }, true, fetcher);
  assert.equal(requested, 'h2h,spreads', 'Explicit lean-only requests do not spend credits on props');
});
test('Endpoint requires authentication/admin access and honestly reports unconfigured providers', async () => {
  const api = endpoint();
  assert.equal((await api.run({ action: 'status' }, false)).status, 401);
  const status = await (await api.run({ action: 'status' })).json();
  assert.equal(status.oddsReady, false); assert.equal(status.aiReady, false);
  assert.equal((await api.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings })).status, 503);
  assert.equal(api.fetches.length, 0, 'No invented response or paid call without credentials');
  const member = endpoint({ role: 'member', configured: true });
  assert.equal((await member.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings })).status, 403);
  assert.equal(member.fetches.length, 0);
  assert.equal((await member.run({ action: 'publish', runId: '00000000-0000-0000-0000-000000000001', keys: [quote.key] })).status, 403);
});
test('Hit/Missed/Pending result logging preserves metadata, clears pending settlement time and keeps conflict guards', async () => {
  const body = { action: 'settle', id: '00000000-0000-0000-0000-000000000001', revision: 1 };
  for (const result of ['win', 'loss', 'pending']) {
    const api = endpoint();
    assert.equal((await api.run({ ...body, result })).status, 200);
    const update = api.writes.find(({ table }) => table === 'gamewaire_picks').value;
    assert.equal(update.result, result);
    assert.equal(update.revision, 2);
    if (result === 'pending') assert.equal(update.settled_at, null);
    else assert.ok(Number.isFinite(Date.parse(update.settled_at)));
    for (const field of ['settlement_note', 'withdrawn', 'closing_american', 'closing_line', 'closing_at']) {
      assert.equal(field in update, false, `Simple logging preserves historical ${field}`);
    }
    assert.equal(api.fetches.length, 0);
  }
  assert.equal((await endpoint().run({ ...body, result: 'invented' })).status, 400);
  assert.equal((await endpoint({ settlementConflict: true }).run({ ...body, result: 'win' })).status, 409);
  assert.equal((await endpoint({ settlementConflict: true }).run({ ...body, result: 'pending' })).status, 409);
  assert.equal((await endpoint({ settlementPick: { event_start: quote.start } }).run({ ...body, result: 'win' })).status, 400);
  assert.equal((await endpoint({ allowed: false }).run({ ...body, result: 'win' })).status, 403);
  assert.equal((await endpoint({ allowed: false }).run({ ...body, result: 'pending' })).status, 403);
});
test('Owner can delete an exact lean revision without provider calls; invalid requests are rejected', async () => {
  const api = endpoint();
  const id = '00000000-0000-0000-0000-000000000001';
  assert.equal((await api.run({ action: 'deleteLean', id, revision: 2 })).status, 200);
  const deletion = api.rpc.find(({ name }) => name === 'gamewaire_delete_lean');
  assert.equal(deletion.args.target_pick, id);
  assert.equal(deletion.args.expected_revision, 2);
  assert.equal(api.fetches.length, 0);
  assert.equal((await api.run({ action: 'deleteLean', id })).status, 400);
  assert.equal((await api.run({ action: 'deleteLean', id: 'invalid', revision: 2 })).status, 400);
});
test('Other admins and owners have member-only GamewAIre access with no paid requests or writes', async () => {
  for (const role of ['admin', 'owner', 'member']) {
    const api = endpoint({ role, allowed: false, configured: true });
    const status = await (await api.run({ action: 'status' })).json();
    assert.equal(status.canAnalyze, false);
    for (const action of ['events', 'report', 'analyze', 'publish', 'publishLean', 'deleteLean', 'settle']) {
      assert.equal((await api.run({ action })).status, 403, `${role}: ${action}`);
    }
    assert.equal(api.fetches.length, 0);
    assert.equal(api.writes.length, 0);
    assert.equal(api.rpc.length, 0);
  }
});
test('Opening even an old saved automatic analysis returns its original picks without provider calls or budget claims', async () => {
  const cachedRun = { id: '00000000-0000-0000-0000-000000000001', status: 'completed',
    event_start: '2025-01-01T00:00:00Z', payload: { scheduled: { jobId: 'old-job' }, picks: [{ key: 'saved-pick' }] } };
  const api = endpoint({ cachedRun, configured: false });
  for (let attempt = 0; attempt < 3; attempt++) {
    const response = await api.run({ action: 'report', runId: cachedRun.id });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).run, cachedRun);
  }
  assert.equal(api.fetches.length, 0, 'No Odds API or ESPN request to open saved picks');
  assert.equal(api.rpc.length, 0, 'No budget claim, paid analysis, or refresh');
  assert.equal(api.writes.length, 0);
});
test('Publication is admin-only, rejects invalid counts, and uses the transactional publication RPC', async () => {
  const api = endpoint();
  const runId = '00000000-0000-0000-0000-000000000001';
  for (const keys of [[], [quote.key, quote.key], [1], ['a', 'b', 'c', 'd', 'e']]) {
    assert.equal((await api.run({ action: 'publish', runId, keys })).status, 400);
  }
  assert.equal((await api.run({ action: 'publish', runId, keys: [quote.key] })).status, 200);
  assert.equal(api.rpc.at(-1).name, 'gamewaire_publish');
  assert.equal(api.rpc.at(-1).args.selected_keys[0], quote.key);
  assert.equal(api.fetches.length, 0, 'Publishing a prepared report never triggers a paid call');
  const legacy = endpoint({ publicationVersion: 'empirical-baseline-v2' });
  const result = await legacy.run({ action: 'publish', runId, keys: [quote.key] });
  assert.equal(result.status, 400);
  assert.match((await result.json()).error, /older model/);
  assert.equal(legacy.rpc.length, 0);
});
test('Endpoint rate limits before paid API calls and persists deterministic complete reports transactionally', async () => {
  const limited = endpoint({ configured: true, failClaim: true });
  const limitedResponse = await limited.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings });
  assert.equal(limitedResponse.status, 429);
  const limit = await limitedResponse.json();
  assert.equal(limit.retryAt, '2026-10-27T19:00:00.000Z');
  assert.match(limit.error, /Hourly analysis limit/);
  assert.match(limit.error, /Saved reports, published picks and game lists are still available/);
  assert.equal(limited.fetches.length, 0);
  const api = endpoint({ configured: true });
  const response = await api.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.run.status, 'completed');
  assert.equal(body.run.payload.playerPropMinimum, 4);
  assert.ok(Array.isArray(body.run.payload.stretchKeys));
  assert.ok(body.run.payload.warnings.some((warning) => warning.includes('Fewer than 4 distinct players')));
  assert.equal(api.rpc.at(-1).name, 'gamewaire_finish');
  assert.ok(api.rpc.at(-1).args.candidates.length > 0);
  const requested = new URL(api.fetches[0]);
  assert.ok(requested.searchParams.get('markets').split(',').includes('h2h'));
  assert.ok(requested.searchParams.get('markets').split(',').includes('spreads'));
  assert.ok(body.run.payload.warnings.some((warning) => warning.includes('OPENAI_API_KEY')));
  const filtered = await endpoint({ configured: true }).run({ action: 'analyze', sport: 'NBA', eventId: 'event',
    settings: { ...settings, markets: ['player_points'], player: 'No matching player' } });
  assert.equal(filtered.status, 200);
  assert.equal((await filtered.json()).run.status, 'no_qualifying', 'An empty player filter is an abstention, not a provider failure');
});
test('NFL primetime uses the four-prop target and excludes props without a matching saved simulation', async () => {
  const api = endpoint({ configured: true });
  const response = await api.run({ action: 'analyze', sport: 'NFL', eventId: 'event',
    settings: { ...engine.defaultSettings, markets: ['player_receptions'], minEdge: 0.3 } }, true, async () => Response.json({
      id: 'event', home_team: quote.home, away_team: quote.away, commence_time: '2026-10-30T00:15:00Z',
      bookmakers: [{ key: 'book', title: 'Book', markets: [{ key: 'player_receptions', last_update: quote.updatedAt,
        outcomes: Array.from({ length: 10 }, (_, i) => [
          { name: 'Over', description: `Player ${i}`, point: 20.5, price: -110 },
          { name: 'Under', description: `Player ${i}`, point: 20.5, price: -110 },
        ]).flat() }] }],
    }));
  assert.equal(response.status, 200);
  const { run } = await response.json();
  assert.equal(run.payload.playerPropMinimum, 4);
  assert.equal(run.payload.picks.filter((p) => p.market.startsWith('player_')).length, 0);
  assert.ok(run.payload.warnings.some((warning) => warning.includes('Fewer than 4')));
  const cached = endpoint({ configured: true, cachedRun: { ...run, created_at: new Date(now).toISOString(),
    event_start: '2026-10-30T00:15:00Z' } });
  const reused = await cached.run({ action: 'analyze', sport: 'NFL', eventId: 'event',
    settings: { ...engine.defaultSettings, markets: ['player_receptions'], minEdge: 0.3 } });
  assert.equal((await reused.json()).cached, true);
  assert.equal(cached.fetches.length, 0, 'Reopening a fresh primetime report does not spend more credits');
});
test('Shared credit reservation stops paid requests explicitly and covers the expanded scheduled market cost', async () => {
  const manual = endpoint({ configured: true, creditBudget: false });
  const response = await manual.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings, fullAnalysis: true });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /20,000-credit/);
  assert.equal(manual.fetches.length, 0);
  assert.equal(manual.rpc.find(row => row.name === 'gamewaire_reserve_credits').args.max_cost, 7);
  const scheduled = endpoint({ configured: true, creditBudget: false, scheduledJob: {
    id: 'budget-job', sport: 'NBA', event_id: 'event', event_start: quote.start, matchup: 'Away @ Home', selection_note: 'Full',
  } });
  assert.equal((await scheduled.cron()).status, 502);
  assert.equal(scheduled.fetches.length, 0);
  assert.ok(scheduled.writes.some(row => row.table === 'gamewaire_schedule_jobs' && row.value.status === 'failed'));
});
test('Scheduled pregame refresh cannot reuse an initial report from just outside the 60-minute window', async () => {
  const start = new Date(now + 55 * 60000).toISOString();
  const cachedRun = { id: 'initial', status: 'no_qualifying', event_start: start, created_at: new Date(now - 9 * 60000).toISOString(),
    settings: { ...engine.defaultSettings, markets: [...engine.markets.NBA] },
    payload: { modelVersion: engine.modelVersion, playerPropMinimum: 4, pickLayoutVersion: 'one-lean-four-props-v1', picks: [] } };
  const job = { id: 'refresh', sport: 'NBA', event_id: 'event', event_start: start, matchup: 'Away @ Home', selection_note: 'Pregame' };
  const api = endpoint({ configured: true, scheduledJob: job, cachedRun });
  const response = await api.cron();
  assert.equal(response.status, 200);
  assert.notEqual((await response.json()).cached, true);
  assert.equal(api.fetches.length, 1, 'A genuine paid refresh occurs at the pregame boundary');
  const recent = endpoint({ configured: true, scheduledJob: job, cachedRun: { ...cachedRun, created_at: new Date(now - 4 * 60000).toISOString() } });
  assert.equal((await (await recent.cron()).json()).cached, true);
  assert.equal(recent.fetches.length, 0, 'A manual full refresh already inside the pregame window avoids duplicate charges');
});
test('Private subscription probe checks live credit headers without claiming work or spending analysis credits', async () => {
  const api = endpoint({ configured: true });
  let url;
  const response = await api.cron({ action: 'scheduled', checkQuota: true }, 'fixture-cron', async input => {
    url = new URL(input);
    return Response.json([], { headers: { 'x-requests-last': '0', 'x-requests-used': '499', 'x-requests-remaining': '19501' } });
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.providerUsage.creditsRemaining, 19501);
  assert.equal(body.providerUsage.creditsUsed, 499);
  assert.equal(body.providerUsage.requestCost, 0);
  assert.ok(url.pathname.endsWith('/events'));
  assert.equal(url.searchParams.has('markets'), false);
  assert.equal(api.rpc.length, 0);
  assert.equal(api.writes.length, 0);
  const denied = await api.cron({ action: 'scheduled', checkQuota: true }, 'wrong-secret');
  assert.equal(denied.status, 401);
});
test('Exhausted quota preserves the provider error code rather than mislabeling the key as invalid', async () => {
  const api = endpoint({ configured: true });
  for (const status of [401, 403]) await assert.rejects(api.exports.oddsJSON('sports/basketball_nba/events/event/odds?markets=h2h,spreads,player_points', 'test-key',
    async () => Response.json({ error_code: 'OUT_OF_USAGE_CREDITS' }, { status,
      headers: { 'x-requests-used': '499', 'x-requests-remaining': '1' } })), /1 credits remaining.*up to 3.*OUT_OF_USAGE_CREDITS/);
});
test('Quota-free game lists remain available when the paid analysis budget is exhausted', async () => {
  const upcoming = { id: 'event', sport: 'NBA', home: quote.home, away: quote.away, start: quote.start };
  const cached = { payload: { events: [upcoming, { ...upcoming, id: 'started', start: new Date(now - 60_000).toISOString() }] },
    updated_at: new Date(now - 60_000).toISOString() };
  const api = endpoint({ configured: true, failClaim: true, eventCache: cached });
  const body = { action: 'events', sport: 'NBA', date: quote.start.slice(0, 10) };
  const response = await api.run(body);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).events, [upcoming]);
  assert.equal(api.rpc.length, 0);
  assert.equal(api.fetches.length, 0);
  const stale = endpoint({ configured: true, failClaim: true, eventCache: { ...cached, updated_at: new Date(now - 300_001).toISOString() } });
  let fetchCount = 0;
  const refreshed = await stale.run(body, true, async () => {
    fetchCount++;
    return Response.json([{ id: 'event', home_team: quote.home, away_team: quote.away, commence_time: quote.start }]);
  });
  assert.equal(refreshed.status, 200);
  assert.deepEqual((await refreshed.json()).events, [upcoming]);
  assert.equal(fetchCount, 1);
  assert.equal(stale.rpc.length, 0, 'Refreshing an expired event list must not spend an analysis slot');
  const invalid = await stale.run(body, true, async () => Response.json([{ id: 'bad' }]));
  assert.equal(invalid.status, 502, 'Invalid provider data remains an explicit error');
});
test('Scheduled worker requires the private cron secret, bypasses only manual caps and never publishes', async () => {
    const job = { id: 'job', sport: 'NBA', event_id: 'event', event_start: quote.start, matchup: 'Away @ Home', selection_note: 'Top-three matchup.' };
    const api = endpoint({ configured: true, failClaim: true, scheduledJob: job });
    assert.equal((await api.cron({ action: 'scheduled' }, 'wrong')).status, 401);
    assert.equal((await api.cron({ action: 'publish' })).status, 403);
    assert.equal((await api.run({ action: 'scheduled', sport: 'NBA' })).status, 400, 'A signed-in admin cannot impersonate the worker');
    assert.equal(api.fetches.length, 0);
    const result = await api.cron();
    assert.equal(result.status, 200);
    const body = await result.json();
    assert.equal(body.run.payload.scheduled.jobId, 'job');
    assert.equal(body.run.payload.playerPropMinimum, 4);
    assert.deepEqual(body.run.payload.stretchKeys, []);
    assert.deepEqual(new URL(api.fetches[0]).searchParams.get('markets').split(','), [...engine.markets.NBA]);
    assert.deepEqual([...body.run.settings.markets], [...engine.markets.NBA]);
    assert.ok((body.run.payload.picks ?? []).some((pick) => pick.market === 'player_points'));
    assert.ok(!api.rpc.some(({ name }) => ['gamewaire_claim', 'gamewaire_publish', 'gamewaire_publish_lean'].includes(name)));
    assert.ok(api.writes.some(({ table, value }) => table === 'gamewaire_schedule_jobs' && value.status === 'completed'));
    const idle = endpoint({ configured: true });
    assert.equal((await idle.cron()).status, 200);
    assert.equal(idle.fetches.length, 0, 'No claimed job means no paid call');
  });
test('NFL scheduled requests include all game/player markets; explicit lean publication uses no provider credits', async () => {
  const api = endpoint({ configured: true, scheduledJob: {
    id: 'nfl-job', sport: 'NFL', event_id: 'event', event_start: quote.start, matchup: 'Away @ Home', selection_note: 'Weekly slate.',
  } });
  assert.equal((await api.cron()).status, 200);
  assert.deepEqual(new URL(api.fetches[0]).searchParams.get('markets').split(','), [...engine.markets.NFL, 'player_anytime_td']);
  assert.ok(api.rpc.every((call) => !['gamewaire_publish', 'gamewaire_publish_lean'].includes(call.name)), 'Scheduled NFL never publishes');
  const publish = endpoint();
  assert.equal((await publish.run({ action: 'publishLean', runId: '00000000-0000-0000-0000-000000000001' })).status, 200);
  assert.equal(publish.rpc.at(-1).name, 'gamewaire_publish_lean');
  assert.equal(publish.fetches.length, 0);
  const legacy = endpoint({ publicationVersion: 'old' });
  assert.equal((await legacy.run({ action: 'publishLean', runId: '00000000-0000-0000-0000-000000000001' })).status, 400);
});
test('NFL supplements short current-season team samples with verified prior games, not a lowered minimum', async () => {
  const time = Date.parse('2026-10-29T13:00:00Z');
  const matchup = { eventId: 'espn-event', season: 2026, home: { id: '1', name: quote.home }, away: { id: '2', name: quote.away } };
  const q = { ...quote, sport: 'NFL', market: 'h2h', subject: quote.home, side: quote.home, line: null,
    start: new Date(time + 86400000).toISOString(), updatedAt: new Date(time).toISOString() };
  const data = await sources.collectEvidence([q], matchup, time, async (url) => {
    const parsed = new URL(url), year = Number(parsed.searchParams.get('season'));
    if (!parsed.pathname.endsWith('/schedule')) return Response.json({});
    return Response.json({ events: Array.from({ length: year === 2026 ? 6 : 17 }, (_, i) => ({
      id: `${year}-${i}`, date: new Date(time - (year === 2026 ? 4 + i * 7 : 300 + i * 7) * 86400000).toISOString(), seasonType: { type: 2 },
      competitions: [{ status: { type: { completed: true } }, competitors: [
        { team: { id: '1' }, score: 30 }, { team: { id: '2' }, score: 20 },
      ] }],
    })) });
  });
  const item = data.evidence.get(q.key);
  assert.equal(item.samples.length, 8);
  assert.equal(item.samples.filter((row) => row.season === 2026).length, 6);
  assert.equal(item.samples.filter((row) => row.season === 2025).length, 2);
  assert.match(item.risks.join(' '), /carryover/);
  const result = engine.evaluate([q], data.evidence, { ...engine.defaultSettings, markets: ['h2h'] }, time);
  assert.ok(result.teamLean);
  assert.match(result.teamLean.pick.baseline, /NFL supplement/);
  assert.equal(result.teamLean.pick.seasonAverage, 10);
  assert.equal(sources.nflSeasonSupplement([], item.samples, 2026).length, 0);
  assert.equal(sources.nflSeasonSupplement(item.samples.slice(0, 6), [], 2026).length, 6);
});
test('NFL full analysis gets three verified player props from short current logs plus prior-season evidence', async () => {
  const time = Date.parse('2026-10-29T13:00:00Z');
  const matchup = { eventId: 'nfl', season: 2026, home: { id: '1', name: quote.home }, away: { id: '2', name: quote.away } };
  const qs = Array.from({ length: 3 }, (_, i) => ({ ...quote, key: `nfl-player-${i}`, sport: 'NFL',
    subject: `Player ${i}`, market: 'player_receptions', line: 4.5,
    start: new Date(time + 86400000).toISOString(), updatedAt: new Date(time).toISOString() }));
  const calls = [];
  const data = await sources.collectEvidence(qs, matchup, time, async (url) => {
    calls.push(String(url));
    const parsed = new URL(url), year = Number(parsed.searchParams.get('season'));
    if (parsed.pathname.endsWith('/roster')) return Response.json({ athletes: parsed.pathname.includes('/teams/1/') ? qs.map((q, i) => ({
      id: String(i), displayName: q.subject, status: { type: 'active' }, injuries: [],
    })) : [] });
    if (parsed.pathname.endsWith('/gamelog')) {
      const rows = Array.from({ length: year === 2026 ? 6 : 17 }, (_, i) => ({ eventId: `${year}-${i}`, stats: ['5'] }));
      return Response.json({ names: ['receptions'], events: Object.fromEntries(rows.map((row, i) => [row.eventId, {
        gameDate: new Date(time - (year === 2026 ? 4 + i * 7 : 300 + i * 7) * 86400000).toISOString(),
      }])), seasonTypes: [{ type: 2, categories: [{ events: rows }] }] });
    }
    return Response.json({ events: [] });
  });
  const result = engine.evaluate(qs, data.evidence, { ...engine.defaultSettings, markets: ['player_receptions'], minEdge: 0 }, time, 8, 3);
  assert.equal(result.picks.length, 3);
  assert.equal(result.stretchKeys.length, 0);
  for (const pick of result.picks) {
    assert.equal(pick.samples.length, 8);
    assert.equal(pick.samples.filter((row) => row.season === 2026).length, 6);
    assert.equal(pick.seasonAverage, 5);
    assert.match(pick.risks.join(' '), /carryover/);
  }
  assert.equal(calls.filter((url) => url.includes('/gamelog?season=2025')).length, 3);
});
test('Team-only evidence never fetches player rosters or player game logs', async () => {
  const calls = [];
  const teamQuote = { ...quote, market: 'h2h', subject: quote.home, side: quote.home, line: null };
  await sources.collectEvidence([teamQuote], {
    id: 'event', season: 2027, home: { id: '1', name: quote.home }, away: { id: '2', name: quote.away },
  }, now, async (url) => {
    calls.push(String(url));
    return Response.json({ events: [] });
  });
  assert.ok(calls.length > 0);
  assert.ok(calls.every((url) => !url.includes('/roster') && !url.includes('/athletes/')));
});
for (const sport of ['NBA', 'NFL']) test(`${sport} review buttons publish freely, refresh only team markets, and request players only explicitly`, async () => {
  const source = readFileSync(new URL('../src/Gamewaire.tsx', import.meta.url), 'utf8')
    .replaceAll('import.meta.env.BASE_URL', JSON.stringify('/'))
    .replace('function ReviewGameLean(', 'export function ReviewGameLean(');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const calls = [], refreshed = [];
  const run = { id: 'run', sport, event_id: 'event', event_start: new Date(Date.now() + 86400000).toISOString(),
    settings, payload: { teamLean: { reason: 'Lean only', pick: { ...evaluate().picks[0],
      updatedAt: new Date().toISOString(), dataAt: new Date().toISOString() } } } };
  const jsx = (type, props) => ({ type, props });
  const context = vm.createContext({ exports: {}, Date, console, require(name) {
    if (name === 'react') return { useState: (value) => [value, () => {}] };
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name.includes('services/gamewaire')) return { ...engine, engineRequest: async (body) => {
      calls.push(body); return { run };
    } };
    return {};
  } });
  vm.runInContext(code, context);
  const tree = context.exports.ReviewGameLean({ report: run, refresh() {}, onFreshReport: (next) => refreshed.push(next) });
  const nodes = (node) => !node || typeof node !== 'object' ? [] : Array.isArray(node)
    ? node.flatMap(nodes) : [node, ...nodes(node.props?.children)];
  const buttons = nodes(tree).filter((node) => node.type === 'button');
  assert.equal(buttons.length, 3);
  assert.equal(buttons[0].props.disabled, false);
  buttons[0].props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls[0].action, 'publishLean');
  assert.equal(calls[0].settings, undefined, 'Publishing cannot launch analysis');
  buttons[1].props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...calls[1].settings.markets], ['h2h', 'spreads']);
  assert.equal(calls[1].sport, sport);
  buttons[2].props.onClick();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([...calls[2].settings.markets], [...engine.markets[sport]]);
  assert.equal(calls[2].sport, sport);
  assert.equal(refreshed.length, 2, 'Both analyses return to review, never publish automatically');
  assert.equal(calls.filter((call) => call.action === 'publishLean').length, 1);
});
  test('Scheduled provider failures are explicit and recorded without a paid retry', async () => {
    const job = { id: 'job', sport: 'NFL', event_id: 'event', event_start: quote.start, matchup: 'Away @ Home', selection_note: 'Weekly slate.' };
    const api = endpoint({ configured: true, scheduledJob: job });
    let fetchCount = 0;
    const failed = await api.cron(undefined, undefined, async () => {
      fetchCount++;
      return new Response('', { status: 429, headers: { 'x-requests-remaining': '0' } });
    });
    assert.equal(failed.status, 502);
    assert.equal(fetchCount, 1);
    const saved = api.writes.find(({ table, value }) => table === 'gamewaire_schedule_jobs' && value.status === 'failed');
    assert.match(saved.value.error, /rate limit/);
    assert.equal(saved.value.provider_usage.creditsRemaining, 0);
  });
  test('Fresh reports are reused for ten minutes only while actual quote and data timestamps remain valid', async () => {
    const candidate = evaluate().picks[0];
    const cachedRun = { id: 'cached', status: 'completed', event_start: quote.start, created_at: new Date(now - 9 * 60_000).toISOString(),
      settings, payload: { modelVersion: engine.modelVersion, playerPropMinimum: 4, pickLayoutVersion: 'one-lean-four-props-v1', picks: [candidate] } };
    const api = endpoint({ configured: true, failClaim: true, cachedRun });
    const response = await api.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).cached, true);
    assert.equal(api.rpc.length, 0);
    assert.equal(api.fetches.length, 0);
    const oldLayout = endpoint({ configured: true, failClaim: true, cachedRun: { ...cachedRun,
      payload: { ...cachedRun.payload, pickLayoutVersion: undefined } } });
    assert.equal((await oldLayout.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings })).status, 429,
      'Older mixed totals/props layouts do not satisfy the one-lean-four-props report');
    const oldPolicy = endpoint({ configured: true, failClaim: true, cachedRun: { ...cachedRun,
      payload: { ...cachedRun.payload, playerPropMinimum: undefined } } });
    assert.equal((await oldPolicy.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings })).status, 429,
      'A pre-Stretch full report cannot satisfy a new full analysis request');
    const stale = endpoint({ configured: true, failClaim: true, cachedRun: { ...cachedRun,
      payload: { ...cachedRun.payload, picks: [{ ...candidate, updatedAt: new Date(now - 600_001).toISOString() }] } } });
    assert.equal((await stale.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings })).status, 429);
    const changed = await api.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings: { ...settings, minEV: 0.1 } });
    assert.equal(changed.status, 429, 'Changed settings require a new budgeted analysis');
  });
  test('Actual provider credit headers are saved; absent headers are unknown, not zero', async () => {
    const api = endpoint({ configured: true });
    let usage;
    await api.exports.oddsJSON('sports/basketball_nba/events/event/odds', 'fixture', async () => Response.json({}, { headers: {
      'x-requests-last': '7', 'x-requests-used': '21', 'x-requests-remaining': '479',
    } }), (value) => { usage = value; });
    assert.equal(usage.requestCost, 7);
    assert.equal(usage.creditsUsed, 21);
    assert.equal(usage.creditsRemaining, 479);
    await api.exports.oddsJSON('sports/basketball_nba/events', 'fixture', async () => Response.json([]), (value) => { usage = value; });
    assert.equal(usage.requestCost, null);
  });
test('Budget migration and fresh schema use the same atomic, non-consuming rejection logic', () => {
  const schema = readFileSync(new URL('../supabase/gamewaire.sql', import.meta.url), 'utf8');
  const migration = readFileSync(new URL('../supabase/gamewaire-budget.sql', import.meta.url), 'utf8');
  const claim = (sql) => sql.slice(sql.indexOf('create or replace function public.gamewaire_claim('), sql.indexOf('grant execute on function public.gamewaire_claim(uuid) to service_role;') + 'grant execute on function public.gamewaire_claim(uuid) to service_role;'.length);
  assert.equal(claim(schema), claim(migration));
  assert.ok(migration.indexOf('then return false') < migration.indexOf('attempts = global_amount + 1'));
  assert.match(migration, /where scope = 'global' for update/);
});
test('Concurrent game refreshes stop before budget claims or provider calls', async () => {
  const api = endpoint({ configured: true, lockBusy: true });
  const response = await api.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings });
  assert.equal(response.status, 409);
  assert.equal(api.fetches.length, 0);
  assert.ok(!api.rpc.some(({ name }) => name === 'gamewaire_claim'));
  assert.match((await response.json()).error, /no additional credits were used/);
});
test('Client displays a local reset time for analysis limits without changing other errors', async () => {
  const source = readFileSync(new URL('../src/services/gamewaire.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  let payload = { error: 'Hourly analysis limit reached.', retryAt: '2026-10-27T19:00:00.000Z' };
  const client = {
    auth: { getSession: async () => ({ data: { session: null }, error: null }) },
    functions: { invoke: async () => ({ error: { context: Response.json(payload, { status: 429 }) } }) },
  };
  const context = vm.createContext({ exports: {}, Response, Date, require: (name) => name.includes('supabaseClient') ? { supabase: client } : engine });
  vm.runInContext(code, context);
  const localTime = new Date(payload.retryAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  await assert.rejects(context.exports.engineRequest({ action: 'analyze' }), (error) =>
    error.message === `Hourly analysis limit reached. Try again at ${localTime}.`);
  payload = { error: 'Provider failed.', retryAt: 'invalid' };
  await assert.rejects(context.exports.engineRequest({ action: 'events' }), (error) => error.message === 'Provider failed.');
});
test('Provider errors, invalid lines and AI failures remain explicit; AI only selects supplied factual phrases', async () => {
  const api = endpoint({ configured: true });
  const error = await api.run({ action: 'analyze', sport: 'NBA', eventId: 'event', settings }, true, async () => new Response('', { status: 429 }));
  assert.equal(error.status, 502); assert.match((await error.json()).error, /rate limit/);
  const picks = evaluate().picks;
  await api.exports.explain(picks, 'fixture-ai', 'fixture-model', async () => Response.json({ choices: [{ message: {
    content: JSON.stringify({ selections: [{ key: picks[0].key, facts: [0, 1], risks: [0] }] }),
  } }] }));
  assert.equal(picks[0].explanation, `${picks[0].facts[0]} ${picks[0].facts[1]} ${picks[0].risks[0]}`);
  await assert.rejects(api.exports.explain(picks, 'fixture-ai', 'fixture-model', async () => Response.json({ choices: [{ message: { content: '{"selections":[]}' } }] })), /incomplete/);
});

test('Edge source type-checks against existing Supabase types without installing tools', () => {
  const root = new URL('../', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1');
  const shim = `${root}gamewaire-test-runtime.d.ts`;
  const options = { strict: true, noEmit: true, skipLibCheck: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, types: [] };
  const host = ts.createCompilerHost(options), read = host.readFile.bind(host), exists = host.fileExists.bind(host);
  host.fileExists = (name) => name === shim || exists(name);
  host.readFile = (name) => name === shim ? 'interface ImportMeta { main?: boolean } declare const Deno: { env: { get(name: string): string | undefined }; serve(handler: (request: Request) => Promise<Response>): void };' : read(name);
  host.resolveModuleNames = (names, containing) => names.map((name) => ts.resolveModuleName(name.startsWith('npm:') ? '@supabase/supabase-js' : name, containing, options, host).resolvedModule);
  const program = ts.createProgram([`${root}supabase/functions/gamewaire/index.ts`, shim], options, host);
  const errors = ts.getPreEmitDiagnostics(program);
  assert.equal(errors.length, 0, ts.formatDiagnosticsWithColorAndContext(errors, { getCurrentDirectory: () => root, getCanonicalFileName: (file) => file, getNewLine: () => '\n' }));
});
