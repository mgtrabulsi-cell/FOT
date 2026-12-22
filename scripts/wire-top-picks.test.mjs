import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { bestBetLabels, orderedTopPicks, publishedSelections, wirePickLimit } from '../src/services/gamewaireOrder.ts';

const source = readFileSync(new URL('../src/WireTopPicks.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
function render(reports, props, orders = [], leans = []) {
  let slot = 0;
  const states = [reports, true, '', 0, orders, leans], jsx = (type, props) => ({ type, props });
  const context = vm.createContext({ exports: {}, console, Set, require(name) {
    if (name === 'react') return { useEffect() {}, useState: () => [states[slot++], () => {}] };
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (name === './Gamewaire') return { PickCard: 'PickCard' };
    if (name === './GamewaireBreakdown') {
      const component = vm.createContext({ exports: {}, require: () => ({ jsx, jsxs: jsx }) });
      vm.runInContext(ts.transpileModule(readFileSync(new URL('../src/GamewaireBreakdown.tsx', import.meta.url), 'utf8'),
        { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText, component);
      return component.exports;
    }
    if (name === './ActiveAngleBets') return { default: 'ActiveAngleBets' };
    if (name === './services/gamewaireOrder') return { bestBetLabels, orderedTopPicks, publishedSelections, wirePickLimit };
    return {};
  } });
  vm.runInContext(code, context);
  const tree = context.exports.default(props);
  const nodes = (node) => !node || typeof node !== 'object' ? [] : Array.isArray(node)
    ? node.flatMap(nodes) : typeof node.type === 'function' ? nodes(node.type(node.props)) : [node, ...nodes(node.props?.children)];
  return nodes(tree);
}
test('Wire sidebar lists the automatic scoreboard picks by rank with their full breakdowns, separately from published picks', () => {
  const games = [{ eventId: 'live', status: 'LIVE', date: '2026-11-04T23:00:00Z', away: { abbr: 'ATL' }, home: { abbr: 'BOS' } },
    { eventId: 'final', status: 'FINAL', date: '2026-11-04T22:00:00Z', away: { abbr: 'NY' }, home: { abbr: 'DET' } }];
  const first = { eventId: 'live', team: 'Boston Celtics', rank: 1, reason: 'Scoring comparison.\n\nRecent form.' };
  const second = { eventId: 'final', team: 'New York Knicks', rank: 2, reason: 'Defensive comparison.' };
  const teamPicks = { a: second, b: first, duplicate: first, other: { ...first, eventId: 'other' } };
  const nodes = render([], { games, sport: 'NBA', userId: 'member', desktop: true, teamPicks });
  const cards = nodes.filter(node => node.props?.className === 'wire-game-pick wire-auto-pick');
  assert.equal(cards.length, 2, 'Includes saved picks for live and final games without duplicates or unrelated games');
  const names = cards.map(card => card.props.children[0].props.children[1].props.children);
  assert.deepEqual(names, ['Boston Celtics', 'New York Knicks']);
  assert.equal(nodes.filter(node => node.props?.className === 'wire-breakdown-closed').length, 2);
  assert.equal(nodes.filter(node => node.props?.className === 'wire-breakdown-open').length, 2);
  const paragraphs = nodes.filter(node => node.type === 'p').map(node => node.props.children);
  assert.ok(paragraphs.includes('Scoring comparison.'));
  assert.ok(paragraphs.includes('Recent form.'));
  assert.equal(render([], { games, sport: 'NBA', desktop: true, teamPicks }).filter(node => node.props?.className === 'wire-game-pick wire-auto-pick').length, 0);
});
test('Wire shows exactly three mobile / five desktop picks, matching only unfinished games and saved order', () => {
  const picks = Array.from({ length: 6 }, (_, index) => ({
    key: String(index), start: '2026-10-27T23:00:00Z', sport: 'NBA', market: 'h2h', probability: 0.6 + index / 100, ev: 0.1,
    identifiers: { espnEventId: 'live' },
  }));
  const reports = [{ picks: [...picks, { ...picks[0], key: 'finished', identifiers: { espnEventId: 'final' } },
    { ...picks[0], key: 'other', identifiers: { espnEventId: 'other' } }] }];
  const props = { sport: 'NBA', userId: 'member', desktop: true, games: [{ eventId: 'live', status: 'LIVE' }, { eventId: 'final', status: 'FINAL' }] };
  const nodes = render(reports, props);
  const cards = nodes.filter((node) => node.type === 'PickCard');
  assert.equal(cards.length, 5);
  assert.deepEqual(cards.map((card) => card.props.pick.key), ['5', '4', '3', '2', '1']);
  const orders = [{ game_date: '2026-10-27', pick_keys: ['0', '2', '1', '3', '4', '5'], revision: 1 }];
  for (const desktop of [false, true]) {
    const displayed = render(reports, { ...props, desktop }, orders).filter((node) => node.type === 'PickCard');
    assert.deepEqual(displayed.map((card) => card.props.pick.key), ['0', '2', '1', '3', '4'].slice(0, desktop ? 5 : 3));
  }
  assert.ok(nodes.some((node) => node.type === 'a' && node.props.href === '#gamewaire'));
  assert.equal(nodes.filter((node) => node.type === 'ActiveAngleBets').length, 0);
  assert.equal(render([], { sport: 'NBA', games: [] }).filter((node) => node.type === 'PickCard').length, 0);
  assert.equal(render([], { sport: 'NBA', userId: 'member', desktop: true, games: [] }).filter((node) => node.type === 'ActiveAngleBets').length, 1);
  assert.doesNotMatch(source, /engineRequest|loadEngineHistory|gamewaire_runs/);
  assert.match(source, /gamewaire_team_leans/);
});
test('Wire includes published leans in the shared order and limit, deduplicates Top Pick keys and excludes finished games', () => {
  const pick = { key: 'top', start: '2026-10-28T23:00:00Z', sport: 'NBA', market: 'player_points', probability: 0.6,
    identifiers: { espnEventId: 'live' } };
  const lean = { ...pick, key: 'lean' };
  const leans = [lean, pick, { ...lean, key: 'final', identifiers: { espnEventId: 'final' } }].map((pick) => ({ team_lean: { pick } }));
  const props = { sport: 'NBA', userId: 'member', desktop: false, games: [{ eventId: 'live', status: 'LIVE' }, { eventId: 'final', status: 'FINAL' }] };
  const cards = render([{ picks: [pick] }], props, [{ game_date: '2026-10-28', pick_keys: ['lean', 'top'] }], leans)
    .filter((node) => node.type === 'PickCard');
  assert.deepEqual(cards.map((card) => card.props.pick.key), ['lean', 'top']);
  assert.deepEqual(cards.map((card) => card.props.lean), [true, false]);
  assert.deepEqual(cards.map((card) => card.props.bestBet), ['Game Lean', 'Top Pick']);
});
test('NFL, NBA and NHL use the same expandable Wire picks banner', () => {
  const wrapper = readFileSync(new URL('../src/WireWithPicks.tsx', import.meta.url), 'utf8');
  assert.match(wrapper, /matchMedia\('\(min-width: 1100px\)'\)/);
  assert.match(wrapper, /<WirePicksDropdown sport=\{sport\}>\{panel\}<\/WirePicksDropdown>/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /<WireWithPicks games=\{nbaGames\} sport="NBA"/);
  assert.match(app, /<WireWithPicks games=\{games\} sport="NFL"/);
  const hockey = readFileSync(new URL('../src/NHLExperience.tsx', import.meta.url), 'utf8');
  assert.match(hockey, /<WirePicksDropdown>/);
});

test('Top Picks start collapsed, mount only on expansion and unmount on collapse at both screen sizes', () => {
  const wrapper = readFileSync(new URL('../src/WireWithPicks.tsx', import.meta.url), 'utf8');
  const compiled = ts.transpileModule(wrapper, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  for (const desktop of [false, true]) {
    const teamPicks = { 'live:1': { eventId: 'live', team: 'Boston Celtics', rank: 1, reason: 'Saved matchup explanation.' } };
    const state = [desktop, null, undefined];
    let slot = 0;
    const jsx = (type, props) => ({ type, props });
    const context = vm.createContext({ exports: {}, require(name) {
      if (name === 'react') return { lazy: () => 'WireTopPicks', Suspense: 'Suspense', useEffect() {}, useId: () => 'wire-picks-panel-test',
        useState: () => { const index = slot++; return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }]; } };
      if (name === './services/supabaseClient') return { supabase: null };
      if (name === './useGamewairePickPerformance') return { default: () => ({ record: { wins: 8, losses: 5, pushes: 2, voids: 1, winRate: .615 }, loading: false, error: false }) };
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      return {};
    } });
    vm.runInContext(compiled, context);
    const render = (gameOpen = false, userId = 'owner') => { slot = 0; return context.exports.default({ children: 'Scores', games: [], sport: 'NBA', userId, teamPicks, gameOpen }); };
    const nodes = (node) => !node || typeof node !== 'object' ? [] : Array.isArray(node)
      ? node.flatMap(nodes) : typeof node.type === 'function' ? nodes(node.type(node.props)) : [node, ...nodes(node.props?.children)];
    let tree = nodes(render());
    assert.equal(tree.filter((node) => node.type === 'WireTopPicks').length, 0);
    assert.equal(tree.find((node) => node.props?.className === 'wire-picks-feature-panel')?.props.hidden, true);
    const opened = nodes(render(true));
    assert.equal(opened.filter(node => node.type === 'WireTopPicks' || node.props?.className === 'wire-picks-feature-rate').length, 0, 'Opened games unmount the picks banner on mobile and desktop');
    assert.ok(opened.some(node => node.props?.className === 'wire-score-content'));
    assert.ok(opened.some(node => node.props?.className?.split(' ').includes('is-game-open')));
    const header = tree.find((node) => node.props?.className === 'wire-picks-feature-header');
    assert.ok(nodes(header).some(node => node.type === 'strong' && node.props.children === 'Gamewire Picks'));
    const rateButton = tree.find((node) => node.type === 'button' && node.props?.className?.startsWith('wire-picks-feature-rate'));
    rateButton.props.onClick();
    tree = nodes(render());
    assert.equal(tree.filter((node) => node.type === 'WireTopPicks').length, 0);
    assert.equal(rateButton.props['aria-label'], 'Simulation Record');
    assert.ok(!tree.some(node => node.type === 'dl' || node.props?.children === 'GamewAIre Pick Record'));
    assert.ok(tree.some(node => node.props?.children === 'Simulation Record'));
    const viewPicksButton = tree.find((node) => node.type === 'button' && node.props?.className === 'wire-picks-feature-action');
    viewPicksButton.props.onClick();
    tree = nodes(render());
    assert.equal(tree.filter((node) => node.type === 'WireTopPicks').length, 1);
    assert.equal(tree.find((node) => node.type === 'WireTopPicks').props.desktop, desktop);
    assert.equal(tree.find((node) => node.type === 'WireTopPicks').props.teamPicks, teamPicks);
    assert.ok(tree.findIndex((node) => node.props?.className === 'wire-picks-feature-action') < tree.findIndex((node) => node.props?.className === 'wire-score-content'));
    const closePicksButton = tree.find((node) => node.type === 'button' && node.props?.className === 'wire-picks-feature-action');
    closePicksButton.props.onClick();
    assert.equal(nodes(render()).filter((node) => node.type === 'WireTopPicks').length, 0);

    state[1] = null;
    state[2] = [{ sport: 'NBA', wins: 6, losses: 3, ties: 1 }, { sport: 'NFL', wins: 5, losses: 5, ties: 0 }];
    tree = nodes(render());
    const recordButton = tree.find(node => node.type === 'button' && node.props?.className?.startsWith('wire-picks-feature-rate'));
    assert.equal(recordButton.props['aria-expanded'], false);
    assert.match(recordButton.props.className, /is-positive/);
    assert.ok(nodes(recordButton).some(node => node.type === 'strong' && node.props.children === '66.7%'));
    recordButton.props.onClick();
    tree = nodes(render());
    assert.ok(tree.some((node) => node.type === 'table' && node.props['aria-label'] === 'Simulation results by sport'));
    assert.ok(tree.some((node) => node.type === 'th' && node.props.children === 'NBA'));
    assert.ok(tree.some((node) => node.type === 'th' && node.props.children === 'NFL'));
    assert.ok(tree.some((node) => node.type === 'td' && node.props.children === '66.7%'));
    const nonOwnerTree = nodes(render(false, 'member'));
    assert.ok(nonOwnerTree.some((node) => node.props?.className === 'wire-simulation-record'));
    assert.ok(!nonOwnerTree.some(node => node.props?.children === 'Ungraded'));
    assert.equal(nonOwnerTree.find(node => node.type === 'td' && node.props.children === '66.7%').props.className, 'results-record-wins');
    assert.equal(nonOwnerTree.find(node => node.props?.children === '50.0%').props.className, undefined);
    assert.doesNotMatch(wrapper, /activePanel !== 'record'/);
  }
});
