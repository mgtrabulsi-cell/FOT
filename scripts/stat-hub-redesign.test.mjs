import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/StatHubLibrary.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function libraryFixture(refreshFailures = []) {
  let cursor = 0;
  const slots = [], effects = [];
  const teamA = { id: 'team-a', name: 'Team A', abbr: 'TMA', color: '#123456' };
  const teamB = { id: 'team-b', name: 'Team B', abbr: 'TMB', color: '#654321' };
  const teamHoops = { id: teamA.id, name: 'Team Hoops', abbr: 'TMH', color: '#112233' };
  const player = (id, name, position) => ({ id, name, position, jersey: '', recentGames: [] });
  const groups = [
    { league: 'NFL', season: 2026, team: teamA, players: [player('a', 'Player Alpha', 'WR'), player('z', 'Player Zulu', 'QB')] },
    { league: 'NFL', season: 2026, team: teamB, players: [player('b', 'Player Beta', 'QB')] },
    { league: 'NBA', season: 2027, team: teamHoops, players: [
      { id: 'a', name: 'Player Alpha NBA', position: 'G', jersey: '', teamId: teamHoops.id },
      { id: 'c', name: 'Player Gamma', position: 'F', jersey: '', teamId: teamHoops.id },
    ] },
  ];
  const jsx = (type, props) => ({ type, props });
  const context = vm.createContext({
    exports: {},
    AbortController,
    navigator: { onLine: true },
    window: { setInterval() {}, clearInterval() {} },
    console,
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    useRef(current) { return { current }; },
    useEffect(effect) { effects.push(effect); },
    require(name) {
      if (name === 'react') return { useEffect: context.useEffect, useState: context.useState, useRef: context.useRef };
      if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx };
      if (name === 'lucide-react') return {
        ArrowRight: 'ArrowRight', BarChart3: 'BarChart3', ChevronRight: 'ChevronRight',
        Search: 'Search', Star: 'Star', Trophy: 'Trophy', Zap: 'Zap',
      };
      if (name.endsWith('NBAExperience')) return { PlayerProfile: 'PlayerProfile' };
      if (name.endsWith('StatHubHeader')) return 'StatHubHeader';
      if (name.endsWith('TeamAbbrMark')) return 'TeamAbbrMark';
      if (name.endsWith('statHubLibrary')) return {
        readStatHubGroups: () => groups,
        statHubLeagues: ['NFL', 'NBA'],
        statHubWeek: 1,
        warmStatHubLibrary: async (_signal, progress) => progress('NBA player game logs', refreshFailures),
      };
      if (name.endsWith('renderSnapshots')) return {
        restoreStatSnapshots: async () => {},
        subscribeRenderSnapshots: () => () => {},
      };
      if (name.endsWith('foregroundRefresh')) return { subscribeForegroundRefresh: () => () => {} };
      throw new Error(`Unexpected dependency: ${name}`);
    },
  });
  vm.runInContext(code, context);
  let openedTeam, openedNFL;
  const nbaMatchup = { status: 'UPCOMING', date: '2026-12-30T00:00:00Z', home: teamHoops, away: { id: 'other' } };
  const props = {
    query: '', onQueryChange() {}, favorites: [{ key: 'player:football/nfl:a' }, { key: 'player:basketball/nba:c' }],
    toggle() {}, openNFL(player, team) { openedNFL = { player, team }; }, nbaGames: [nbaMatchup],
    onOpenTeam(league, team, season) { openedTeam = { league, team, season }; },
    onOpenTeamLogs() {}, onOpenMatchups() {}, searchInput: { current: null },
  };
  let tree;
  const nodes = () => {
    const result = [];
    const visit = value => {
      if (Array.isArray(value)) value.forEach(visit);
      else if (value && typeof value === 'object') {
        result.push(value);
        visit(value.props?.children);
      }
    };
    visit(tree);
    return result;
  };
  const render = () => { cursor = 0; effects.length = 0; tree = context.exports.default(props); };
  const runEffects = async () => {
    const cleanup = effects.map(effect => effect());
    await new Promise(resolve => setImmediate(resolve));
    cleanup.forEach(stop => stop?.());
  };
  const playerButtons = () => nodes().filter(node => node.props?.className === 'nfl-directory-player-main');
  return { props, groups, nodes, render, runEffects, playerButtons, get openedTeam() { return openedTeam; }, get openedNFL() { return openedNFL; } };
}

test('Stat Hub finds players from both leagues together without sport buttons', () => {
  const fixture = libraryFixture();
  fixture.render();
  assert.equal(fixture.playerButtons().length, 0, 'the landing view does not render the full player directory');
  assert.ok(fixture.nodes().some(node => node.props?.className === 'stat-hub-welcome-cards'));
  assert.ok(!fixture.nodes().some(node => node.type === 'button' && ['NBA', 'NFL'].includes(node.props.children)));

  fixture.props.query = 'player';
  fixture.render();
  assert.deepEqual(fixture.playerButtons().map(node => node.props['aria-label']), [
    'View Player Alpha stats', 'View Player Zulu stats', 'View Player Beta stats',
    'View Player Alpha NBA stats', 'View Player Gamma stats',
  ]);
});

test('A background game-log failure leaves search usable and shows a quiet status instead of the provider error', async () => {
  const fixture = libraryFixture(['NBA 108/529 player game logs: Public refresh returned HTTP 503']);
  fixture.props.query = 'player';
  fixture.render();
  await fixture.runEffects();
  fixture.render();
  const nodes = fixture.nodes();
  const notice = nodes.find(node => node.props?.className === 'stat-hub-refresh-note');
  assert.ok(notice);
  assert.equal(notice.props.role, 'status');
  assert.match(notice.props.children, /Previously saved stats remain available/);
  assert.doesNotMatch(JSON.stringify(nodes), /HTTP 503|feed-warning|role":"alert/);
  assert.equal(nodes.find(node => node.props?.children === 'Refresh saved stats').props.disabled, false);
  assert.ok(fixture.playerButtons().length > 0);
});

test('Stat Hub team and favorite filters stay league-scoped despite overlapping IDs', () => {
  const fixture = libraryFixture();
  fixture.props.query = 'player';
  fixture.render();
  const selects = fixture.nodes().filter(node => node.type === 'select');
  selects[1].props.onChange({ target: { value: 'QB' } });
  fixture.render();
  assert.deepEqual(fixture.playerButtons().map(node => node.props['aria-label']), [
    'View Player Zulu stats', 'View Player Beta stats',
  ]);

  selects[1].props.onChange({ target: { value: 'All' } });
  const favorites = fixture.nodes().find(node => node.props?.className?.includes('stat-hub-favorites-filter'));
  favorites.props.onClick();
  fixture.render();
  assert.deepEqual(fixture.playerButtons().map(node => node.props['aria-label']), ['View Player Alpha stats', 'View Player Gamma stats']);

  const teamSelect = fixture.nodes().filter(node => node.type === 'select')[0];
  const nbaTeamOption = fixture.nodes().find(node => node.type === 'option' && node.props.children === 'Team Hoops');
  teamSelect.props.onChange({ target: { value: nbaTeamOption.props.value } });
  fixture.render();
  assert.deepEqual(fixture.playerButtons().map(node => node.props['aria-label']), ['View Player Gamma stats']);
});

test('Stat Hub team search opens a team profile for the matching league and season', () => {
  const fixture = libraryFixture();
  for (const [query, index] of [['team b', 1], ['team hoops', 2]]) {
    const { league, team, season } = fixture.groups[index];
    fixture.props.query = query;
    fixture.render();
    const teamResult = fixture.nodes().find(node => node.props?.className === 'stat-hub-team-open');
    assert.ok(teamResult, 'a matching team can be opened directly from search');
    assert.equal(teamResult.props['aria-label'], `View ${team.name} ${league} team profile`);
    assert.equal(fixture.playerButtons().length, 0, 'team search does not expand into a full roster');
    teamResult.props.onClick();
    assert.deepEqual(fixture.openedTeam, { league, team, season });
  }
});

test('One query opens the right NFL or NBA profile even when the players share an ID', () => {
  const fixture = libraryFixture();
  fixture.props.query = 'player alpha';
  fixture.render();
  fixture.playerButtons().find(node => node.props['aria-label'] === 'View Player Alpha stats').props.onClick();
  assert.deepEqual(fixture.openedNFL, { player: fixture.groups[0].players[0], team: fixture.groups[0].team });
  fixture.playerButtons().find(node => node.props['aria-label'] === 'View Player Alpha NBA stats').props.onClick();
  fixture.render();
  const profile = fixture.nodes().find(node => node.type === 'PlayerProfile');
  assert.equal(profile.props.player, fixture.groups[2].players[0]);
  assert.equal(profile.props.season, 2027);
  assert.equal(profile.props.upcoming, fixture.props.nbaGames[0]);
});

test('NFL and NBA profile source provides four accessible tabs and requested game windows', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const nba = readFileSync(new URL('../src/NBAExperience.tsx', import.meta.url), 'utf8');
  for (const profile of [app, nba]) {
    assert.match(profile, /role="tablist"/);
    for (const tab of ['Game Logs', 'Stat Splits', 'Trends', 'Projections']) assert.ok(profile.includes(`'${tab}'`));
    assert.ok(profile.includes('[5, 10, 15, 20]'));
    assert.ok(profile.includes('stat-hub-profile-page'));
  }
});
