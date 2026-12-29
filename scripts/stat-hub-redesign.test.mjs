import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/StatHubLibrary.tsx', import.meta.url), 'utf8');
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

function libraryFixture() {
  let cursor = 0;
  const slots = [];
  const teamA = { id: 'team-a', name: 'Team A', abbr: 'TMA', color: '#123456' };
  const teamB = { id: 'team-b', name: 'Team B', abbr: 'TMB', color: '#654321' };
  const player = (id, name, position) => ({ id, name, position, jersey: '', recentGames: [] });
  const groups = [
    { team: teamA, players: [player('a', 'Player Alpha', 'WR'), player('z', 'Player Zulu', 'QB')] },
    { team: teamB, players: [player('b', 'Player Beta', 'QB')] },
  ];
  const jsx = (type, props) => ({ type, props });
  const context = vm.createContext({
    exports: {},
    navigator: { onLine: true },
    console,
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], next => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    useRef(current) { return { current }; },
    useEffect() {},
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
        readStatHubDirectory: () => ({ season: 2026 }),
        readStatHubGroups: () => groups,
        statHubWeek: 1,
        warmStatHubLibrary: async () => {},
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
  let openedTeam;
  const props = {
    league: 'NFL', query: '', onQueryChange() {}, favorites: [{ key: 'player:football/nfl:a' }],
    toggle() {}, openNFL() {}, games: [], onLeagueChange() {},
    onOpenTeam(team, season) { openedTeam = { team, season }; },
    onOpenTeamLogs() {}, onOpenMatchups() {},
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
  const render = () => { cursor = 0; tree = context.exports.default(props); };
  const playerButtons = () => nodes().filter(node => node.props?.className === 'nfl-directory-player-main');
  return { props, groups, nodes, render, playerButtons, get openedTeam() { return openedTeam; } };
}

test('Stat Hub starts with search-first guidance and search reveals league-wide matches', () => {
  const fixture = libraryFixture();
  fixture.render();
  assert.equal(fixture.playerButtons().length, 0, 'the landing view does not render the full player directory');
  assert.ok(fixture.nodes().some(node => node.props?.className === 'stat-hub-welcome-cards'));

  fixture.props.query = 'player';
  fixture.render();
  assert.deepEqual(fixture.playerButtons().map(node => node.props['aria-label']), [
    'View Player Alpha stats', 'View Player Zulu stats', 'View Player Beta stats',
  ]);
});

test('Stat Hub team, position, and favorites filters combine without losing saved favorites', () => {
  const fixture = libraryFixture();
  fixture.props.query = 'player';
  fixture.render();
  const selects = fixture.nodes().filter(node => node.type === 'select');
  selects[1].props.onChange({ target: { value: 'QB' } });
  fixture.render();
  assert.deepEqual(fixture.playerButtons().map(node => node.props['aria-label']), [
    'View Player Zulu stats', 'View Player Beta stats',
  ]);

  const teamSelect = fixture.nodes().filter(node => node.type === 'select')[0];
  teamSelect.props.onChange({ target: { value: fixture.groups[0].team.id } });
  fixture.render();
  assert.deepEqual(fixture.playerButtons().map(node => node.props['aria-label']), ['View Player Zulu stats']);

  const favorites = fixture.nodes().find(node => node.props?.className?.includes('stat-hub-favorites-filter'));
  favorites.props.onClick();
  fixture.render();
  assert.equal(fixture.playerButtons().length, 0, 'The favorite outside the selected team/position is not shown');
});

test('Stat Hub team search offers the saved team game-log workflow', () => {
  const fixture = libraryFixture();
  fixture.props.query = 'team b';
  fixture.render();
  const teamResult = fixture.nodes().find(node => node.props?.className === 'stat-hub-team-open');
  assert.ok(teamResult, 'a matching team can be opened directly from search');
  assert.equal(fixture.playerButtons().length, 0, 'team search does not expand into a full roster');
  teamResult.props.onClick();
  assert.deepEqual(fixture.openedTeam, { team: fixture.groups[1].team, season: 2026 });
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
