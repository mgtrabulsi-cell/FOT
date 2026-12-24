import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { isNBASlateComplete, nbaCalendarDate, nextNBACalendarDate, shiftNBACalendarDate } from '../src/services/sportsData.ts';

const appSource = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const app = ts.createSourceFile('App.tsx', appSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const effects = [];
function visit(node) {
  if (ts.isCallExpression(node) && node.expression.getText(app) === 'useEffect') effects.push(node.arguments[0].getText(app));
  ts.forEachChild(node, visit);
}
visit(app);
const compile = (source, context) => vm.runInContext(ts.transpileModule(`(${source})`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText, context);

test('NBA auto-rollover waits for the last final even after a refresh, while manually selected dates stay put', async () => {
  for (const nbaDateOverride of [false, true]) {
    const selectedNBADate = '2026-12-21', switched = [], noop = () => {};
    const final = { id: 'NBA:1', status: 'FINAL', period: 'Final' };
    const late = { id: 'NBA:2', status: 'LIVE', period: 'OT2' };
    let games = [final, late], tick;
    const context = vm.createContext({ AbortController, console, nbaDateOverride, selectedNBADate, nbaRetry: 1,
      loadedNBASchedule: { current: { date: selectedNBADate, games } }, wireVisibleRef: { current: true },
      document: { visibilityState: 'visible' }, navigator: { onLine: true },
      window: { setInterval: callback => { tick = callback; return 1; }, clearInterval: noop },
      readRenderSnapshot: () => ({ games }), fetchNBAScoreboard: async () => games,
      isNBASlateComplete, nbaCalendarDate: () => nbaCalendarDate(new Date('2026-12-22T06:00:00Z')),
      setSelectedNBADate: value => switched.push(value), setNBAGames: noop, setNBAGamesDate: noop,
      setNBAStatus: noop, setNBAError: noop, setNBAWarmReadyKey: noop,
    });
    const stop = compile(effects.find(effect => effect.includes('fetchNBAScoreboard(') && effect.includes('setNBAWarmReadyKey')), context)();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(switched, [], 'An overnight refresh must keep the game in overtime visible');
    games = [final, { ...late, status: 'FINAL' }, { id: 'NBA:3', status: 'UPCOMING', period: 'Postponed' }];
    tick();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(switched, nbaDateOverride ? [] : ['2026-12-22']);
    stop();
  }
});

test('NBA off days open the next available games and simulation date unless manually selected', async () => {
  const selectedNBADate = '2026-12-24', noop = () => {};
  const calendar = nextNBACalendarDate({ leagues: [{ calendar: ['2026-12-23T05:00Z', '2026-12-25T05:00Z'] }] }, selectedNBADate);
  assert.equal(calendar, '2026-12-25');
  for (const [nbaDateOverride, hint, expected] of [[false, calendar, '2026-12-25'], [false, undefined, '2026-12-27'], [true, calendar, null]]) {
    const dates = [], switched = [], games = [{ id: 'NBA:25', status: 'UPCOMING' }];
    const context = vm.createContext({ AbortController, console, nbaDateOverride, selectedNBADate, nbaRetry: 0,
      loadedNBASchedule: { current: { date: selectedNBADate, games: [] } }, window: { setInterval: noop, clearInterval: noop },
      readRenderSnapshot: () => null, fetchStoredNBAScoreboard: async () => null, shiftNBACalendarDate,
      fetchNBAScoreboard: async (date, signal, onSchedule, onNextDate) => {
        dates.push(date);
        if (date === selectedNBADate && hint) onNextDate(hint);
        return date === expected ? games : [];
      }, isNBASlateComplete, nbaCalendarDate: () => selectedNBADate,
      setSelectedNBADate: date => switched.push(date), setNBAGames: noop, setNBAGamesDate: noop,
      setNBAStatus: noop, setNBAError: noop, setNBAWarmReadyKey: noop,
    });
    const stop = compile(effects.find(effect => effect.includes('fetchNBAScoreboard(') && effect.includes('setNBAWarmReadyKey')), context)();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(switched, expected ? [expected] : []);
    assert.equal(dates.at(-1), expected ?? selectedNBADate);
    stop();
  }
});

test('Feed viewing pauses heavy sports preloads on phone and desktop without gating scoreboard reads', () => {
  const declarations = new Map();
  function collect(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) declarations.set(node.name.getText(app), node.initializer.getText(app));
    ts.forEachChild(node, collect);
  }
  collect(app);
  for (const mobile of [false, true]) {
    for (const view of ['LiveWire', 'Analyst', 'Wire', 'Players', 'Den']) {
      const context = vm.createContext({ view, sportLeague: 'NBA', window: { matchMedia: () => ({ matches: mobile }) } });
      context.sportsView = vm.runInContext(declarations.get('sportsView'), context);
      assert.equal(vm.runInContext(declarations.get('warmNBA'), context), !['LiveWire', 'Analyst'].includes(view));
    }
  }
  const snapshotCall = appSource.match(/useOfflineSnapshots\(games, ([^;]+)\);/)[1];
  assert.ok(snapshotCall.startsWith('sportsView &&'), 'Full-week downloads also wait while feeds are being browsed');
});

test('Mobile NFL viewing performs no unrelated NBA roster, box, or nearby-date downloads', async () => {
  for (const warmNBA of [false, true]) {
    const calls = { scoreboard: 0, boxes: 0, rosters: 0, dates: 0 };
    const noop = () => {};
    const context = vm.createContext({
      warmNBA, AbortController, console, selectedNBADate: '2026-10-25',
      nbaDateOverride: true, nbaRetry: 0, nbaWarmKey: '2026-10-25:0',
      nbaWarmReadyKey: warmNBA ? '2026-10-25:0' : '',
      loadedNBASchedule: { current: { date: '2026-10-25', games: [] } },
      document: { visibilityState: 'visible' },
      window: { setInterval: () => 1, clearInterval: noop },
      readRenderSnapshot: () => ({ games: [{ id: 'NBA:1' }] }),
      setNBAGames: noop, setNBAGamesDate: noop, setNBAStatus: noop, setNBAError: noop, setNBAWarmReadyKey: noop,
      fetchNBAScoreboard: async () => { calls.scoreboard++; return [{ id: 'NBA:1' }]; },
      preloadNBABoxes: async () => { calls.boxes++; return []; },
      preloadNBAPregame: async () => { calls.rosters++; return []; },
      preloadNBADates: async () => { calls.dates++; return []; },
    });
    const stopBoard = compile(effects.find((effect) => effect.includes('fetchNBAScoreboard(') && effect.includes('setNBAWarmReadyKey')), context)();
    const stopDates = compile(effects.find((effect) => effect.includes('preloadNBADates(')), context)();
    for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls.scoreboard, 1, 'Lightweight current NBA scores stay available');
    if (!warmNBA) assert.deepEqual(calls, { scoreboard: 1, boxes: 0, rosters: 0, dates: 0 });
    else {
      assert.ok(calls.boxes > 0 && calls.rosters > 0);
      assert.equal(calls.dates, 1, 'Opening NBA retains its instant-open preloads');
    }
    stopBoard(); stopDates?.();
  }
});

test('Full-week offline downloads pause during live mobile games, without disabling desktop or pregame saving', () => {
  const source = readFileSync(new URL('../src/useOfflineSnapshots.ts', import.meta.url), 'utf8');
  const parsed = ts.createSourceFile('useOfflineSnapshots.ts', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hook = parsed.statements.find((node) => ts.isFunctionDeclaration(node));
  const code = ts.transpileModule(hook.getText(parsed).replace('export ', '').replace('import.meta.env.PROD', 'true'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  for (const [mobile, status, expectedTimers] of [[true, 'LIVE', 0], [true, 'UPCOMING', 2], [false, 'LIVE', 2]]) {
    let timers = 0, cleanup;
    const noop = () => {};
    const context = vm.createContext({
      AbortController, nativeApp: false, offlineSnapshotInterval: 300000,
      navigator: { onLine: true }, document: { addEventListener: noop, removeEventListener: noop },
      window: {
        matchMedia: () => ({ matches: mobile }), addEventListener: noop, removeEventListener: noop,
        setTimeout: () => ++timers, setInterval: () => ++timers,
        clearTimeout: noop, clearInterval: noop,
      },
      useRef: (value) => ({ current: value }),
      useEffect: (callback) => { cleanup = callback(); },
    });
    vm.runInContext(code, context);
    context.useOfflineSnapshots([{ league: 'NFL', seasonYear: 2026, eventId: '123', status }], true);
    assert.equal(timers, expectedTimers);
    cleanup?.();
  }
});
