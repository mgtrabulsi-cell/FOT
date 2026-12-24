import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as jsxRuntime from 'react/jsx-runtime';
import * as engine from '../supabase/functions/_shared/gamewaire.ts';
import * as narrative from '../supabase/functions/_shared/gamewaireNarrative.ts';
import * as sources from '../supabase/functions/_shared/gamewaireSources.ts';
import * as bot from '../supabase/functions/_shared/gamewireBot.ts';
import * as rankingTools from '../supabase/functions/_shared/gamewireRankings.ts';
import * as intelligenceTools from '../supabase/functions/_shared/gamewireBotIntelligence.ts';
import * as forecastTools from '../supabase/functions/_shared/gamewireForecasts.ts';

const now = Date.parse('2026-10-29T18:00:00Z');
const player = { id: '123', name: 'Test Runner', position: 'RB', teamId: '23', team: 'Pittsburgh Steelers', teamAbbr: 'PIT' };
const athlete = { id: player.id, displayName: player.name, position: { abbreviation: 'RB' }, status: { type: 'active', name: 'Active' }, injuries: [] };
const roster = { athletes: [{ items: [athlete] }] };
const board = { season: { year: 2026, type: 2 }, week: { number: 8 }, events: [{
  id: '401234567', date: '2026-11-01T18:00:00Z', competitions: [{ status: { type: { state: 'pre' } }, competitors: [
    { homeAway: 'home', team: { id: '23', displayName: 'Pittsburgh Steelers' } },
    { homeAway: 'away', team: { id: '5', displayName: 'Cleveland Browns' } },
  ] }],
}] };
const names = ['rushingAttempts', 'rushingYards', 'rushingTouchdowns', 'receptions', 'receivingTargets', 'receivingYards', 'receivingTouchdowns', 'fumblesLost'];
const logs = {
  names, events: Object.fromEntries([1, 2, 3].map((id) => [String(id), { gameDate: `2026-10-${String(26 - id * 7).padStart(2, '0')}T18:00:00Z` }])),
  seasonTypes: [{ displayName: '2026 Regular Season', categories: [{ events: [1, 2, 3].map((id) => ({ eventId: String(id), stats: ['15', '75', '1', '3', '4', '30', '0', '0'] })) }] }],
};
const report = (options = {}) => bot.buildBotReport(options.player ?? player, options.roster === undefined ? roster : options.roster, options.logs === undefined ? logs : options.logs,
  options.board ?? board, options.format ?? 'ppr', options.now ?? now);
const graphic = { id: 'published-graphic', updated_at: new Date(now).toISOString(),
  published_content: { kind: 'sit', position: 'RB', slots: [{ player, reason: 'His recent role is too limited for this matchup.' }] } };
const ranking = { player_id: player.id, player_name: player.name, team_id: player.teamId, position: 'RB', rank: 29, scoring_format: 'ppr', published_at: new Date(now).toISOString() };

test('Published weekly graphics and exact scoring-format rankings inform the verdict; no draft guidance leaks', () => {
  const result = bot.applyBotEditorial(report(), [graphic], [ranking]);
  assert.equal(result.indication, 'Must Sit');
  assert.equal(result.editorial.ranking.rank, 29);
  assert.match(result.summary, /published graphic.*Must Sit/);
  assert.match(result.summary, /RB29/);
  assert.equal(result.editorial.graphics[0].reason, graphic.published_content.slots[0].reason);
  assert.equal(bot.applyBotEditorial(report(), [{ ...graphic, published_content: { ...graphic.published_content, kind: 'start' } }], []).indication, 'Must Start');
  assert.equal(bot.applyBotEditorial(report(), [], [{ ...ranking, rank: 1 }]).indication, 'Must Start');
  const draft = { ...graphic, content: graphic.published_content, published_content: null };
  assert.equal(bot.applyBotEditorial(report(), [draft], []).editorial.graphics.length, 0);
  const wrongPlayer = structuredClone(graphic); wrongPlayer.published_content.slots[0].player = { ...player, id: '999' };
  assert.equal(bot.applyBotEditorial(report(), [wrongPlayer], []).editorial.graphics.length, 0);
  assert.equal(bot.applyBotEditorial(report({ format: 'standard' }), [], [ranking]).editorial.ranking, null);
});
test('Top-30 ranking alone never means automatic starter; injury and game locks override editorial START', () => {
  const result = bot.applyBotEditorial(report(), [], [ranking]);
  assert.equal(result.indication, 'Flex');
  assert.match(result.summary, /different directions/);
  const start = structuredClone(graphic); start.published_content.kind = 'start';
  const injured = report({ roster: { athletes: [{ ...athlete, injuries: [{ status: 'Out' }] }] } });
  assert.equal(bot.applyBotEditorial(injured, [start], [{ ...ranking, rank: 1 }]).indication, 'Monitor');
  const locked = report({ now: Date.parse(board.events[0].date) });
  assert.equal(bot.applyBotEditorial(locked, [start], []).indication, 'Game locked');
  assert.equal(bot.applyBotEditorial(report(), [start, graphic], []).indication, 'Monitor');
});

test('Current week and roster parsing reject unverified IDs/week metadata and keep QB/RB/WR/TE only', () => {
  assert.deepEqual(bot.readBotWeek(board), { season: 2026, seasonType: 2, week: 8 });
  assert.deepEqual(bot.currentBotWeek(board, new Date(now)), { season: 2026, seasonType: 2, week: 8 });
  assert.throws(() => bot.readBotWeek({ season: { year: 2026, type: 2 } }), /valid current NFL/);
  assert.deepEqual(bot.readBotRoster(roster, { id: '23', name: player.team, abbr: 'PIT' }), [player]);
  assert.equal(bot.readBotRoster({ athletes: [athlete, { ...athlete, id: '44', position: { abbreviation: 'K' } }] }, { id: '23', name: player.team, abbr: 'PIT' }).length, 1);
  assert.throws(() => bot.readBotRoster({}, { id: '23', name: player.team, abbr: 'PIT' }), /invalid roster/);
});
test('PPR/half/standard use recorded scoring, with no fabricated missing stats', () => {
  assert.equal(report().fantasyAverage, 19.5);
  assert.equal(report({ format: 'half' }).fantasyAverage, 18);
  assert.equal(report({ format: 'standard' }).fantasyAverage, 16.5);
  const missing = structuredClone(logs); missing.seasonTypes[0].categories[0].events[0].stats[7] = '-';
  assert.equal(report({ logs: missing }).fantasyAverage, null);
  assert.equal(report().production[0].average, 75);
});
test('Workload threshold boundaries are exact, scoring-aware and labeled as considerations, not projections', () => {
  assert.equal(report().indication, 'Start');
  for (const [carries, catches, expected] of [[12, 3, 'Start'], [5, 3, 'Flex'], [4, 3, 'Sit']]) {
    const data = structuredClone(logs);
    for (const row of data.seasonTypes[0].categories[0].events) { row.stats[0] = String(carries); row.stats[3] = String(catches); }
    assert.equal(report({ logs: data }).indication, expected);
  }
  const receiver = { ...player, position: 'WR' }, receiverRoster = { athletes: [{ ...athlete, position: { abbreviation: 'WR' } }] };
  const data = structuredClone(logs);
  for (const row of data.seasonTypes[0].categories[0].events) row.stats[4] = '7';
  assert.equal(report({ player: receiver, roster: receiverRoster, logs: data }).indication, 'Start');
  assert.equal(report({ player: receiver, roster: receiverRoster, logs: data, format: 'standard' }).indication, 'Flex');
  assert.match(report().warnings.join(' '), /not conversational AI or a fantasy projection/);
});
test('Injuries, incomplete workloads, short samples and stale appearances never force a Start', () => {
  const injured = { athletes: [{ ...athlete, injuries: [{ status: 'Out' }] }] };
  assert.equal(report({ roster: injured }).indication, 'Monitor');
  assert.match(report({ roster: injured }).summary, /Out/);
  const incomplete = structuredClone(logs); incomplete.seasonTypes[0].categories[0].events[0].stats[0] = '-';
  assert.equal(report({ logs: incomplete }).indication, 'Monitor');
  const short = structuredClone(logs); short.seasonTypes[0].categories[0].events.pop();
  assert.equal(report({ logs: short }).indication, 'Monitor');
  const stale = structuredClone(logs); Object.values(stale.events).forEach((row) => row.gameDate = '2026-09-01T18:00:00Z');
  assert.equal(report({ logs: stale }).indication, 'Monitor');
  assert.equal(report({ logs: { names: [], events: {}, seasonTypes: [] } }).indication, 'Monitor');
  assert.throws(() => report({ logs: {} }), /logs are unavailable/);
});
test('Current-season regular games only; future games, duplicates and preseason are excluded', () => {
  const data = structuredClone(logs);
  data.events.future = { gameDate: '2026-11-09T18:00:00Z' };
  data.seasonTypes[0].categories[0].events.push({ eventId: 'future', stats: names.map(() => '999') });
  data.seasonTypes.push({ displayName: '2026 Preseason', categories: [{ events: [{ eventId: '1', stats: names.map(() => '999') }] }] });
  assert.equal(report({ logs: data }).workload[0].average, 15);
  data.seasonTypes[0].displayName = '2025 Regular Season';
  assert.throws(() => report({ logs: data }), /requested NFL season/);
});
test('Missing weekly games, kickoff lock, postseason and transferred player identities are explicit', () => {
  assert.equal(report({ board: { ...board, events: [] } }).indication, 'No upcoming game');
  assert.equal(report({ now: Date.parse(board.events[0].date) }).indication, 'Game locked');
  const final = structuredClone(board); final.events[0].competitions[0].status.type.state = 'post';
  assert.equal(report({ board: final }).indication, 'Game locked');
  assert.equal(report({ board: { ...board, season: { year: 2026, type: 3 } } }).indication, 'Monitor');
  assert.throws(() => report({ roster: { athletes: [] } }), /current team roster/);
  assert.throws(() => bot.botMatchup({ ...board, events: [board.events[0], board.events[0]] }, player), /More than one game/);
});

const endpointCode = ts.transpileModule(readFileSync(new URL('../supabase/functions/gamewire-bot/index.ts', import.meta.url), 'utf8')
  .replace(/if \(import\.meta\.main\) Deno\.serve[^;]+;/, ''), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
function endpoint({ allowed = true, role = allowed ? 'owner' : 'member', roleFailure = false, user = true, anonymous = false, claim = true, cacheFailure = false, pubFailure = false, cold = false, expiredDirectory = false, badLogs = false, pubs = [], graphics = [], rankings = [], projections = [], forecastRows = [], finalSummary = null, upstreamFail = false, primaryWeekFail = false, primaryRosterFail = false, scoreboard = board, weekBoards = {} } = {}) {
  const calls = [], writes = [], rpcs = [], queries = [], cache = new Map(), expires = new Date(now + 3600000).toISOString();
  if (!cold) cache.set('nfl:directory:v2:2026', { payload: { season: 2026, week: 8, seasonType: 2, players: [player], positions: { [player.id]: 'RB' }, warnings: [], checkedAt: new Date(now).toISOString() }, expires_at: expiredDirectory ? new Date(now - 1000).toISOString() : expires });
  const client = {
    auth: { getUser: async () => ({ data: { user: user ? { id: allowed ? 'owner' : 'member', is_anonymous: anonymous } : null }, error: null }) },
    rpc: async (name, args) => { rpcs.push(name); if (name === 'gamewire_bot_save_rankings') { writes.push(name); return { data: new Date(now).toISOString(), error: null }; }
      return { data: name === 'gamewaire_can_admin' ? allowed : claim, error: null }; },
    from(table) {
      const filters = {}; queries.push({ table, filters });
      const builder = {
        select: () => builder, eq: (key, value) => { filters[key] = value; return builder; },
        gt: () => builder, gte: () => builder, lte: () => builder, limit: () => builder, not: () => builder, order: () => builder,
        update: () => builder,
        maybeSingle: async () => table === 'livewire_roles'
          ? { data: role ? { role } : null, error: roleFailure ? { message: 'DB failed' } : null }
          : { data: cache.get(filters.cache_key) ?? null, error: cacheFailure ? { message: 'DB failed' } : null },
        upsert: async (value) => { writes.push(table); cache.set(value.cache_key, value); return { error: null }; },
        then: (resolve) => Promise.resolve({ data: table === 'gamewire_player_forecasts' ? forecastRows : table === 'fantasy_graphics' ? graphics : table === 'gamewire_fantasy_rankings' ? rankings : pubs, error: pubFailure ? { message: 'DB failed' } : null }).then(resolve),
      }; return builder;
    },
  };
  const env = { get: (name) => {
    assert.ok(!/ODDS|OPENAI/.test(name), 'Preview must not require paid API credentials');
    return { SUPABASE_URL: 'https://test', SUPABASE_ANON_KEY: 'test', SUPABASE_SERVICE_ROLE_KEY: 'service' }[name];
  } };
  const fetcher = async (url) => {
    const href = String(url); calls.push(href);
    assert.ok(new URL(href).hostname.endsWith('.espn.com'));
    if (upstreamFail) return new Response('', { status: 503 });
    if (primaryWeekFail && href.includes('site.api.espn.com') && href.includes('/scoreboard')) return new Response('', { status: 403 });
    if (primaryRosterFail && href.includes('site.api.espn.com') && href.includes('/roster')) return new Response('', { status: 403 });
    if (href.includes('/scoreboard')) {
      const selected = new URL(href).searchParams.get('week');
      if (selected && weekBoards[selected]) return Response.json(weekBoards[selected]);
      return Response.json(scoreboard);
    }
    if (href.includes('/summary?') && finalSummary) return Response.json(finalSummary);
    if (href.includes('/gamelog')) return badLogs ? new Response('', { status: 503 }) : Response.json(logs);
    if (href.includes('/standings')) return Response.json({ season: { year: 2026 }, children: [{
      standings: { entries: Array.from({ length: 32 }, (_, id) => ({ team: { id: String(id + 1), displayName: id === 4 ? 'Cleveland Browns' : `Team ${id}` },
        stats: [{ name: 'wins', value: 4 }, { name: 'losses', value: 3 }, { name: 'ties', value: 0 }, { name: 'pointsAgainst', value: 140 + id }, { name: 'pointsFor', value: 154 }] })) },
    }] });
    if (href.includes('/teams?')) return Response.json({ sports: [{ leagues: [{ teams: Array.from({ length: 32 }, (_, id) => ({ team: { id: String(id + 1), displayName: `Team ${id}`, abbreviation: `T${id}` } })) }] }] });
    if (href.includes('/roster')) return Response.json(roster);
    throw new Error(`Unexpected upstream: ${href}`);
  };
  const background = [];
  const context = vm.createContext({ exports: {}, Error, Response, Request, URL, AbortSignal, console: { error() {} },
    EdgeRuntime: { waitUntil(task) { background.push(task); } },
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } },
    require(name) {
      if (name.startsWith('npm:')) return { createClient: () => client };
      if (name.includes('apiSportsBotInputs')) return { feedDefensiveStandings: async () => null };
      if (name.includes('gamewireForecasts')) return forecastTools;
      if (name.includes('nflSimulationBackend')) return { savedNFLGameSimulation: async () => undefined };
      if (name.includes('gamewireRankings')) return rankingTools;
      if (name.includes('gamewireBotProjections')) return { collectBotProjections: async () => projections };
      if (name.includes('gamewireBotIntelligence')) return intelligenceTools;
      if (name.includes('gamewireBot')) return bot;
      if (name.includes('gamewaireSources')) return sources;
      if (name.includes('gamewaireNarrative')) return narrative;
      return engine;
    },
  });
  vm.runInContext(endpointCode, context);
  return { calls, writes, rpcs, queries, cache, background,
    run: (body = { action: 'breakdown', playerId: '123', format: 'ppr' }, auth = true) => context.exports.handleGamewireBot(new Request('https://test/bot', {
      method: 'POST', headers: auth ? { Authorization: 'Bearer fixture' } : {}, body: JSON.stringify(body),
    }), env, fetcher) };
}
test('Player analysis rejects guests, expired sessions and anonymous users before cache/upstream access', async () => {
  for (const [options, auth, status] of [[{}, false, 401], [{ user: false }, true, 401], [{ anonymous: true }, true, 401]]) {
    const api = endpoint(options), result = await api.run(undefined, auth);
    assert.equal(result.status, status); assert.equal(api.calls.length, 0); assert.equal(api.writes.length, 0);
    assert.equal(result.headers.get('Cache-Control'), 'no-store');
  }
});
test('Members can search and load verified reports without admin permissions or privileged output', async () => {
  const api = endpoint({ allowed: false });
  assert.equal((await api.run({ action: 'directory' })).status, 200);
  const response = await api.run(), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.report.player.id, player.id);
  assert.ok(!api.rpcs.includes('gamewaire_can_admin'));
  assert.ok(api.rpcs.includes('gamewire_bot_claim'));
  assert.ok(!JSON.stringify(data).includes('service_role'));
});
test('Input validation happens before fetches and usage claims', async () => {
  for (const body of [{ action: 'chat' }, { action: 'breakdown', playerId: '../private', format: 'ppr' }, { action: 'breakdown', playerId: '123', format: 'superflex' }]) {
    const api = endpoint(), result = await api.run(body);
    assert.equal(result.status, 400); assert.equal(api.calls.length, 0); assert.ok(!api.rpcs.includes('gamewire_bot_claim'));
  }
});
test('Weekly history returns recorded estimates and final actuals separately; missing forecasts are never reconstructed', async () => {
  const saved = { id: 'archived-forecast', player_id: player.id, team_id: player.teamId, position: 'RB', season: 2026, week: 7, format: 'ppr',
    event_id: '401234566', event_start: '2026-10-18T18:00:00Z', forecast_at: '2026-10-18T15:00:00Z', opponent: 'Test opponent', model_version: 'player-intelligence-v1',
    projections: [{ market: 'player_rush_yds', label: 'Rushing yards', estimate: 80, base: 80 }], actuals: null, settled_at: null };
  const summary = { header: { id: saved.event_id, season: { year: 2026, type: 2 }, week: 7, competitions: [{ status: { type: { completed: true } } }] },
    boxscore: { players: [{ team: { id: player.teamId }, statistics: [{ name: 'rushing', keys: ['rushingYards'], athletes: [{ athlete: { id: player.id }, stats: ['60'] }] }] }] } };
  const api = endpoint({ forecastRows: [saved], finalSummary: summary });
  const response = await api.run({ action: 'history', playerId: player.id, season: 2026, format: 'ppr' }), history = await response.json();
  assert.equal(response.status, 200);
  assert.equal(history.weeks.find(row => row.week === 7).projections[0].estimate, 80);
  assert.equal(history.weeks.find(row => row.week === 7).actuals.player_rush_yds, 60);
  assert.equal(history.weeks.find(row => row.week === 8).projections.length, 0);
  assert.equal(history.weeks.find(row => row.week === 8).forecast_at, '');
  assert.equal(api.rpcs.includes('gamewire_save_forecast'), false, 'Opening past results never creates a forecast');
  assert.ok(api.queries.some(query => query.table === 'gamewire_player_forecasts' && query.filters.player_id === player.id));
  for (const invalid of [{ action: 'history', playerId: player.id, season: '2026', format: 'ppr' }, { action: 'history', playerId: '../private', season: 2026, format: 'ppr' }])
    assert.equal((await endpoint().run(invalid)).status, 400);
});
test('Verified owner breakdown uses only public ESPN feeds, reuses snapshots and returns no private metrics', async () => {
  const api = endpoint(), response = await api.run(), data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.aiEnabled, false); assert.equal(data.mode, 'verified-preview');
  assert.equal(data.report.indication, 'Start');
  assert.match(data.report.matchupText, /rank 5 of 32/);
  assert.match(data.report.propNote, /No matching published/);
  assert.equal(data.report.props.length, 0);
  assert.ok(api.calls.every((url) => url.includes('.espn.com/')));
  const count = api.calls.length;
  const cached = await (await api.run()).json();
  assert.equal(cached.cached, true); assert.equal(api.calls.length, count);
  assert.deepEqual(api.writes.filter((table) => table !== 'gamewire_bot_cache'), []);
  assert.doesNotMatch(JSON.stringify(data), /conservativeEV|probability|service-role|Stretch/);
});
test('Upstream, cache, quota and publication failures are explicit, not successful-looking empty reports', async () => {
  for (const options of [{ cacheFailure: true }, { pubFailure: true }, { upstreamFail: true }]) {
    const response = await endpoint(options).run();
    assert.equal(response.status, 502); assert.ok((await response.json()).error);
  }
  const blocked = endpoint({ claim: false });
  const response = await blocked.run();
  assert.equal(response.status, 429); assert.equal(blocked.calls.length, 0);
});
test('Blocked ESPN logs are an explicit partial response, not invented workload or a discarded published graphic', async () => {
  const api = endpoint({ badLogs: true, graphics: [graphic] });
  const response = await api.run(), data = await response.json();
  assert.equal(response.status, 206); assert.equal(data.partial, true);
  assert.equal(data.report.indication, 'Must Sit');
  assert.equal(data.report.workload.length, 0); assert.equal(data.report.fantasyAverage, null);
  assert.match(data.report.dataIssues.join(' '), /503/);
  assert.equal(data.report.editorial.graphics.length, 1);
  assert.ok([...api.cache.entries()].filter(([key]) => key.includes('breakdown')).every(([, value]) => Date.parse(value.expires_at) - now === 30000));
  assert.equal(bot.applyBotEditorial(report({ roster: null }), [{ ...graphic, published_content: { ...graphic.published_content, kind: 'start' } }], []).indication, 'Monitor');
});
test('Published props require exact current ESPN identities and allow shorter favorites without exposing candidates', async () => {
  const base = { sport: 'NFL', market: 'player_rush_yds', subject: player.name, side: 'Over', line: 60.5, american: -114,
    book: 'Saved Book', updatedAt: new Date(now - 3600000).toISOString(), samples: [{ date: '2026-10-19', value: 75, season: 2026 }],
    seasonAverage: 75, home: player.team, away: 'Cleveland Browns', identifiers: { playerId: player.id, espnEventId: '401234567' } };
  const pubs = [{ picks: [base, { ...base, line: 61.5, american: -201 }, { ...base, identifiers: { playerId: '999', espnEventId: '401234567' } },
    { ...base, identifiers: { playerId: player.id, espnEventId: 'old-game' } }, { ...base, subject: 'Another Runner' }] }];
  const response = await endpoint({ pubs }).run(), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.report.props.length, 2);
  assert.equal(data.report.props[0].selection, 'Test Runner Over 60.5 rushing yards');
  assert.equal(data.report.props[0].american, -114);
  assert.match(data.report.propNote, /not current sportsbook prices/);
  assert.deepEqual(Object.keys(data.report.props[0]).sort(), ['american', 'book', 'breakdown', 'savedAt', 'selection']);
});
test('Saved-line differences use final projections without anchoring the independent model or implying live prices', async () => {
  const observations = [60, 75, 90].map((value, i) => ({ eventId: String(i + 1), date: `2026-10-${10 + i}`, value, opportunity: 15 }));
  const evidence = intelligenceTools.projectionIntelligence({ foundation: 75, baseline: 75, share: .5, matchupReady: true, limited: false,
    observations, opportunityLabel: 'Carries', recentAllowance: 150, seasonAllowance: 150, defenseGames: 5, comparable: [] }).evidence;
  const projection = { market: 'player_rush_yds', label: 'Rushing yards', estimate: 75, unit: 'yards', yards: 75,
    baseline: 75, defenseAverage: 150, playerGames: 3, defenseGames: 5, share: 50, historyAverage: null, historyGames: 0,
    contenderAverage: null, contenderGames: 0, context: '', explanation: 'Measured matchup', sourceGames: [], warnings: [], evidence };
  const pick = { sport: 'NFL', market: 'player_rush_yds', subject: player.name, side: 'Over', line: 60, american: -114,
    book: 'Saved Book', updatedAt: new Date(now - 3600000).toISOString(), samples: [{ date: '2026-10-19', value: 75, season: 2026 }],
    seasonAverage: 75, home: player.team, away: 'Cleveland Browns', identifiers: { playerId: player.id, espnEventId: '401234567' } };
  const api = endpoint({ projections: [projection], rankings: [{ ...ranking, rank: 1 }], pubs: [{ picks: [pick, { ...pick, line: 90 }] }] });
  const response = await api.run(), data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.report.projections[0].estimate, 75);
  assert.equal(data.report.projections[0].evidence.foundation, 75);
  assert.equal(data.report.projections[0].evidence.independent, 75);
  assert.equal(data.report.projections[0].evidence.editorialAdjustment, 0);
  assert.equal(data.report.props[0].comparison.difference, 15);
  assert.equal(data.report.props[1].comparison.difference, -15);
  assert.equal(data.report.props[0].comparison.pushes, 1);
  assert.equal(data.report.props[0].comparison.observedOverRate, 66.67);
  assert.match(data.report.propNote, /not current sportsbook prices/);
  assert.equal(projection.estimate, 75, 'Editorial and market comparisons never mutate cached independent estimates');
  assert.equal(projection.evidence.editorialAdjustment, 0);
});
test('GameWire Tuesday week rollover loads next-week matchups instead of ESPN’s leftover scoreboard', async () => {
  const stale = { ...board, week: { number: 8 }, leagues: [{ calendar: [{ value: '2', entries: [
    { value: '8', startDate: '2026-10-22T00:00:00Z' },
    { value: '9', startDate: '2026-10-29T00:00:00Z' },
  ] }] }] };
  assert.deepEqual(bot.currentBotWeek(stale, new Date(now)), { season: 2026, seasonType: 2, week: 9 });
  const nextBoard = { season: { year: 2026, type: 2 }, week: { number: 9 }, events: [{
    id: '401234999', date: '2026-11-05T18:00:00Z', competitions: [{ status: { type: { state: 'pre' } }, competitors: [
      { homeAway: 'home', team: { id: '23', displayName: 'Pittsburgh Steelers' } },
      { homeAway: 'away', team: { id: '5', displayName: 'Cleveland Browns' } },
    ] }],
  }] };
  const api = endpoint({ scoreboard: stale, weekBoards: { 9: nextBoard } });
  const response = await api.run(), data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.report.week, 9);
  assert.equal(data.report.matchup.eventId, '401234999');
  assert.deepEqual(api.queries.find((query) => query.table === 'fantasy_graphics').filters, { season: 2026, week: 9 });
  assert.ok(api.calls.some((href) => /week=9/.test(href) && /seasontype=2/.test(href)));
});
test('Editorial reads are scoped to this season/week, player and selected scoring, even with cached workloads', async () => {
  const api = endpoint({ graphics: [graphic], rankings: [ranking] });
  const response = await api.run(), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.report.indication, 'Must Sit');
  const source = api.queries.find((query) => query.table === 'fantasy_graphics');
  assert.deepEqual(source.filters, { season: 2026, week: 8 });
  assert.deepEqual(api.queries.find((query) => query.table === 'gamewire_fantasy_rankings').filters,
    { season: 2026, week: 8, scoring_format: 'ppr', position: 'RB', player_id: player.id });
  const reads = api.queries.length; await api.run();
  assert.ok(api.queries.slice(reads).some((query) => query.table === 'fantasy_graphics'), 'Editorial changes must not wait for workload cache expiry');
});
test('Cold player search loads the real NFL roster directory, with no odds requests or publishing', async () => {
  const api = endpoint({ cold: true }), response = await api.run({ action: 'directory' }), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.players.length, 1);
  assert.equal(api.calls.filter((href) => href.includes('/roster')).length, 32);
  assert.equal(data.week, 8); assert.equal(data.aiEnabled, false);
  assert.ok(api.writes.every((table) => table === 'gamewire_bot_cache'));
});
test('Expired player directory is returned immediately and roster rebuild waits for background refresh', async () => {
  const api = endpoint({ expiredDirectory: true }), response = await api.run({ action: 'directory' }), data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.players.length, 1);
  assert.equal(data.cached, true);
  assert.equal(api.calls.filter((href) => href.includes('/roster')).length, 0);
  assert.equal(api.background.length, 1);
});
test('A primary week-feed failure can use ESPN’s equivalent public host, with explicit provenance', async () => {
  const api = endpoint({ primaryWeekFail: true });
  const response = await api.run({ action: 'directory' }), data = await response.json();
  assert.equal(response.status, 200);
  assert.match(data.warnings.join(' '), /equivalent public feed/);
  assert.ok(api.calls.some((url) => url.startsWith('https://site.web.api.espn.com/')));
});
test('Player rosters can use the equivalent ESPN public host without losing all searchable players or flooding warnings', async () => {
  const api = endpoint({ cold: true, primaryRosterFail: true });
  const response = await api.run({ action: 'directory' }), data = await response.json();
  assert.equal(response.status, 200); assert.equal(data.players.length, 1);
  assert.equal(data.warnings.length, 1);
  assert.match(data.warnings[0], /equivalent public feed/);
  assert.equal(api.calls.filter((url) => url.includes('/roster') && url.includes('site.web.api.espn.com')).length, 32);
});
test('Player analysis validates reports, is absent from GamewAIre and has no chat controls', () => {
  const service = readFileSync(new URL('../src/services/gamewireBot.ts', import.meta.url), 'utf8');
  const topicCode = ts.transpileModule(service, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const context = vm.createContext({ exports: {}, require: () => ({ supabase: null }) }); vm.runInContext(topicCode, context);
  assert.equal(context.exports.readBotReport(report()).player.id, player.id);
  const projection = { market: 'player_receptions', label: 'Receptions', unit: 'receptions', estimate: 4, basis: 'current-season',
    baseline: 4, defenseAverage: null, share: null, historyAverage: null, contenderAverage: null,
    playerGames: 2, defenseGames: 0, historyGames: 0, contenderGames: 0, context: '', explanation: 'Current-season fallback', sourceGames: [], warnings: [] };
  assert.equal(context.exports.readBotReport({ ...report(), projections: [projection] }).projections[0].basis, 'current-season');
  assert.throws(() => context.exports.readBotReport({ ...report(), projections: [{ ...projection, basis: 'prior-season' }] }), /incomplete player breakdown/);
  const evidence = intelligenceTools.projectionIntelligence({ foundation: 4, baseline: 4, share: .5, matchupReady: true, limited: false,
    observations: [{ eventId: '1', date: '2026-10-01', value: 4, opportunity: 8 }], opportunityLabel: 'Targets',
    recentAllowance: 8, seasonAllowance: 8, defenseGames: 3, comparable: [] }).evidence;
  assert.equal(context.exports.readBotReport({ ...report(), projections: [{ ...projection, evidence }] }).projections[0].evidence.confidence, 'Uncalibrated');
  for (const bad of [{ ...evidence, confidence: 'High' }, { ...evidence, observed: { games: 1 } },
    { ...evidence, comparable: { ...evidence.comparable, adjustment: 10 } }, { ...evidence, observations: [{ value: NaN }] }])
    assert.throws(() => context.exports.readBotReport({ ...report(), projections: [{ ...projection, evidence: bad }] }), /incomplete player breakdown/);
  for (const invalid of [{}, { ...report(), editorial: undefined }, { ...report(), props: [{}] }, { ...report(), workload: [{}] }])
    assert.throws(() => context.exports.readBotReport(invalid), /incomplete player breakdown/);
  const page = readFileSync(new URL('../src/Gamewaire.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /<GamewireBot|gai-bot-tab/);
  const ui = readFileSync(new URL('../src/GamewireBot.tsx', import.meta.url), 'utf8');
  assert.match(ui, /aria-expanded=/); assert.match(ui, /Search-only player analysis/); assert.match(ui, /role="alert"/);
  assert.doesNotMatch(ui, /1 = fewest/);
  assert.match(ui, /const settled = Boolean\(week\?\.settled_at\)/);
  assert.match(ui, /\{settled && <th scope="col">Actual · Final<\/th>\}/);
  assert.match(ui, /controller\.current\?\.abort/);
  assert.doesNotMatch(ui, /gwb-compose|gwb-question|gwb-followups|botTopic|setMessages|setQuestion/);
});

function botWelcomeHarness({ directoryError = false, players = [player], snapshot = false, loadReport = (id, format) => ({ ...report({ format }), player: players.find((row) => row.id === id) }) } = {}) {
  const state = [], refs = [], effects = [], scrolls = [];
  const reportRequests = [], timers = new Map();
  let stateIndex = 0, refIndex = 0, directoryCalls = 0, reportCalls = 0;
  const code = ts.transpileModule(readFileSync(new URL('../src/GamewireBot.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const context = vm.createContext({ exports: {}, AbortController, Date, Error, window: {
    matchMedia() { return { matches: true }; },
    getComputedStyle() { return { zoom: '.75' }; },
    innerHeight: 900,
    requestAnimationFrame(callback) { callback(); return 1; },
    cancelAnimationFrame() {},
    setTimeout(callback, delay) { const timer = setTimeout(callback, delay); timers.set(timer, callback); return timer; },
    clearTimeout(timer) { clearTimeout(timer); timers.delete(timer); },
    addEventListener() {},
    removeEventListener() {},
  }, require: (name) => {
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name === 'react') return {
      useState(initial) {
        const index = stateIndex++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (next) => { state[index] = typeof next === 'function' ? next(state[index]) : next; }];
      },
      useRef(initial) { const index = refIndex++; return refs[index] ??= { current: initial }; },
      useEffect(callback) { effects.push(callback); },
    };
    if (name === './services/gamewireBot') return {
      readDirectorySnapshot: () => snapshot ? { players, warnings: [], week: 8, season: 2026, seasonType: 2, checkedAt: new Date(now).toISOString() } : null,
      writeDirectorySnapshot() {},
      async loadBotDirectory() { directoryCalls++; if (directoryError) throw new Error('Roster feed unavailable'); return { players, warnings: [], week: 8, season: 2026, seasonType: 2 }; },
      async loadBotReport(id, format, signal) { reportCalls++; reportRequests.push({ id, format }); return loadReport(id, format, signal); },
    };
    if (name === './services/foregroundRefresh') return { subscribeForegroundRefresh: () => () => {} };
    if (name === 'lucide-react') return new Proxy({}, { get: (_, icon) => icon });
    return {};
  } });
  vm.runInContext(code, context);
  const render = () => {
    stateIndex = 0; refIndex = 0;
    const tree = context.exports.NFLPlayerLab();
    const panel = find(tree, (node) => node.props?.id === 'gamewire-bot-panel');
    if (panel) panel.ref.current = { style: {}, parentElement: null, scrollIntoView: (options) => scrolls.push(options) };
    effects.splice(0).forEach((effect) => effect());
    return tree;
  };
  const find = (root, predicate) => {
    if (!root || typeof root !== 'object') return undefined;
    if (predicate(root)) return root;
    const children = Array.isArray(root) ? root : root.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) {
      const found = find(child, predicate); if (found) return found;
    }
  };
  const byClass = (tree, name) => find(tree, (node) => node.props?.className === name);
  const search = async (value) => {
    let tree = render();
    find(tree, (node) => node.props?.id === 'gwb-player-search').props.onChange({ target: { value } });
    await new Promise(setImmediate); tree = render();
    byClass(tree, 'gwb-hero-search').props.onSubmit({ preventDefault() {} });
    await new Promise(setImmediate);
    return render();
  };
  const expire = () => { for (const [timer, callback] of timers) { clearTimeout(timer); timers.delete(timer); callback(); } };
  const renderChild = (node) => { stateIndex = 100; refIndex = 100; return node.type(node.props); };
  return { render, renderChild, find, byClass, search, reportRequests, expire, scrolls, counts: () => ({ directoryCalls, reportCalls }) };
}
test('Opening a searched player scrolls to the blue analysis divider once; rerenders and clearing do not scroll', async () => {
  const ui = botWelcomeHarness({ players: [player, { ...player, id: '456', name: 'Other Receiver' }] });
  let tree = await ui.search(player.name);
  assert.equal(ui.scrolls.length, 1);
  assert.equal(ui.scrolls[0].block, 'start');
  assert.equal(ui.scrolls[0].behavior, 'auto', 'reduced-motion preference is respected');
  assert.equal(ui.find(tree, (node) => node.props?.id === 'gamewire-bot-panel').ref.current.style.minHeight, '1200px',
    'short reports reserve a full viewport after inherited desktop scaling');
  ui.render(); ui.render();
  assert.equal(ui.scrolls.length, 1);
  tree = await ui.search('Other Receiver');
  assert.equal(ui.scrolls.length, 2);
  const breakdown = ui.find(tree, (node) => node.props?.onClear && node.props?.report);
  breakdown.props.onClear(); ui.render();
  assert.equal(ui.scrolls.length, 2);
});
test('Saved player props carry GamewAIre published-pick branding inside the red card', async () => {
  const ui = botWelcomeHarness({ loadReport: () => ({ ...report(), props: [{
    selection: 'Test Runner Over 25.5 receiving yards', american: -110, book: 'Saved book',
    savedAt: new Date(now).toISOString(), breakdown: 'Published analysis.',
  }] }) });
  const tree = await ui.search(player.name);
  const breakdown = ui.renderChild(ui.find(tree, (node) => node.type?.name === 'Breakdown'));
  const lab = ui.renderChild(ui.find(breakdown, (node) => node.type?.name === 'PropLab'));
  const brand = ui.byClass(lab, 'gwb-published-brand');
  assert.ok(brand);
  assert.equal(ui.find(brand, (node) => node.type === 'strong').props.children, 'AI');
  assert.equal(ui.find(brand, (node) => node.type === 'small').props.children, 'PUBLISHED TOP PICK');
});
test('Matching players sit directly below search, before scoring and comparison controls', async () => {
  const ui = botWelcomeHarness({ players: [player, { ...player, id: '456', name: 'Test Receiver' }] });
  const tree = await ui.search('Test');
  const footer = ui.byClass(tree, 'gwb-hero-footer');
  const children = footer.props.children;
  const formIndex = children.findIndex((node) => node?.props?.className === 'gwb-hero-search');
  assert.equal(children[formIndex + 1].props.id, 'gwb-player-results');
  assert.equal(ui.find(ui.byClass(tree, 'gwb-panel'), (node) => node.props?.id === 'gwb-player-results'), undefined);
  assert.equal(ui.find(children[formIndex + 1], (node) => node.type === 'button').props.children[0].props.children, player.name);
});
test('Saved player directory lets search run before the roster refresh finishes', async () => {
  const ui = botWelcomeHarness({ snapshot: true });
  let tree = ui.render();
  ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.onChange({ target: { value: 'Test Runner' } });
  tree = ui.render();
  const results = ui.byClass(tree, 'gwb-search-results');
  assert.equal(ui.find(results, (node) => node.type === 'button').props.children[0].props.children, player.name);
  assert.equal(ui.find(results, (node) => node.type === 'button').props.disabled, false);
  assert.equal(ui.find(results, (node) => node.props?.role === 'status'), undefined);
  assert.equal(ui.counts().directoryCalls, 1, 'a saved list still warms in the background without blocking search');
});
test('Player search opens the lab, analyzes a unique match and keeps the report when closed', async () => {
  const ui = botWelcomeHarness();
  let tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-toggle').props['aria-expanded'], false);
  ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.onFocus();
  await new Promise(setImmediate);
  tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-toggle').props['aria-expanded'], true);
  ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.onChange({ target: { value: 'Test Runner' } });
  tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-search-results').props.children[1].length, 1);
  ui.byClass(tree, 'gwb-hero-search').props.onSubmit({ preventDefault() {} });
  await new Promise(setImmediate);
  tree = ui.render();
  const analysis = ui.byClass(tree, 'gwb-result').props.children.props.report;
  assert.equal(analysis.player.name, 'Test Runner');
  ui.byClass(tree, 'gwb-toggle').props.onClick();
  tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-panel'), undefined);
  ui.byClass(tree, 'gwb-toggle').props.onClick();
  tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report, analysis);
  assert.deepEqual(ui.counts(), { directoryCalls: 1, reportCalls: 1 });
});
test('Welcome search survives close/reopen and displays roster feed errors with a retry', async () => {
  const ui = botWelcomeHarness({ directoryError: true });
  let tree = ui.render();
  ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.onChange({ target: { value: 'Runner' } });
  await new Promise(setImmediate);
  tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-error').props.role, 'alert');
  assert.equal(ui.byClass(tree, 'gwb-error').props.children[0].props.children, 'Roster feed unavailable');
  assert.equal(ui.byClass(tree, 'gwb-error').props.children[1].props.children, 'Retry');
  ui.byClass(tree, 'gwb-toggle').props.onClick();
  tree = ui.render();
  assert.equal(ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.value, 'Runner');
  ui.byClass(tree, 'gwb-toggle').props.onClick();
  await new Promise(setImmediate);
  tree = ui.render();
  assert.equal(ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.value, 'Runner');
  assert.equal(ui.counts().directoryCalls, 2);
});
test('GamewAIre density is scoped to desktop and the blue preview keeps accessible phone input sizes', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const botCss = readFileSync(new URL('../src/gamewire-bot.css', import.meta.url), 'utf8');
  assert.match(app, /view === 'Gamewaire' \? 'page-wrap gamewaire-page'/);
  assert.match(css, /@media \(min-width: 1100px\) \{\s*\.page-wrap\.gamewaire-page \{ zoom: \.75;/);
  assert.match(css, /@media \(min-width: 1440px\) \{\s*\.page-wrap\.gamewaire-page \{ zoom: \.8;/);
  assert.match(css, /@media \(min-width: 1920px\) \{\s*\.page-wrap\.gamewaire-page \{ zoom: \.85;/);
  assert.match(botCss, /\.gwb-wordmark \{[^}]*var\(--display/);
  assert.match(botCss, /\.gwb-hero-footer \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  assert.match(botCss, /\.gwb-hero-search \{[^}]*width: 100%;/);
  assert.match(botCss, /\.gwb-prop-lab \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
  const phoneCss = botCss.slice(botCss.indexOf('@media (max-width: 600px)'));
  assert.match(phoneCss, /\.gwb\.gwb \.gwb-hero-search input \{ font-size: 16px;/);
  assert.doesNotMatch(phoneCss, /zoom:/);
  assert.match(phoneCss, /\.gwb-comparison \{ display: none;/);
  assert.match(phoneCss, /\.gwb-mobile-comparison \{ display: block;/);
  assert.match(phoneCss, /\.gwb-compare-pair \{[^}]*repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(phoneCss, /\.gwb-hero-title h3 \{ font-size: 23px;/);
  assert.match(phoneCss, /\.gwb-answer section \{ margin-top: 14px; padding-top: 12px;/);
  assert.match(botCss, /@media \(min-width: 1100px\) \{\s*\.gwb \{ zoom: \.94;/);
});
const secondPlayer = { ...player, id: '456', name: 'Other Receiver', position: 'WR' };
const thirdPlayer = { ...player, id: '789', name: 'Third Tight End', position: 'TE' };
test('Clear search removes typed text but preserves the selected player outlook', async () => {
  const ui = botWelcomeHarness();
  let tree = await ui.search(player.name);
  ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.onChange({ target: { value: 'New search' } });
  tree = ui.render();
  const clear = ui.find(tree, (node) => node.props?.['aria-label'] === 'Clear player search');
  assert.equal(clear.props.type, 'button');
  clear.props.onClick(); tree = ui.render();
  assert.equal(ui.find(tree, (node) => node.props?.id === 'gwb-player-search').props.value, '');
  assert.equal(ui.byClass(tree, 'gwb-search-results'), undefined);
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report.player.id, player.id);
});
test('Clear player removes their outlook without fetching again', async () => {
  const ui = botWelcomeHarness();
  let tree = await ui.search(player.name);
  const analysis = ui.renderChild(ui.byClass(tree, 'gwb-result').props.children);
  const close = ui.find(analysis, (node) => node.props?.['aria-label'] === `Clear ${player.name}`);
  assert.equal(close.props.className, 'gwb-clear-player');
  close.props.onClick(); tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-result'), undefined);
  assert.equal(ui.byClass(tree, 'gwb-selected-players'), undefined);
  assert.equal(ui.byClass(tree, 'gwb-followups'), undefined);
  ui.find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'half' } });
  assert.equal(ui.counts().reportCalls, 1, 'Cleared players cannot be refreshed by a scoring change');
  tree = await ui.search(player.name);
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report.player.id, player.id);
});
test('Clearing either comparison player preserves the other and allows refilling the cleared slot', async () => {
  const ui = botWelcomeHarness({ players: [player, secondPlayer] });
  let tree = await ui.search(player.name);
  ui.byClass(tree, 'gwb-compare-button').props.onClick();
  tree = await ui.search(secondPlayer.name);
  const first = ui.renderChild(ui.byClass(tree, 'gwb-comparison').props.children[0].props.children);
  ui.find(first, (node) => node.props?.['aria-label'] === `Clear ${player.name}`).props.onClick(); tree = ui.render();
  let columns = ui.byClass(tree, 'gwb-comparison').props.children;
  assert.equal(columns[0].props.children.props.className, 'gwb-compare-empty');
  assert.equal(columns[1].props.children.props.report.player.id, secondPlayer.id);
  assert.equal(ui.byClass(tree, 'gwb-compare-slots').props.children[0].props['aria-pressed'], true);
  tree = await ui.search(player.name);
  const mobile = ui.renderChild(ui.find(tree, (node) => node.type?.name === 'MobileComparison'));
  ui.find(mobile, (node) => node.props?.['aria-label'] === `Clear ${secondPlayer.name}`).props.onClick(); tree = ui.render();
  columns = ui.byClass(tree, 'gwb-comparison').props.children;
  assert.equal(columns[0].props.children.props.report.player.id, player.id);
  assert.equal(columns[1].props.children.props.className, 'gwb-compare-empty');
  ui.find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'half' } });
  await new Promise(setImmediate); tree = ui.render();
  assert.equal(ui.reportRequests.at(-1).id, player.id);
  assert.equal(ui.byClass(tree, 'gwb-comparison').props.children[1].props.children.props.className, 'gwb-compare-empty');
});
test('In-box clear controls remain available for failed reports and disabled during refresh', async () => {
  let fail = true;
  const ui = botWelcomeHarness({ loadReport: () => { if (fail) throw new Error('Feed unavailable'); return report(); } });
  let tree = await ui.search(player.name);
  const failedClose = ui.find(tree, (node) => node.props?.['aria-label'] === `Clear ${player.name}`);
  assert.equal(failedClose.props.className, 'gwb-clear-player');
  failedClose.props.onClick();
  assert.equal(ui.find(ui.render(), (node) => node.props?.['aria-label'] === `Clear ${player.name}`), undefined);
  fail = false; tree = await ui.search(player.name);
  const breakdown = ui.byClass(tree, 'gwb-result').props.children;
  const busyBox = ui.renderChild({ ...breakdown, props: { ...breakdown.props, busy: true } });
  assert.equal(ui.find(busyBox, (node) => node.props?.className === 'gwb-clear-player').props.disabled, true);
  const css = readFileSync(new URL('../src/gamewire-bot.css', import.meta.url), 'utf8');
  assert.match(css, /\.gwb \.gwb-hero-search input:focus \{ outline: none; box-shadow: none;/);
  assert.match(css, /\.gwb-hero-search:focus-within \{ border-color: #00aaff;/);
  assert.match(css, /\.gwb \.gwb-clear-player \{[^}]*top: 6px; right: 6px;/);
});
test('Searching a new player replaces the first player with one analysis and no chat area', async () => {
  const ui = botWelcomeHarness({ players: [player, secondPlayer] });
  let tree = await ui.search(player.name);
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report.player.id, player.id);
  tree = await ui.search(secondPlayer.name);
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report.player.id, secondPlayer.id);
  assert.equal(ui.byClass(tree, 'gwb-compose'), undefined);
  assert.equal(ui.byClass(tree, 'gwb-followups'), undefined);
});
test('Compare supports two distinct players, slot replacement, shared scoring and returning to single-player mode', async () => {
  const ui = botWelcomeHarness({ players: [player, secondPlayer, thirdPlayer] });
  let tree = await ui.search(player.name);
  ui.byClass(tree, 'gwb-compare-button').props.onClick(); tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-compare-button').props['aria-pressed'], true);
  assert.equal(ui.byClass(tree, 'gwb-compare-slots').props.children[1].props['aria-pressed'], true);
  tree = await ui.search(player.name);
  assert.equal(ui.byClass(tree, 'gwb-search-results').props.children[1].length, 0, 'Primary cannot also be selected as player 2');
  tree = await ui.search(secondPlayer.name);
  const outlines = () => ui.byClass(tree, 'gwb-comparison').props.children.map((column) => column.props.children);
  assert.equal(outlines()[0].props.report.player.id, player.id);
  assert.equal(outlines()[1].props.report.player.id, secondPlayer.id);
  assert.equal(ui.byClass(tree, 'gwb-result'), undefined);
  tree = await ui.search(thirdPlayer.name);
  assert.equal(outlines()[0].props.report.player.id, player.id);
  assert.equal(outlines()[1].props.report.player.id, thirdPlayer.id);
  ui.find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'half' } });
  await new Promise(setImmediate); tree = ui.render();
  assert.equal(outlines()[0].props.report.format, 'half');
  assert.equal(outlines()[1].props.report.format, 'half');
  assert.deepEqual(ui.reportRequests.slice(-2), [{ id: player.id, format: 'half' }, { id: thirdPlayer.id, format: 'half' }]);
  ui.byClass(tree, 'gwb-compare-button').props.onClick(); tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-comparison'), undefined);
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report.player.id, player.id);
  tree = await ui.search(secondPlayer.name);
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report.player.id, secondPlayer.id);
});
test('Comparison preserves a successful first player when the second fails and retries the failed request', async () => {
  let failing = true;
  const ui = botWelcomeHarness({ players: [player, secondPlayer], loadReport(id, format) {
    if (id === secondPlayer.id && failing) throw new Error('Player logs unavailable');
    return { ...report({ format }), player: id === player.id ? player : secondPlayer };
  } });
  let tree = await ui.search(player.name);
  ui.byClass(tree, 'gwb-compare-button').props.onClick();
  tree = await ui.search(secondPlayer.name);
  assert.match(ui.byClass(tree, 'gwb-error').props.children[0].props.children, /Other Receiver: Player logs unavailable/);
  assert.equal(ui.byClass(tree, 'gwb-comparison').props.children[0].props.children.props.report.player.id, player.id);
  failing = false;
  ui.byClass(tree, 'gwb-error').props.children[1].props.onClick();
  await new Promise(setImmediate); tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-error'), undefined);
  assert.equal(ui.byClass(tree, 'gwb-comparison').props.children[1].props.children.props.report.player.id, secondPlayer.id);
});
test('A replacement clears stale cards immediately and an older request cannot overwrite a newer player', async () => {
  const pending = new Map();
  const ui = botWelcomeHarness({ players: [player, secondPlayer], loadReport(id) {
    return new Promise((resolve) => pending.set(id, resolve));
  } });
  let tree = await ui.search(player.name);
  assert.equal(ui.byClass(tree, 'gwb-result'), undefined);
  tree = await ui.search(secondPlayer.name);
  ui.byClass(tree, 'gwb-search-results').props.children[1][0].props.onClick();
  pending.get(secondPlayer.id)({ ...report(), player: secondPlayer });
  await new Promise(setImmediate); tree = ui.render();
  pending.get(player.id)(report());
  await new Promise(setImmediate); tree = ui.render();
  assert.equal(ui.byClass(tree, 'gwb-result').props.children.props.report.player.id, secondPlayer.id);
});
test('A comparison timeout keeps a verified completed outlook and exposes the other player error', async () => {
  let timeOutSecond = false;
  const ui = botWelcomeHarness({ players: [player, secondPlayer], loadReport(id, format, signal) {
    if (timeOutSecond && id === secondPlayer.id) return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true }));
    return { ...report({ format }), player: id === player.id ? player : secondPlayer };
  } });
  let tree = await ui.search(player.name);
  ui.byClass(tree, 'gwb-compare-button').props.onClick();
  tree = await ui.search(secondPlayer.name);
  timeOutSecond = true;
  ui.find(tree, (node) => node.type === 'select').props.onChange({ target: { value: 'half' } });
  await new Promise(setImmediate); ui.expire();
  await new Promise(setImmediate); tree = ui.render();
  const columns = ui.byClass(tree, 'gwb-comparison').props.children;
  assert.equal(columns[0].props.children.props.report.player.id, player.id);
  assert.equal(columns[0].props.children.props.report.format, 'half');
  assert.match(ui.byClass(tree, 'gwb-error').props.children[0].props.children, /Other Receiver: Player breakdown timed out/);
  assert.doesNotMatch(ui.byClass(tree, 'gwb-error').props.children[0].props.children, /Test Runner:/);
});
test('Estimate cards show receptions with catch units and concise blurbs without the underlying model inputs', async () => {
  const projection = { market: 'player_receptions', label: 'Receptions', unit: 'receptions', estimate: 4.8, yards: null, baseline: 4, playerGames: 3,
    defenseAverage: 10, defenseGames: 5, share: 66.7, historyAverage: null, historyGames: 0, contenderAverage: null, contenderGames: 0,
    context: 'Internal model context', explanation: 'A favorable reception matchup lifts the outlook.', warnings: [], sourceGames: [] };
  const ui = botWelcomeHarness({ loadReport: () => ({ ...report(), projections: [projection] }) });
  const tree = await ui.search(player.name);
  const breakdown = ui.byClass(tree, 'gwb-result').props.children;
  const rendered = breakdown.type(breakdown.props);
  assert.equal(ui.byClass(rendered, 'gwb-projection-evidence'), undefined);
  const propLab = ui.find(rendered, (node) => node.type?.name === 'PropLab');
  const card = ui.byClass(ui.renderChild(propLab), 'gwb-projection');
  assert.equal(card.props.children.filter(Boolean).length, 2);
  assert.ok(card.props.children.some(node => node?.props?.children === projection.explanation));
  assert.deepEqual(card.props.children[0].props.children[1].props.children.props.children[0], 4.8);
  assert.match(JSON.stringify(card.props.children[0].props.children[1].props.children.props.children[1].props.children), /catches/);
});
test('Mobile comparison aligns real stats and estimates while keeping full analysis in accessible sections', async () => {
  const first = { ...report(), workload: [{ label: 'Carries', average: 15.7, games: 3 }], production: [{ label: 'Rushing yards', average: 84, games: 3 }],
    projections: [{ market: 'rush', label: 'Rushing yards', unit: 'yards', estimate: 82, limitedData: false, basis: 'current-season' }] };
  const second = { ...report(), player: secondPlayer, workload: [{ label: 'Targets', average: 8.3, games: 2 }],
    production: [{ label: 'Receiving yards', average: 53.7, games: 2 }], fantasyAverage: null,
    projections: [{ market: 'receiving', label: 'Receiving yards', unit: 'yards', estimate: null, limitedData: true }] };
  const ui = botWelcomeHarness({ players: [player, secondPlayer], loadReport: (id) => id === player.id ? first : second });
  let tree = await ui.search(player.name);
  ui.byClass(tree, 'gwb-compare-button').props.onClick();
  tree = await ui.search(secondPlayer.name);
  const component = ui.find(tree, (node) => node.type?.name === 'MobileComparison');
  let mobile = ui.renderChild(component);
  const select = (name) => {
    ui.find(mobile, (node) => node.props?.id === `gwb-compare-${name}-tab`).props.onClick();
    mobile = ui.renderChild(component);
  };
  assert.equal(ui.find(mobile, (node) => node.props?.id === 'gwb-compare-overview-tab').props['aria-selected'], true);
  const guidance = ui.find(mobile, (node) => node.type?.name === 'Guidance');
  assert.equal(guidance.props.report, first);
  assert.equal(ui.find(mobile, (node) => node.type?.name === 'Verdict').props.report, first);
  select('stats');
  assert.equal(ui.find(mobile, (node) => node.props?.role === 'tabpanel').props['aria-labelledby'], 'gwb-compare-stats-tab');
  const table = ui.find(mobile, (node) => node.type?.name === 'ComparisonTable');
  const rows = table.props.rows;
  assert.deepEqual(Array.from(rows.find((row) => row.key === 'Carries').values, (cell) => cell.value), [15.7, null]);
  assert.deepEqual(Array.from(rows.find((row) => row.key === 'Targets').values, (cell) => cell.value), [null, 8.3]);
  assert.match(rows.find((row) => row.key === 'Targets').values[1].note, /2 recorded games/);
  assert.equal(rows.find((row) => row.key === 'fantasy').values[1].value, null);
  const markup = ui.renderChild(table);
  assert.equal(markup.type, 'table');
  select('props');
  const estimates = ui.find(mobile, (node) => node.type?.name === 'ComparisonTable').props.rows;
  assert.deepEqual(Array.from(estimates[0].values, (cell) => cell.value), [82, null]);
  assert.equal(estimates[0].values[0].note, 'Current-season fallback');
  assert.deepEqual(Array.from(estimates[1].values, (cell) => cell.value), [null, null]);
  assert.equal(estimates[1].values[1].note, 'No verified stats');
  assert.equal(ui.find(mobile, (node) => node.type?.name === 'PropLab').props.report, first);
  assert.equal(ui.find(mobile, (node) => node.type === 'details'), undefined, 'Both full prop sections render immediately with no dropdown');
  select('matchup');
  assert.equal(ui.find(mobile, (node) => node.type?.name === 'Matchup').props.report, first);
  select('sources');
  assert.equal(ui.find(mobile, (node) => node.type?.name === 'Method').props.report, first);
  assert.deepEqual(ui.counts(), { directoryCalls: 1, reportCalls: 2 }, 'Changing sections does not request new reports or modify values');
});
test('Mobile comparison keeps the completed player when another slot is empty or fails', async () => {
  const ui = botWelcomeHarness({ players: [player, secondPlayer], loadReport(id) {
    if (id === secondPlayer.id) throw new Error('Second report unavailable');
    return report();
  } });
  let tree = await ui.search(player.name);
  ui.byClass(tree, 'gwb-compare-button').props.onClick();
  tree = await ui.search(secondPlayer.name);
  const component = ui.find(tree, (node) => node.type?.name === 'MobileComparison');
  assert.equal(component.props.reports[0].player.id, player.id);
  assert.equal(component.props.reports[1], null);
  const mobile = ui.renderChild(component);
  assert.ok(ui.find(mobile, (node) => node.type === 'p' && String(node.props.children).includes('use Retry')));
  assert.match(ui.byClass(tree, 'gwb-error').props.children[0].props.children, /Second report unavailable/);
});
test('Player analysis uses the same blue robot and pulse mark as the welcome banner', async () => {
  const ui = botWelcomeHarness();
  const tree = await ui.search(player.name);
  const hero = ui.find(tree, (node) => node.type?.name === 'BotMark');
  const breakdown = ui.byClass(tree, 'gwb-result').props.children;
  const header = ui.renderChild(breakdown);
  const compact = ui.find(header, (node) => node.type?.name === 'BotMark');
  assert.equal(compact.type, hero.type);
  assert.equal(compact.props.compact, true);
  const mark = ui.renderChild(compact);
  assert.equal(mark.props.className, 'gwb-hero-robot gwb-avatar');
  assert.equal(mark.props.children[1].props.className, 'gwb-robot-pulse');
  const css = readFileSync(new URL('../src/gamewire-bot.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /\.gwb-avatar \{[^}]*#e83c4a/);
});
test('Ranking quick-add filters position and existing ranks, supports keyboard/reorder, bulk review and publish retry', async () => {
  const state = [], refs = [], saves = [];
  let stateIndex = 0, refIndex = 0, rejectSave = false, confirmDiscard = false, confirms = 0, canEdit = true, accessError = '';
  const other = { ...player, id: '456', name: 'Another Runner' }, receiver = { ...player, id: '789', name: 'Test Receiver', position: 'WR' };
  const code = ts.transpileModule(readFileSync(new URL('../src/GamewireRankings.tsx', import.meta.url), 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const context = vm.createContext({ exports: {}, AbortController, Error, Event, setTimeout, clearTimeout, window: { setTimeout, clearTimeout,
    confirm() { confirms++; return confirmDiscard; }, dispatchEvent() { return true; } }, require(name) {
    if (name === 'react/jsx-runtime') return jsxRuntime;
    if (name.includes('useSimulationGraphicAccess')) return { useSimulationGraphicAccess: scope => {
      assert.equal(scope, 'rankings');
      return { allowed: canEdit, error: accessError };
    } };
    if (name === 'react') return { useEffect() {}, useRef(initial) { return refs[refIndex++] ??= { current: initial }; },
      useState(initial) { const i = stateIndex++; if (!(i in state)) state[i] = initial; return [state[i], (next) => { state[i] = next; }]; } };
    if (name.includes('_shared/gamewireRankings')) return rankingTools;
    if (name === './services/gamewireBot') return {
      async loadBotDirectory() { return { players: [player, other, receiver], season: 2026, week: 8, warnings: [] }; },
      async loadBotRankings(scope) { return { ...scope, playerIds: [], publishedAt: null }; },
      async saveBotRankings(list) { saves.push(list); if (rejectSave) throw new Error('Publishing unavailable'); return list; },
    };
    return {};
  } });
  vm.runInContext(code, context);
  const render = () => { stateIndex = 0; refIndex = 0; return context.exports.default(); };
  const find = (root, predicate) => {
    if (!root || typeof root !== 'object') return;
    if (predicate(root)) return root;
    for (const child of [Array.isArray(root) ? root : root.props?.children].flat(Infinity)) {
      const found = find(child, predicate); if (found) return found;
    }
  };
  const byClass = (name) => find(render(), (n) => n.props?.className === name);
  const search = (value) => find(render(), (n) => n.props?.id === 'gai-ranking-search').props.onChange({ target: { value } });
  const button = (text) => find(render(), (n) => n.type === 'button' && n.props.children === text);
  const ranks = () => byClass('gai-ranking-list').props.children;
  render().props.onToggle({ currentTarget: { open: true } }); await new Promise(setImmediate);
  const position = find(render(), (n) => n.type === 'select' && n.props.value === 'QB');
  position.props.onChange({ target: { value: 'RB' } }); await new Promise(setImmediate);
  search('Test');
  let matches = byClass('gai-ranking-matches').props.children[0];
  assert.equal(matches.length, 1, 'Wrong-position names excluded');
  matches[0].props.onClick();
  assert.equal(ranks().length, 1);
  search('Test'); assert.equal(byClass('gai-ranking-matches').props.children[0].length, 0, 'Existing rank excluded');
  search('Another');
  find(render(), (n) => n.props?.id === 'gai-ranking-search').props.onKeyDown({ key: 'Enter', preventDefault() {} });
  assert.equal(ranks().length, 2);
  find(render(), (n) => n.props?.['aria-label'] === 'Move rank 2 up').props.onClick();
  let publish = find(render(), (n) => n.type === 'button' && n.props.children?.[0] === 'Publish Week ');
  assert.equal(publish.props.disabled, false);
  rejectSave = true; publish.props.onClick(); await new Promise(setImmediate);
  assert.equal(ranks().length, 2); assert.equal(find(render(), (n) => n.props?.role === 'alert').props.children, 'Publishing unavailable');
  rejectSave = false; publish.props.onClick(); await new Promise(setImmediate);
  assert.deepEqual(Array.from(saves.at(-1).playerIds), [other.id, player.id]);
  const paste = find(render(), (n) => n.type === 'textarea');
  paste.props.onChange({ target: { value: '1. Test Runner\n2. Unknown' } });
  publish = find(render(), (n) => n.type === 'button' && n.props.children?.[0] === 'Publish Week ');
  assert.equal(publish.props.disabled, true);
  await button('Reload saved list').props.onClick(); assert.equal(confirms, 1); assert.equal(ranks().length, 2);
  button('Match pasted list').props.onClick();
  assert.equal(find(render(), (n) => n.type === 'textarea').props.value, '');
  assert.ok(find(render(), (n) => n.props?.['aria-label'] === 'Rank 2 player'), 'Unmatched pasted name remains reviewable');
  confirmDiscard = true; button('Reload saved list').props.onClick(); await new Promise(setImmediate);
  assert.equal(ranks().length, 0);
  canEdit = false;
  assert.equal(render(), null, 'Members cannot see the editor');
  accessError = 'Role lookup unavailable';
  assert.equal(render().props.role, 'alert');
  const page = readFileSync(new URL('../src/Gamewaire.tsx', import.meta.url), 'utf8');
  assert.match(page, /<GamewireRankings \/>/);
  assert.doesNotMatch(page, /canAnalyze && <GamewireRankings/);
});
test('Every owner/admin can read and publish top-30 lists without designated analysis-account access', async () => {
  const body = { season: 2026, week: 8, format: 'ppr', position: 'RB', playerIds: ['123'] };
  for (const role of ['owner', 'admin']) for (const action of ['rankings', 'save-rankings']) {
    const api = endpoint({ allowed: false, role, rankings: [ranking] });
    const response = await api.run({ ...body, action });
    assert.equal(response.status, 200, `${role}: ${action}`);
    assert.equal(api.rpcs.includes('gamewaire_can_admin'), false);
    assert.equal(api.queries.find(query => query.table === 'livewire_roles').filters.user_id, 'member', 'Permission uses the verified caller, not the designated account or request input');
  }
  for (const role of [null, 'member', 'editor']) {
    const api = endpoint({ allowed: false, role });
    assert.equal((await api.run({ ...body, action: 'save-rankings' })).status, 403);
    assert.equal(api.writes.length, 0);
  }
  const failure = endpoint({ roleFailure: true });
  assert.equal((await failure.run({ ...body, action: 'save-rankings' })).status, 502);
  assert.equal(failure.writes.length, 0);
});
test('Ranking editor endpoints deny members and validate scope, position and duplicate players before publishing', async () => {
  const body = { action: 'save-rankings', season: 2026, week: 8, format: 'ppr', position: 'RB', playerIds: ['123'] };
  for (const action of ['rankings', 'save-rankings']) {
    const api = endpoint({ allowed: false }), response = await api.run({ ...body, action });
    assert.equal(response.status, 403); assert.equal(api.calls.length, 0); assert.equal(api.writes.length, 0);
  }
  for (const change of [{ week: 0 }, { week: 19 }, { format: 'superflex' }, { playerIds: [] }, { playerIds: ['123', '123'] }, { playerIds: ['999'] }, { position: 'WR' }, { season: 2025 }]) {
    const api = endpoint(), response = await api.run({ ...body, ...change });
    assert.equal(response.status, 400, JSON.stringify(change));
    assert.ok(!api.rpcs.includes('gamewire_bot_save_rankings'));
  }
  const api = endpoint();
  const savedResponse = await api.run(body), published = await savedResponse.json();
  assert.equal(savedResponse.status, 200, JSON.stringify(published));
  assert.deepEqual(published.playerIds, ['123']); assert.ok(published.publishedAt);
  assert.ok(api.rpcs.includes('gamewire_bot_save_rankings'));
  const read = await (await endpoint({ rankings: [ranking] }).run({ ...body, action: 'rankings' })).json();
  assert.deepEqual(read.playerIds, ['123']);
});
test('Pasted ranks require exact identity, flag ambiguity and preserve line order for review', () => {
  const receiver = { ...player, id: '456', name: 'Another Runner' };
  const matched = rankingTools.matchRankingPaste('1. Test Runner PIT\n2) Another Runner', [player, receiver], 'RB');
  assert.deepEqual(matched.map((row) => row.playerId), ['123', '456']);
  assert.equal(rankingTools.matchRankingPaste('Test Runner', [player, { ...player, id: '789' }], 'RB')[0].playerId, '');
  assert.equal(rankingTools.matchRankingPaste('Unknown Person', [player], 'RB')[0].playerId, '');
  assert.equal(rankingTools.matchRankingPaste('Test Runner', [player], 'WR')[0].playerId, '');
  assert.throws(() => rankingTools.matchRankingPaste(Array(31).fill('Test Runner').join('\n'), [player], 'RB'), /1 to 30/);
});
test('Editorial rankings never alter independent estimates or fill missing metrics', () => {
  const base = { ...report(), projections: [{ estimate: 100, yards: 100, unit: 'yards', explanation: 'Matchup context.' }, { estimate: 4, yards: null, unit: 'receptions', explanation: 'Catches.' }, { estimate: null, yards: null }] };
  const top = bot.applyBotEditorial(base, [], [{ ...ranking, rank: 1 }]);
  const low = bot.applyBotEditorial(base, [], [{ ...ranking, rank: 30 }]);
  assert.equal(top.projections[0].estimate, 100); assert.equal(low.projections[0].estimate, 100);
  assert.equal(top.projections[1].estimate, 4); assert.equal(top.projections[1].yards, null);
  assert.equal(top.projections[2].estimate, null); assert.equal(base.projections[0].estimate, 100);
  assert.equal(bot.applyBotEditorial({ ...base, eligibleForGuidance: false }, [], [{ ...ranking, rank: 1 }]).projections[0].estimate, 100);
  assert.equal(bot.applyBotEditorial(base, [], [{ ...ranking, scoring_format: 'standard' }]).projections[0].estimate, 100);
});
