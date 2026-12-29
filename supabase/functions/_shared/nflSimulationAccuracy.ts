import { array, object, text } from './gamewaire.ts';
import { projectedSimulationScore, readNFLGameSimulation, roundedSimulationBox, nflSimulationVersion } from './nflSimulation.ts';
import type { NFLGameSimulation, SimulationBox, SimulationScenario, SimulationStat } from './nflSimulation.ts';
import { adjustedPrediction } from './gamewireLearning.ts';
import type { LearningAdjustment } from './gamewireLearning.ts';

export const simulationAccuracyStats = {
  passingAttempts: 'Passing attempts', completions: 'Completions', passingYards: 'Passing yards',
  passingTouchdowns: 'Passing touchdowns', rushingAttempts: 'Rushing attempts', rushingYards: 'Rushing yards',
  rushingTouchdowns: 'Rushing touchdowns', receptions: 'Receptions', receivingYards: 'Receiving yards',
  receivingTouchdowns: 'Receiving touchdowns',
} satisfies Record<keyof SimulationStat, string>;
export type SimulationAccuracyScope = { eventId: string; kickoff: string; homeTeamId: string; awayTeamId: string };
export type SimulationAccuracyPlayer = {
  playerId: string; name: string; position: string; team: string; stat: keyof SimulationStat;
  projected: number; actual: number; error: number; displayed?: number; estimated?: boolean;
};
export type SavedTopTouchdownLeader =
  | { version: 'top-touchdown-v1'; status: 'locked'; scenarioId: string; playerId: string; name: string;
    position: string; teamId: string; team: string; probability: number; result: 0 | 100;
    scored: boolean; estimated: boolean; lockedAt: string }
  | { version: 'top-touchdown-v1'; status: 'unavailable'; scenarioId: string | null; reason: string; lockedAt: string };
export type TopTouchdownProjection = {
  playerId: string; name: string; position: string; teamId: string; team: string;
  probability: number; estimated: boolean;
};
const validDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
export function topProjectedTouchdownPlayer(scenario: SimulationScenario, correction?: LearningAdjustment): TopTouchdownProjection | undefined {
  if (!scenario.home || !scenario.away) return undefined;
  const candidates = [scenario.away, scenario.home].flatMap(team => (team.players ?? []).flatMap(player => {
    if (player.issue || !player.stats.rushingTouchdowns && !player.stats.receivingTouchdowns) return [];
    const expectedTDs = (player.stats.rushingTouchdowns?.mean ?? 0) + (player.stats.receivingTouchdowns?.mean ?? 0);
    if (!finite(expectedTDs) || expectedTDs <= 0) return [];
    return [{ playerId: player.id, name: player.name, position: player.position, teamId: team.id, team: team.abbr,
      probability: -Math.expm1(-expectedTDs), estimated: player.estimate !== undefined }];
  }));
  const top = candidates.sort((a, b) => b.probability - a.probability || a.name.localeCompare(b.name) || a.playerId.localeCompare(b.playerId))[0];
  if (!top) return undefined;
  return { ...top, probability: correction?.active
    ? adjustedPrediction(top.probability, 'probability', correction.adjustment) : top.probability };
}
function verifiedPlayerParticipation(player: Record<string, unknown>) {
  return ['passingAttempts', 'rushingAttempts', 'receptions', 'passingYards', 'rushingYards', 'receivingYards',
    'passingTouchdowns', 'rushingTouchdowns', 'receivingTouchdowns']
    .some(stat => finite(player[stat]) && player[stat] !== 0);
}
export function settleTopProjectedTouchdown(forecast: NFLGameSimulation, scenarioId: string | undefined,
  teams: unknown[], lockedAt: string): SavedTopTouchdownLeader {
  if (!validDate(lockedAt)) throw new Error('Top touchdown result requires a verified final timestamp.');
  const unavailable = (reason: string): SavedTopTouchdownLeader => ({
    version: 'top-touchdown-v1', status: 'unavailable', scenarioId: scenarioId ?? null, reason, lockedAt,
  });
  if (!scenarioId) return unavailable('The realized quarterback scenario was not verified.');
  const scenario = forecast.scenarios.find(row => row.id === scenarioId && !row.issue && row.home && row.away);
  if (!scenario) return unavailable('No uniquely verified player projection matched the realized game scenario.');
  const leader = topProjectedTouchdownPlayer(scenario, forecast.learning?.touchdownLeaderProbability);
  if (!leader) return unavailable('No supported player touchdown projection was available before kickoff.');
  const actualTeam = teams.map(object).find(team => team.id === leader.teamId);
  const actual = object(object(actualTeam?.players)[leader.playerId]);
  if (!verifiedPlayerParticipation(actual))
    return unavailable(`${leader.name} has no verified offensive participation in the final box score; no zero is assumed.`);
  const touchdowns = (finite(actual.rushingTouchdowns) ? actual.rushingTouchdowns : 0)
    + (finite(actual.receivingTouchdowns) ? actual.receivingTouchdowns : 0);
  const scored = touchdowns > 0;
  return { version: 'top-touchdown-v1', status: 'locked', scenarioId, playerId: leader.playerId,
    name: leader.name, position: leader.position, teamId: leader.teamId, team: leader.team,
    probability: leader.probability, result: scored ? 100 : 0, scored, estimated: leader.estimated, lockedAt };
}
function readSavedTopTouchdown(forecast: NFLGameSimulation, scenario: SimulationScenario,
  actuals: Record<string, unknown>, settledAt: string): SavedTopTouchdownLeader | undefined {
  if (actuals.topTouchdownLeader === undefined) return undefined;
  const saved = object(actuals.topTouchdownLeader);
  if (saved.version !== 'top-touchdown-v1' || !validDate(saved.lockedAt)
    || Date.parse(text(saved.lockedAt)) !== Date.parse(settledAt)) throw new Error('The saved top touchdown result has an invalid final lock.');
  if (saved.status === 'unavailable') {
    if (typeof saved.reason !== 'string' || !saved.reason.trim()
      || saved.scenarioId !== null && typeof saved.scenarioId !== 'string') throw new Error('The saved top touchdown result is malformed.');
    return { version: 'top-touchdown-v1', status: 'unavailable', scenarioId: saved.scenarioId as string | null,
      reason: saved.reason, lockedAt: text(saved.lockedAt) };
  }
  if (saved.status !== 'locked' || saved.scenarioId !== scenario.id || typeof saved.playerId !== 'string'
    || typeof saved.name !== 'string' || typeof saved.position !== 'string' || typeof saved.teamId !== 'string'
    || typeof saved.team !== 'string' || typeof saved.scored !== 'boolean' || typeof saved.estimated !== 'boolean'
    || !finite(saved.probability) || saved.probability < 0 || saved.probability > 1
    || saved.result !== (saved.scored ? 100 : 0)) throw new Error('The saved top touchdown result is malformed.');
  const top = topProjectedTouchdownPlayer(scenario, forecast.learning?.touchdownLeaderProbability);
  const actual = object(object(array(actuals.teams).map(object).find(team => team.id === saved.teamId)?.players)[saved.playerId]);
  if (!top || top.playerId !== saved.playerId || top.name !== saved.name || top.position !== saved.position
    || top.teamId !== saved.teamId || top.team !== saved.team || top.estimated !== saved.estimated
    || Math.abs(top.probability - saved.probability) > 1e-10 || !verifiedPlayerParticipation(actual))
    throw new Error('The saved top touchdown result does not match the archived pregame pick and final box score.');
  const touchdowns = (finite(actual.rushingTouchdowns) ? actual.rushingTouchdowns : 0)
    + (finite(actual.receivingTouchdowns) ? actual.receivingTouchdowns : 0);
  if ((touchdowns > 0) !== saved.scored) throw new Error('The saved top touchdown result does not match verified final stats.');
  return { version: 'top-touchdown-v1', status: 'locked', scenarioId: text(saved.scenarioId), playerId: text(saved.playerId),
    name: text(saved.name), position: text(saved.position), teamId: text(saved.teamId), team: text(saved.team),
    probability: saved.probability, result: saved.scored ? 100 : 0,
    scored: saved.scored, estimated: saved.estimated, lockedAt: text(saved.lockedAt) };
}
export const featuredSimulationMinimums: Partial<Record<keyof SimulationStat, number>> = {
  rushingYards: 30, receivingYards: 30, passingYards: 200, passingTouchdowns: 2,
  receptions: 3, receivingTouchdowns: 1, rushingTouchdowns: 1,
};
export function isFeaturedSimulationPlayer(player: SimulationAccuracyPlayer): boolean {
  if ((player.stat === 'passingYards' || player.stat === 'passingTouchdowns') && player.position !== 'QB') return false;
  const minimum = featuredSimulationMinimums[player.stat];
  return minimum === undefined || player.projected >= minimum && player.actual >= minimum;
}
export type SimulationAccuracyGame = {
  eventId: string; kickoff: string; forecastAt: string; version: string; settledAt: string; scenario: string;
  home: { id: string; name: string; abbr: string; projected: number; actual: number };
  away: { id: string; name: string; abbr: string; projected: number; actual: number };
  touchdownLeader?: SavedTopTouchdownLeader;
  error: number; players: SimulationAccuracyPlayer[]; issues: string[]; overtime?: boolean; regulationOnly?: boolean;
};
export type SimulationAccuracyReport = { games: SimulationAccuracyGame[]; issues: string[]; pending: number };
export const nflFireStats = { receptions: 'Receptions', receivingYards: 'Receiving yards', rushingYards: 'Rushing yards', passingYards: 'Passing yards' } as const;
export type NFLFireStat = keyof typeof nflFireStats;
export type NFLFireRecord = { count: number; games: number };
export type NFLFireHits = Record<string, Partial<Record<NFLFireStat, NFLFireRecord>>>;
export type NFLYardageHistory = Record<string, Partial<Pick<SimulationStat, 'passingYards' | 'rushingYards' | 'receivingYards'>>[]>;

export function nflYardageHistory(boxes: SimulationBox[], before: number): NFLYardageHistory {
  const history: NFLYardageHistory = {};
  const seen = new Set<string>();
  for (const box of [...boxes].sort((left, right) => Date.parse(right.date) - Date.parse(left.date))) {
    if (!(Date.parse(box.date) < before) || seen.has(box.id)) continue;
    seen.add(box.id);
    for (const team of box.teams) for (const [id, stats] of Object.entries(team.players)) {
      const games = history[id] ??= [];
      if (games.length < 10) games.push({ passingYards: stats.passingYards, rushingYards: stats.rushingYards, receivingYards: stats.receivingYards });
    }
  }
  return history;
}

export function currentYardageHits(games: NFLYardageHistory[string], stat: NFLFireStat, target: number): NFLFireRecord | undefined {
  if (stat === 'receptions' || games.length !== 10 || target <= 0 || !games.every(game => Number.isFinite(game[stat]))) return;
  return { count: games.filter(game => game[stat]! >= target).length, games: 10 };
}

export function qualifiesForNFLFire({ count, games }: NFLFireRecord) {
  return Number.isInteger(games) && games >= 5 && games <= 10 && Number.isInteger(count) && count <= games && count * 5 >= games * 4;
}

export function nflFireHits(games: SimulationAccuracyGame[], before: number): NFLFireHits {
  const history = new Map<string, Map<NFLFireStat, Map<string, boolean>>>();
  for (const game of [...games].sort((left, right) => Date.parse(right.kickoff) - Date.parse(left.kickoff))) {
    const kickoff = Date.parse(game.kickoff);
    if (!(Date.parse(game.forecastAt) < kickoff && kickoff <= Date.parse(game.settledAt) && Date.parse(game.settledAt) < before)) continue;
    for (const row of game.players) {
      if (!(row.stat in nflFireStats) || !Number.isFinite(row.actual) || row.displayed === undefined || !Number.isInteger(row.displayed)) continue;
      const stat = row.stat as NFLFireStat;
      const stats = history.get(row.playerId) ?? new Map<NFLFireStat, Map<string, boolean>>();
      const results = stats.get(stat) ?? new Map<string, boolean>();
      if (results.size >= 10 || results.has(game.eventId)) continue;
      results.set(game.eventId, row.actual >= row.displayed);
      stats.set(stat, results);
      history.set(row.playerId, stats);
    }
  }
  const result: NFLFireHits = {};
  for (const [id, stats] of history) {
    for (const [stat, results] of stats) {
      const record = { count: [...results.values()].filter(Boolean).length, games: results.size };
      if (qualifiesForNFLFire(record)) (result[id] ??= {})[stat] = record;
    }
  }
  return result;
}
export function strongSimulationPerformances(report: SimulationAccuracyReport) {
  const categories = [
    { label: 'Receiving', yards: 'receivingYards', touchdowns: 'receivingTouchdowns', minimumYards: 50, minimumTouchdowns: 1 },
    { label: 'Rushing', yards: 'rushingYards', touchdowns: 'rushingTouchdowns', minimumYards: 50, minimumTouchdowns: 1 },
    { label: 'Passing', yards: 'passingYards', touchdowns: 'passingTouchdowns', minimumYards: 200, minimumTouchdowns: 2 },
  ] as const;
  return report.games.flatMap(game => {
    if (game.regulationOnly !== true || !Number.isFinite(Date.parse(game.kickoff))
      || !Number.isFinite(Date.parse(game.forecastAt)) || Date.parse(game.forecastAt) >= Date.parse(game.kickoff)
      || !Number.isFinite(Date.parse(game.settledAt)) || Date.parse(game.settledAt) < Date.parse(game.kickoff)) return [];
    const players = new Map<string, SimulationAccuracyPlayer[]>();
    for (const player of game.players) {
      const key = JSON.stringify([player.playerId, player.team]);
      const rows = players.get(key) ?? [];
      rows.push(player); players.set(key, rows);
    }
    return [...players.values()].flatMap(rows => categories.flatMap(category => {
      const pairs = rows.filter(row => row.stat === category.yards || row.stat === category.touchdowns);
      const yards = pairs.find(row => row.stat === category.yards), touchdowns = pairs.find(row => row.stat === category.touchdowns);
      if (pairs.length !== 2 || !yards || !touchdowns || yards.name !== touchdowns.name || yards.position !== touchdowns.position
        || !['QB', 'RB', 'WR', 'TE'].includes(yards.position) || category.label === 'Passing' && yards.position !== 'QB'
        || pairs.some(row => row.estimated || !Number.isFinite(row.actual))
        || yards.displayed === undefined || touchdowns.displayed === undefined
        || !Number.isInteger(yards.displayed) || !Number.isInteger(touchdowns.displayed)
        || yards.displayed < category.minimumYards || touchdowns.displayed < category.minimumTouchdowns
        || !Number.isInteger(touchdowns.actual) || touchdowns.actual < 0) return [];
      const met = yards.actual >= yards.displayed && touchdowns.actual >= touchdowns.displayed;
      const outcome = !met ? 'missed' : yards.actual > yards.displayed || touchdowns.actual > touchdowns.displayed ? 'exceeded' : 'met';
      return [{ game, playerId: yards.playerId, name: yards.name, team: yards.team, position: yards.position,
        category: category.label, outcome, yards: { ...yards, projected: yards.displayed },
        touchdowns: { ...touchdowns, projected: touchdowns.displayed } }];
    }));
  });
}
export function fullPlayerPerformances(report: SimulationAccuracyReport) {
  return report.games.flatMap(game => {
    const players = new Map<string, SimulationAccuracyPlayer[]>();
    for (const player of game.players) {
      if (!['receivingYards', 'receptions', 'receivingTouchdowns'].includes(player.stat)) continue;
      const key = JSON.stringify([player.playerId, player.team]);
      const rows = players.get(key) ?? [];
      rows.push(player); players.set(key, rows);
    }
    return [...players.values()].flatMap(rows => {
      const yards = rows.find(row => row.stat === 'receivingYards');
      const catches = rows.find(row => row.stat === 'receptions');
      const touchdowns = rows.find(row => row.stat === 'receivingTouchdowns');
      if (rows.length !== 3 || !yards || !catches || !touchdowns
        || !rows.every(row => row.name === yards.name && row.position === yards.position
          && Number.isFinite(row.projected) && Number.isFinite(row.actual))
        || yards.projected < 60 || yards.actual < 60 || catches.projected < 5 || catches.actual < 5
        || touchdowns.projected < .5 || touchdowns.actual < 1) return [];
      return [{ game, playerId: yards.playerId, name: yards.name, position: yards.position, team: yards.team,
        yards, catches, touchdowns }];
    });
  }).sort((a, b) => b.touchdowns.actual - a.touchdowns.actual || b.yards.actual - a.yards.actual
    || b.catches.actual - a.catches.actual || a.game.kickoff.localeCompare(b.game.kickoff)
    || a.name.localeCompare(b.name) || a.playerId.localeCompare(b.playerId));
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function readSimulationAccuracyScope(value: unknown): SimulationAccuracyScope[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32) throw new Error('Choose between one and 32 NFL games for accuracy results.');
  const rows = value.map(raw => {
    const row = object(raw);
    if (![row.eventId, row.homeTeamId, row.awayTeamId].every(id => typeof id === 'string' && /^\d{1,12}$/.test(id))
      || row.homeTeamId === row.awayTeamId || typeof row.kickoff !== 'string' || !Number.isFinite(Date.parse(row.kickoff)))
      throw new Error('Accuracy results require valid NFL events, kickoffs and teams.');
    return { eventId: text(row.eventId), kickoff: text(row.kickoff), homeTeamId: text(row.homeTeamId), awayTeamId: text(row.awayTeamId) };
  });
  if (new Set(rows.map(row => row.eventId)).size !== rows.length) throw new Error('Accuracy requests cannot contain duplicate games.');
  return rows;
}

export function compareSimulationAccuracy(forecast: NFLGameSimulation, actualValue: unknown, settledAt: string): SimulationAccuracyGame | string {
  if (forecast.status !== 'ready' || typeof forecast.forecastAt !== 'string' || !Number.isFinite(Date.parse(forecast.forecastAt)))
    throw new Error('Accuracy comparisons require a saved pregame forecast.');
  const actuals = object(actualValue), teams = array(actuals.teams).map(object);
  const realizedIds = new Set(array(actuals.realized).map(raw => text(object(raw).scenarioId)));
  const realized = forecast.scenarios.filter(scenario => realizedIds.has(scenario.id) && !scenario.issue && scenario.home && scenario.away);
  if (realized.length !== 1) return `${forecast.eventId}: no uniquely verified realized QB scenario; hypothetical scenarios are not ranked.`;
  const scenario = realized[0], home = scenario.home, away = scenario.away;
  if (forecast.qbMatchup && scenario.id !== forecast.qbMatchup.scenarioId)
    return `${forecast.eventId}: the automatically published QB matchup was not realized; unpublished alternatives are not ranked.`;
  if (!home || !away) throw new Error('The realized scenario does not contain both teams.');
  const actualHome = teams.find(side => side.id === home.id), actualAway = teams.find(side => side.id === away.id);
  if (!actualHome || !actualAway || !finite(actualHome.points) || !finite(actualAway.points)) return `${forecast.eventId}: verified final team scores are unavailable.`;
  const touchdownLeader = readSavedTopTouchdown(forecast, scenario, actuals, settledAt);
  const published = scenario.projectedOvertime?.source === 'pregame' ? projectedSimulationScore(scenario) : null;
  const homeScore = published?.home ?? Math.round(home.score.mean), awayScore = published?.away ?? Math.round(away.score.mean);
  const issues: string[] = [], players: SimulationAccuracyPlayer[] = [];
  const comparablePlayers = forecast.version !== nflSimulationVersion || actuals.regulationOnly === true;
  if (!comparablePlayers) issues.push('Player rankings excluded: this regulation-only forecast does not have verified regulation-only actuals (overtime or verification pending).');
  let missing = 0;
  if (comparablePlayers) for (const [team, actualTeam] of [[home, actualHome], [away, actualAway]] as const) {
    const displayed = team.totals ? roundedSimulationBox({ ...team, totals: team.totals }) : null;
    for (const player of team.players) {
      if (player.issue) { missing++; continue; }
      const actualPlayer = object(object(actualTeam.players)[player.id]);
      for (const stat of Object.keys(simulationAccuracyStats) as Array<keyof SimulationStat>) {
        const projected = player.stats[stat]?.mean, actual = actualPlayer[stat];
        if (projected === undefined) continue;
        if (!finite(projected) || !finite(actual)) { missing++; continue; }
        players.push({ playerId: player.id, name: player.name, position: player.position, team: team.abbr,
          stat, projected, actual, error: Math.abs(projected - actual),
          ...(displayed?.players[player.id]?.[stat] !== undefined ? { displayed: displayed.players[player.id][stat] } : {}),
          ...(player.estimate ? { estimated: true } : {}) });
      }
    }
  }
  if (missing) issues.push(`${missing} player/stat comparisons omitted because projections or reported actuals were unavailable; missing stats and DNPs are not treated as zero.`);
  return { eventId: forecast.eventId, kickoff: forecast.kickoff, forecastAt: forecast.forecastAt, version: forecast.version,
    settledAt, scenario: scenario.label,
    home: { id: home.id, name: home.name, abbr: home.abbr, projected: homeScore, actual: actualHome.points },
    away: { id: away.id, name: away.name, abbr: away.abbr, projected: awayScore, actual: actualAway.points },
    ...(published?.overtime ? { overtime: true } : {}),
    error: (Math.abs(homeScore - actualHome.points) + Math.abs(awayScore - actualAway.points)) / 2,
    players, issues, regulationOnly: actuals.regulationOnly === true, ...(touchdownLeader ? { touchdownLeader } : {}) };
}

export function buildSimulationAccuracy(scopes: SimulationAccuracyScope[], values: unknown[], now = Date.now()): SimulationAccuracyReport {
  const report: SimulationAccuracyReport = { games: [], issues: [], pending: 0 };
  for (const scope of scopes) {
    const saved = values.map(object).find(row => row.event_id === scope.eventId);
    if (!saved) {
      if (Date.parse(scope.kickoff) > now) report.pending++;
      else report.issues.push(`${scope.eventId}: no saved pregame forecast is available.`);
      continue;
    }
    if (Date.parse(text(saved.event_start)) !== Date.parse(scope.kickoff)) throw new Error('An accuracy archive does not match the requested kickoff.');
    if (saved.settled_at === null) { report.pending++; continue; }
    const settledAt = text(saved.settled_at);
    if (!Number.isFinite(Date.parse(settledAt)) || Date.parse(settledAt) < Date.parse(scope.kickoff) || Date.parse(settledAt) > now)
      throw new Error('An accuracy archive has an invalid settlement timestamp.');
    const forecast = readNFLGameSimulation(saved.payload, scope.eventId, scope.kickoff, { home: scope.homeTeamId, away: scope.awayTeamId });
    if (forecast.status !== 'ready') throw new Error('An accuracy archive is not a completed pregame forecast.');
    if (forecast.version !== saved.model_version) throw new Error('An accuracy archive has a mismatched model version.');
    const result = compareSimulationAccuracy(forecast, saved.actuals, settledAt);
    if (typeof result === 'string') report.issues.push(result);
    else report.games.push(result);
  }
  report.games.sort((a, b) => a.error - b.error || a.kickoff.localeCompare(b.kickoff) || a.eventId.localeCompare(b.eventId));
  return report;
}

export function readSimulationAccuracyReport(value: unknown, scope: SimulationAccuracyScope[]): SimulationAccuracyReport {
  const report = object(value), games = array(report.games);
  const validStrings = (values: unknown) => Array.isArray(values) && values.every(row => typeof row === 'string');
  const valid = Array.isArray(report.games) && validStrings(report.issues) && Number.isInteger(report.pending)
    && Number(report.pending) >= 0 && games.length + Number(report.pending) <= scope.length
    && new Set(games.map(raw => object(raw).eventId)).size === games.length && games.every(raw => {
      const game = object(raw), target = scope.find(row => row.eventId === game.eventId), home = object(game.home), away = object(game.away);
      return target && Date.parse(text(game.kickoff)) === Date.parse(target.kickoff)
        && home.id === target.homeTeamId && away.id === target.awayTeamId
        && [home, away].every(side => typeof side.name === 'string' && typeof side.abbr === 'string' && finite(side.projected) && finite(side.actual))
        && [game.forecastAt, game.settledAt].every(date => typeof date === 'string' && Number.isFinite(Date.parse(date)))
        && Date.parse(text(game.forecastAt)) < Date.parse(target.kickoff) && Date.parse(text(game.settledAt)) >= Date.parse(target.kickoff)
        && (game.touchdownLeader === undefined || (() => {
          const leader = object(game.touchdownLeader);
          return leader.version === 'top-touchdown-v1' && validDate(leader.lockedAt)
            && Date.parse(text(leader.lockedAt)) >= Date.parse(target.kickoff)
            && Date.parse(text(leader.lockedAt)) === Date.parse(text(game.settledAt))
            && (leader.status === 'unavailable'
              ? typeof leader.reason === 'string' && !!leader.reason.trim()
                && (leader.scenarioId === null || typeof leader.scenarioId === 'string')
              : leader.status === 'locked' && typeof leader.scenarioId === 'string'
                && ['playerId', 'name', 'position', 'teamId', 'team'].every(key => typeof leader[key] === 'string')
                && typeof leader.scored === 'boolean' && typeof leader.estimated === 'boolean'
                && finite(leader.probability) && leader.probability >= 0 && leader.probability <= 1
                && leader.result === (leader.scored ? 100 : 0));
        })())
        && finite(game.error) && game.error >= 0 && typeof game.version === 'string' && typeof game.scenario === 'string'
        && (game.overtime === undefined || typeof game.overtime === 'boolean')
        && (game.regulationOnly === undefined || typeof game.regulationOnly === 'boolean')
        && validStrings(game.issues) && Array.isArray(game.players) && game.players.every(rawPlayer => {
          const player = object(rawPlayer);
          return ['playerId', 'name', 'position', 'team'].every(key => typeof player[key] === 'string')
            && typeof player.stat === 'string' && Object.prototype.hasOwnProperty.call(simulationAccuracyStats, player.stat)
            && finite(player.projected) && finite(player.actual) && finite(player.error) && player.error >= 0
            && (player.displayed === undefined || finite(player.displayed) && Number.isInteger(player.displayed) && player.displayed >= 0)
            && (player.estimated === undefined || typeof player.estimated === 'boolean');
        });
    });
  if (!valid) throw new Error('The simulation accuracy results were invalid or mismatched. Retry; no substitute results are shown.');
  return value as SimulationAccuracyReport;
}
