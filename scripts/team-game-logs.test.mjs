import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { mapEvent, readTeam } from '../src/services/sportsData.ts';
import { espnWebSportsBase } from '../src/services/sportsDatabase.ts';
import { fetchTeamMarketRecords, readTeamScoringRanks, recentTeamGames, teamStraightRecord, teamVenueRecords } from '../src/services/teamProfile.ts';

const compile = (file, jsx = false) => ts.transpileModule(readFileSync(new URL(file, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, ...(jsx ? { jsx: ts.JsxEmit.ReactJSX } : {}) },
}).outputText;
const away = { id: '1', displayName: 'Atlanta Hawks', abbreviation: 'ATL', color: 'c8102e' };
const home = { id: '2', displayName: 'Boston Celtics', abbreviation: 'BOS', color: '007a33' };
function event(id = '401', date = '2025-01-03T00:00:00Z') {
  return { id, date, competitions: [{ status: { type: { completed: true, state: 'post', name: 'STATUS_FINAL' } },
    competitors: [{ homeAway: 'away', team: away, score: { value: 100 } }, { homeAway: 'home', team: home, score: { displayValue: '90' } }] }] };
}
const payload = (events = [event()], type = 2) => ({ team: { id: '1' }, season: { year: 2025, type }, events });
function service() {
  const saved = new Map(), requests = [], sharedRequests = [];
  let handler = async () => ({ ok: true, json: async () => payload() });
  let sharedHandler = async () => null;
  const context = vm.createContext({ exports: {}, AbortSignal, Date, Error, console: { warn() {} },
    require(name) {
      if (name === './sportsData.ts') return { mapEvent, readTeam };
      if (name === './renderSnapshots.ts') return {
        readRenderSnapshot: (kind, key) => saved.get(`${kind}:${key}`),
        saveRenderSnapshot: (kind, key, value) => saved.set(`${kind}:${key}`, value),
      };
      if (name === './sportsDatabase.ts') return {
        espnWebSportsBase,
        fetchStaticSports: (url, signal) => { requests.push(url); return handler(url, signal); },
        readSportsDatabase: (url, signal) => { sharedRequests.push(url); return sharedHandler(url, signal); },
      };
      throw new Error(name);
    },
  });
  vm.runInContext(compile('../src/services/teamGameLogs.ts'), context);
  return { api: context.exports, requests, sharedRequests, saved, respond: fn => { handler = fn; }, respondShared: fn => { sharedHandler = fn; } };
}
test('directory validates identities and season; season labels preserve NBA ending-year convention', () => {
  const { api } = service();
  const data = { sports: [{ leagues: [{ season: { year: 2025 }, teams: [{ team: home }, { team: away }] }] }] };
  assert.equal(api.parseTeamLogDirectory(data).teams.length, 2);
  assert.equal(api.teamSeasonLabel('NBA', 2025), '2024-25');
  assert.equal(api.teamSeasonLabel('NFL', 2025), '2025');
  assert.throws(() => api.parseTeamLogDirectory({}), /unavailable/);
  data.sports[0].leagues[0].teams[0].team = { id: '2' };
  assert.throws(() => api.parseTeamLogDirectory(data), /identities/);
});
const directoryTeams = size => Array.from({ length: size }, (_, index) => ({
  team: { id: String(index + 1), abbreviation: `T${index + 1}`, displayName: `Team ${index + 1}` },
}));
const standingsDirectory = (league, entries, year = 2026) => ({
  abbreviation: league, season: { year }, children: [{ standings: { entries } }],
});

for (const [league, size, path] of [['NFL', 32, 'football/nfl'], ['NBA', 30, 'basketball/nba']]) {
  test(`${league} directory recovers from a shared 503 with complete verified teams and keeps saved colors`, async () => {
    const f = service();
    const entries = directoryTeams(size);
    const saved = { season: 2025, teams: [readTeam({ team: { ...entries[0].team, color: '123456' } })] };
    f.saved.set(`teamDirectory:${league}`, saved);
    f.respondShared(async () => { throw new Error('Public refresh returned HTTP 503'); });
    f.respond(async () => ({ ok: true, json: async () => standingsDirectory(league, entries) }));

    const directory = await f.api.fetchTeamLogDirectory(league, undefined, true);
    assert.equal(directory.season, 2026);
    assert.equal(directory.teams.length, size);
    assert.equal(directory.teams.find(team => team.id === '1').color, '#123456');
    assert.equal(directory.teams.find(team => team.id === '2').color, '', 'do not invent unreported colors');
    assert.equal(f.saved.get(`teamDirectory:${league}`), directory);
    assert.equal(await f.api.fetchTeamLogDirectory(league), directory);
    assert.deepEqual(f.sharedRequests, [`https://site.api.espn.com/apis/site/v2/sports/${path}/teams?limit=100`]);
    assert.deepEqual(f.requests, [`https://site.web.api.espn.com/apis/v2/sports/${path}/standings?type=0&level=2`]);
  });
}

test('a successful shared team directory avoids a redundant standings request', async () => {
  const f = service(), teams = directoryTeams(32);
  f.respondShared(async () => ({ json: async () => ({ sports: [{ leagues: [{ season: { year: 2026 }, teams }] }] }) }));
  const directory = await f.api.fetchTeamLogDirectory('NFL');
  assert.equal(directory.teams.length, teams.length);
  assert.equal(f.requests.length, 0);
});

test('bad or older fallback data cannot erase a complete saved directory', async () => {
  const f = service(), entries = directoryTeams(30);
  const saved = { season: 2027, teams: entries.map(readTeam) };
  f.saved.set('teamDirectory:NBA', saved);
  for (const [payload, error] of [
    [standingsDirectory('NBA', entries.slice(1), 2027), /all 30 teams/],
    [standingsDirectory('NFL', entries, 2027), /wrong league/],
    [standingsDirectory('NBA', entries, 2026), /older season/],
  ]) {
    f.respond(async () => ({ ok: true, json: async () => payload }));
    await assert.rejects(f.api.fetchTeamLogDirectory('NBA', undefined, true), error);
    assert.equal(f.saved.get('teamDirectory:NBA'), saved);
  }
});

test('Regular-season research does not depend on empty postseason feeds or overwrite all-phase caches', async () => {
  const f = service();
  f.respond(async url => {
    assert.match(url, /seasontype=2/);
    return { ok: true, json: async () => payload() };
  });
  const entries = await f.api.fetchTeamRegularGameLog('NFL', '1', 2025);
  assert.equal(entries.length, 1);
  assert.equal(f.requests.length, 1);
  assert.ok(f.saved.has('teamGameLog:NFL:1:2025:regular'));
  assert.ok(!f.saved.has('teamGameLog:NFL:1:2025'));
  await f.api.fetchTeamRegularGameLog('NFL', '1', 2025);
  assert.equal(f.requests.length, 1);
});
test('completed games normalize score objects, sort, deduplicate and preserve zero scores', () => {
  const { api } = service();
  const zero = event('402', '2025-01-04T00:00:00Z');
  zero.competitions[0].competitors[0].score = 0;
  const entries = api.parseTeamGameLog(payload([event(), zero, event()]), 'NBA', '1', 2025, 2);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].game.eventId, '402');
  assert.equal(entries[0].game.away.score, 0);
  assert.equal(entries[0].game.status, 'FINAL');
  assert.equal(api.teamLogResult(entries[0].game, '1'), 'L');
  assert.equal(api.teamLogResult(entries[1].game, '1'), 'W');
});
test('historical and cached games recover team colors by ID without changing scores or mutating saved games', () => {
  const { api } = service();
  for (const league of ['NBA', 'NFL']) {
    const historical = event();
    for (const row of historical.competitions[0].competitors) {
      row.team = { ...row.team };
      delete row.team.color;
    }
    const original = api.parseTeamGameLog(payload([historical]), league, '1', 2025, 2)[0].game;
    const before = JSON.stringify(original);
    const corrected = api.teamLogGameColors(original, [
      { ...readTeam({ team: away }), color: '#c8102e' }, { ...readTeam({ team: home }), color: '#007a33' },
    ]);
    assert.equal(corrected.away.color, '#c8102e');
    assert.equal(corrected.home.color, '#007a33');
    assert.equal(corrected.away.score, original.away.score);
    assert.equal(corrected.home.score, original.home.score);
    assert.equal(JSON.stringify(original), before);
    assert.equal(api.teamLogGameColors(corrected, []).away.color, '#c8102e');
    assert.equal(api.teamLogGameColors(corrected, [{ id: '1', color: 'invalid' }]).away.color, '#c8102e');
  }
});
test('exclude live, future and canceled games; never invent missing scores or identities', () => {
  const { api } = service();
  for (const change of [
    e => { e.competitions[0].status.type.completed = false; },
    e => { e.competitions[0].status.type.name = 'STATUS_CANCELED'; },
    e => { e.date = '2099-01-01T00:00:00Z'; },
  ]) {
    const e = event(); change(e);
    assert.equal(api.parseTeamGameLog(payload([e]), 'NBA', '1', 2025, 2).length, 0);
  }
  for (const change of [
    e => { delete e.competitions[0].competitors[0].score; },
    e => { e.competitions[0].competitors[0].team = { id: '1' }; },
    e => { e.date = 'invalid'; },
  ]) {
    const e = event(); change(e);
    assert.throws(() => api.parseTeamGameLog(payload([e]), 'NFL', '1', 2025, 2));
  }
  assert.throws(() => api.parseTeamGameLog(payload(), 'NBA', '2', 2025, 2), /different team/);
  assert.throws(() => api.parseTeamGameLog(payload(), 'NBA', '1', 2024, 2), /season/);
  assert.throws(() => api.parseTeamGameLog(payload(), 'NBA', '1', 2025, 3), /phase/);
  assert.equal(api.parseTeamGameLog(payload([]), 'NFL', '1', 2025, 3).length, 0);
});
test('historical feeds use requestedSeason rather than the always-current top-level season', () => {
  const { api } = service();
  const data = { ...payload(), season: { year: 2027, type: 2 }, requestedSeason: { year: 2025, type: 1 } };
  data.events[0].season = { year: 2025 };
  data.events[0].seasonType = { type: 1 };
  assert.equal(api.parseTeamGameLog(data, 'NBA', '1', 2025, 1).length, 1);
  data.events[0].season.year = 2024;
  assert.throws(() => api.parseTeamGameLog(data, 'NBA', '1', 2025, 1), /different season/);
});
test('historical seasons with no playoffs keep their verified regular-season games', async () => {
  const { api, respond } = service();
  respond(async url => {
    const phase = Number(new URL(url).searchParams.get('seasontype'));
    return { ok: true, json: async () => phase === 2 ? payload() : { team: { id: '1' }, season: { year: 2027, type: 2 }, events: [] } };
  });
  const entries = await api.fetchTeamGameLog('NFL', '1', 2025);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].seasonType, 2);
  assert.throws(() => api.parseTeamGameLog({ ...payload([]), requestedSeason: { year: 2027, type: 3 } }, 'NFL', '1', 2025, 3), /different season/);
});
test('requests three phases on demand and scopes cache by team, league and season; retry bypasses cache', async () => {
  const s = service();
  s.respond(async url => {
    const parsed = new URL(url), phase = Number(parsed.searchParams.get('seasontype'));
    return { ok: true, json: async () => payload([event(String(400 + phase))], phase) };
  });
  assert.equal(s.requests.length, 0);
  assert.equal((await s.api.fetchTeamGameLog('NBA', '1', 2025)).length, 3);
  assert.equal(s.requests.length, 3);
  assert.ok(s.requests.every(url => new URL(url).hostname === 'site.web.api.espn.com'));
  await s.api.fetchTeamGameLog('NBA', '1', 2025);
  assert.equal(s.requests.length, 3);
  await s.api.fetchTeamGameLog('NBA', '1', 2025, undefined, true);
  assert.equal(s.requests.length, 6);
  assert.notEqual(s.api.teamLogKey('NBA', '1', 2025), s.api.teamLogKey('NFL', '1', 2025));
  await assert.rejects(s.api.fetchTeamGameLog('NBA', '1', 2024), /season/);
  s.respond(async () => ({ ok: false, status: 503 }));
  await assert.rejects(s.api.fetchTeamGameLog('NBA', '2', 2025), /HTTP 503/);
  const controller = new AbortController(); controller.abort();
  s.respond(async () => ({ ok: true, json: async () => payload([]) }));
  await assert.rejects(s.api.fetchTeamGameLog('NBA', '1', 2025, controller.signal, true), /abort/i);
});

function profileGame(id, date, { season = 2025, league = 'NFL', ownHome = false, score = [24, 20], neutralSite = false } = {}) {
  const raw = { ...event(String(id), date), season: { year: season } };
  const competition = raw.competitions[0];
  competition.neutralSite = neutralSite;
  for (const [index, side] of competition.competitors.entries()) {
    side.team = (index === 0) === ownHome ? home : away;
    side.score = score[index];
  }
  return mapEvent(raw, { league, path: league === 'NFL' ? 'football/nfl' : 'basketball/nba', sport: league === 'NFL' ? 'Football' : 'Basketball' });
}

test('team profile shares the newest ten competitive finals across seasons and scopes venue records to the current regular season', () => {
  const earlier = Array.from({ length: 10 }, (_, index) => ({
    game: profileGame(500 + index, `2025-01-${String(index + 1).padStart(2, '0')}T00:00:00Z`, { season: 2024 }), seasonType: 3,
  }));
  const current = [
    { game: profileGame(610, '2025-12-10T00:00:00Z', { ownHome: true }), seasonType: 3 },
    { game: profileGame(609, '2025-12-09T00:00:00Z', { ownHome: true, score: [21, 21] }), seasonType: 2 },
    { game: profileGame(608, '2025-12-08T00:00:00Z'), seasonType: 2 },
    { game: profileGame(607, '2025-12-07T00:00:00Z', { neutralSite: true }), seasonType: 2 },
    { game: profileGame(606, '2025-12-06T00:00:00Z'), seasonType: 1 },
    { game: { ...profileGame(611, '2025-12-11T00:00:00Z'), status: 'LIVE' }, seasonType: 2 },
  ];
  const games = recentTeamGames([...earlier, ...current, current[2]], '1', 2025);
  assert.deepEqual(games.map(game => game.eventId), ['610', '609', '608', '607', '509', '508', '507', '506', '505', '504']);
  assert.deepEqual(teamStraightRecord(games, '1'), [8, 1, 1]);
  assert.deepEqual(teamVenueRecords([...earlier, ...current], '1', 2025), { home: [0, 0, 1], away: [1, 0, 0] });
});

test('grades closing spreads from the selected team perspective and totals independently, without using open or mismatched lines', async t => {
  const games = [
    profileGame(701, '2025-01-03T00:00:00Z', { league: 'NBA', score: [20, 24] }),
    profileGame(702, '2025-01-04T00:00:00Z', { league: 'NBA', score: [24, 21], ownHome: true }),
    profileGame(703, '2025-01-05T00:00:00Z', { league: 'NBA', score: [17, 24] }),
    profileGame(704, '2025-01-06T00:00:00Z', { league: 'NBA' }),
    profileGame(705, '2025-01-07T00:00:00Z', { league: 'NBA' }),
    profileGame(706, '2025-01-08T00:00:00Z', { league: 'NBA' }),
  ];
  const lines = [
    ['-4.5', '+4.5', 'o44', 'u44'],
    ['+3', '-3', 'o42.5', 'u42.5'],
    ['-5', '+5', 'o45', 'u45'],
    [undefined, '+3', 'o46', 'u46'],
    ['+3', '-3', 'o44', 'u45'], // Bad total, usable spread.
    ['+3', '-3', 'o41', 'u41'], // Wrong team identity, neither line counts.
  ];
  t.mock.method(console, 'warn', () => {});
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    const id = new URL(url).searchParams.get('event');
    const index = games.findIndex(game => game.eventId === id), game = games[index];
    const [homeLine, awayLine, over, under] = lines[index];
    const side = line => ({ open: { line: '0' }, close: { line } });
    return Response.json({
      header: { id, competitions: [{ date: game.date, status: { type: { completed: true, state: 'post' } },
        competitors: [{ homeAway: 'home', team: { id: game.home.id } }, { homeAway: 'away', team: { id: index === 5 ? '3' : game.away.id } }] }] },
      pickcenter: [{ provider: { name: 'Verified book' }, spread: 0, overUnder: 50,
        pointSpread: { home: side(homeLine), away: side(awayLine) }, total: { over: side(over), under: side(under) } }],
    });
  });
  const result = await fetchTeamMarketRecords(games, '1', new AbortController().signal);
  assert.deepEqual(result, { spread: [2, 1, 1], total: [1, 2, 1], failed: 2 });
  assert.equal(requests.length, 6);
  assert.ok(requests.every(url => url.startsWith('https://site.web.api.espn.com/') && url.includes('/basketball/nba/summary')));
});

test('offense and defense ranks compare the full league by points per game, not point totals or wins', () => {
  const standings = (teamCount, season) => ({ season: { year: season }, children: [{ standings: {
    entries: Array.from({ length: teamCount }, (_, index) => {
      const [wins, losses, ties, scored, allowed] = [
        [1, 0, 1, 60, 20], [3, 1, 0, 120, 40], [4, 0, 0, 116, 44],
      ][index] ?? [0, 4, 0, 48, 80];
      return { team: { id: String(index + 1), displayName: `Team ${index + 1}` }, stats: Object.entries({
        wins, losses, ties, pointsFor: scored, pointsAgainst: allowed,
      }).map(([name, value]) => ({ name, value })) };
    }),
  } }] });
  const ranks = readTeamScoringRanks(standings(32, 2025), 'NFL', 2025);
  assert.deepEqual(ranks.get('1'), {
    leagueSize: 32, offense: { rank: 1, tied: true, average: 30 }, defense: { rank: 1, tied: true, average: 10 },
  });
  assert.equal(ranks.get('3').offense.rank, 3);
  assert.equal(ranks.get('3').defense.rank, 3);
  assert.equal(readTeamScoringRanks(standings(30, 2025), 'NBA', 2025).get('1').leagueSize, 30);
  assert.throws(() => readTeamScoringRanks(standings(29, 2025), 'NBA', 2025), /all 30 teams/);
  assert.throws(() => readTeamScoringRanks(standings(32, 2024), 'NFL', 2025), /wrong season/);
});

for (const league of ['NBA', 'NFL']) for (const direct of [false, true]) test(`${league} ${direct ? 'direct team link' : 'directory'} opens historical box score and returns to selected season`, async () => {
  const s = service(), team = readTeam({ team: away });
  const entries = s.api.parseTeamGameLog(payload(), league, '1', 2025, 2);
  const slots = [], effects = [], requests = [];
  let cursor = 0, tree, returnedToSearch = false;
  const jsx = (type, props) => ({ type, props });
  const context = vm.createContext({ exports: {}, AbortController, Error,
    require(name) {
      if (name === 'react') return {
        useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial;
          return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next; }]; },
        useRef(initial) { return slots[cursor++] ??= { current: initial }; },
        useEffect(fn, deps) { const i = cursor++; if (!slots[i] || deps.some((d, n) => d !== slots[i].deps[n]))
          effects.push(() => { slots[i]?.cleanup?.(); slots[i] = { deps, cleanup: fn() }; }); },
      };
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
      if (name === './useSwipeBack') return { useSwipeBack: () => ({ current: null }) };
      if (name === './OfflineStatus') return { useOnlineStatus: () => true };
      if (name === './services/renderSnapshots') return { readRenderSnapshot: () => null };
      if (name === './services/teamGameLogs') return { ...s.api,
        fetchTeamLogDirectory: async () => ({ teams: [team, readTeam({ team: home })], season: 2025 }),
        fetchTeamGameLog: async (...args) => { requests.push(args); return entries; },
      };
      return { default: name, ChevronLeft: 'left', ChevronRight: 'right' };
    },
  });
  vm.runInContext(compile('../src/TeamGameLogs.tsx', true), context);
  const render = async () => {
    cursor = 0; tree = context.exports.default({ league, ...(direct ? { initialTeam: team, initialSeason: 2024 } : {}), favorites: [], onToggleFavorite() {}, onOpenPlayer() {},
      onReturnToSearch() { returnedToSearch = true; } });
    effects.splice(0).forEach(fn => fn()); await Promise.resolve();
  };
  const nodes = () => {
    const found = [];
    const visit = n => { if (Array.isArray(n)) return n.forEach(visit); if (!n || typeof n !== 'object') return;
      found.push(n); visit(n.props?.children); };
    visit(tree); return found;
  };
  await render(); await render();
  if (direct) {
    assert.equal(requests.at(-1)[1], team.id);
    assert.equal(requests.at(-1)[2], 2024);
  } else {
    assert.equal(requests.length, 0, 'No schedules loaded before team selection');
    nodes().find(n => n.props?.className === 'team-log-directory').props.children[0].props.onClick();
  }
  await render(); await render();
  nodes().find(n => n.type === 'select').props.onChange({ target: { value: '2024' } });
  await render(); await render();
  assert.equal(requests.at(-1)[2], 2024);
  const overview = nodes().find(n => n.type === './TeamProfileOverview');
  assert.equal(overview.props.league, league);
  assert.equal(overview.props.teamId, team.id);
  assert.equal(overview.props.season, 2024);
  assert.equal(overview.props.entries, entries);
  nodes().find(n => n.props?.['data-team-log-game']).props.onClick();
  await render();
  const box = nodes().find(n => n.type === (league === 'NBA' ? './NBAExperience' : './TheWire'));
  assert.equal(box.props.openGameId, entries[0].game.id);
  assert.equal(box.props.games[0].away.color, team.color);
  assert.equal(box.props.games[0].home.color, `#${home.color}`);
  assert.equal(box.props.backLabel, 'Team game log');
  if (league === 'NFL') assert.equal(box.props.openToBoxScore, true);
  assert.equal(typeof box.props.onOpenTeamLog, 'function');
  box.props.onBackToGames(); await render();
  assert.equal(nodes().find(n => n.type === 'select').props.value, 2024);
  nodes().find(n => n.props?.['data-team-log-game']).props.onClick(); await render();
  nodes().find(n => n.type === (league === 'NBA' ? './NBAExperience' : './TheWire')).props.onOpenTeamLog(readTeam({ team: home }), 2025);
  await render(); await render();
  assert.equal(requests.at(-1)[1], '2');
  assert.equal(nodes().find(n => n.type === 'select').props.value, 2025);
  const returnButton = nodes().find(n => n.type === 'button' && n.props.children?.at?.(-1) === 'Return to Search');
  assert.ok(returnButton);
  returnButton.props.onClick();
  assert.equal(returnedToSearch, true);
});
