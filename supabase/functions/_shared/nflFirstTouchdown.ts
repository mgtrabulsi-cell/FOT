export const firstTDVersion = 'nfl-first-td-v1';
export const firstTDPositions = ['QB', 'RB', 'WR', 'TE'] as const;
export type FirstTDPosition = typeof firstTDPositions[number];
export const teamFeatureNames = ['epa15', 'firstDriveTD', 'quarterPoints', 'halfEPA', 'halfRedTD', 'redTD', 'rushTD', 'goalLineTD', 'QB', 'RB', 'WR', 'TE'] as const;
export const playerFeatureNames = ['inside5', 'inside10', 'inside20', 'redTargets', 'targets10', 'endZoneTargets',
  'explosive', 'earlyTouches', 'earlyTargets', 'driveTouches', 'driveTargets', 'halfRed', 'designedRuns',
  'rushTDShare', 'recTDShare', 'usage5', 'usage10'] as const;
type TeamFeatures = Record<typeof teamFeatureNames[number], number | null>;
type PlayerFeatures = Record<typeof playerFeatureNames[number], number>;
type Side = 'home' | 'away';
export type FirstTDScope = { eventId: string; kickoff: string; home: string; away: string };
export type FirstTDPlayerInput = {
  id: string; name: string; position: FirstTDPosition; depth: number | null; games: number; sameTeam: boolean;
  goalShare: number | null; redShare: number | null; halfSnapShare: number | null; features: PlayerFeatures;
};
export type FirstTDTeamInput = { games: number; offense: TeamFeatures; defense: TeamFeatures; players: FirstTDPlayerInput[] };
export type FirstTDCalibration = {
  priors: [number, number, number, number]; teamTemperature: number; playerTemperature: number; other: number;
};
export type FirstTDInput = FirstTDScope & {
  forecastAt: string; historyThrough: string; neutral: boolean; openingReceiver: Side | null;
  market: { spread: number; total: number } | null; teams: Record<Side, FirstTDTeamInput>; calibration: FirstTDCalibration;
};
export type FirstTDPlayer = {
  id: string; name: string; team: string; position: FirstTDPosition; probability: number; teamProbability: number;
  earlyTouches: number; earlyTargets: number; goalShare: number | null; redShare: number | null;
  confidence: 'High' | 'Moderate' | 'Limited';
};
export type FirstTDReport = FirstTDScope & {
  forecastAt: string; historyThrough: string; players: FirstTDPlayer[];
  homeProbability: number; awayProbability: number; defensive: number; specialTeams: number; noTD: number; otherOffense: number;
  marketIncluded: boolean; openingReceiverKnown: boolean;
};
const teams = new Set('ARI ATL BAL BUF CAR CHI CIN CLE DAL DEN DET GB HOU IND JAX KC LA LAC LV MIA MIN NE NO NYG NYJ PHI PIT SEA SF TB TEN WAS'.split(' '));
const aliases: Record<string, string> = { LAR: 'LA', JAC: 'JAX', WSH: 'WAS', WFT: 'WAS', OAK: 'LV', SD: 'LAC', STL: 'LA' };
export const firstTDTeam = (abbr: string) => aliases[abbr.trim().toUpperCase()] ?? abbr.trim().toUpperCase();
const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
const probability = (n: unknown): n is number => finite(n) && n >= 0 && n <= 1;
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : {};
const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const bounded = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const dates = (a: string, b: string) => Date.parse(a) === Date.parse(b);

function scopeFrom(value: unknown): FirstTDScope {
  const { eventId, kickoff, home, away } = record(value);
  if (typeof eventId !== 'string' || !/^\d{1,12}$/.test(eventId) || !timestamp(kickoff)
    || typeof home !== 'string' || typeof away !== 'string' || !teams.has(firstTDTeam(home)) || !teams.has(firstTDTeam(away))
    || firstTDTeam(home) === firstTDTeam(away)) throw new Error('Choose a valid NFL matchup for first touchdown projections.');
  return { eventId, kickoff, home: firstTDTeam(home), away: firstTDTeam(away) };
}
export function readFirstTDScopes(value: unknown): FirstTDScope[] {
  if (!Array.isArray(value) || !value.length || value.length > 32) throw new Error('Choose one NFL slate or matchup.');
  const scopes = value.map(scopeFrom);
  if (new Set(scopes.map(scope => scope.eventId)).size !== scopes.length) throw new Error('NFL slate contains duplicate games.');
  return scopes;
}
const matchesScope = (left: FirstTDScope, right: FirstTDScope) => left.eventId === right.eventId && dates(left.kickoff, right.kickoff)
  && firstTDTeam(left.home) === firstTDTeam(right.home) && firstTDTeam(left.away) === firstTDTeam(right.away);
const optionalShare = (value: unknown) => value === null || probability(value);
const count = (value: unknown): value is number => finite(value) && Number.isInteger(value) && value >= 1 && value <= 10;

function validTeam(value: unknown): value is FirstTDTeamInput {
  const row = record(value);
  if (!count(row.games) || row.games < 4 || !Array.isArray(row.players) || row.players.length > 40) return false;
  for (const features of [record(row.offense), record(row.defense)]) {
    if (!teamFeatureNames.every(key => features[key] === null || finite(features[key]))) return false;
  }
  const ids = new Set<string>();
  return row.players.every(value => {
    const player = record(value), features = record(player.features);
    if (typeof player.id !== 'string' || !/^(?:\d{2}-\d{7}|\d{1,12})$/.test(player.id) || ids.has(player.id)
      || typeof player.name !== 'string' || !player.name.trim() || player.name.length > 120 || !firstTDPositions.some(pos => pos === player.position)
      || !count(player.games) || typeof player.sameTeam !== 'boolean'
      || ![player.goalShare, player.redShare, player.halfSnapShare].every(optionalShare)
      || !(player.depth === null || count(player.depth))
      || !probability(features.rushTDShare) || !probability(features.recTDShare)
      || !playerFeatureNames.every(key => {
        const feature = features[key];
        return finite(feature) && feature >= 0 && feature <= 150;
      })) return false;
    ids.add(player.id);
    return true;
  });
}
function validCalibration(value: unknown): value is FirstTDCalibration {
  const { priors, teamTemperature, playerTemperature, other } = record(value);
  return Array.isArray(priors) && priors.length === 4 && priors.every(p => probability(p) && p > 0)
    && Math.abs(priors.reduce((sum, p) => sum + p, 0) - 1) < 1e-8
    && [teamTemperature, playerTemperature].every(t => finite(t) && t >= 0.4 && t <= 3)
    && finite(other) && other > 0 && other < 1;
}
export function readFirstTDInputs(value: unknown): FirstTDInput[] {
  const { version, games } = record(value);
  if (version !== firstTDVersion || !Array.isArray(games) || games.length > 256)
    throw new Error('The first-touchdown evidence feed is unavailable or malformed.');
  const ids = new Set<string>();
  return games.map(value => {
    const scope = scopeFrom(value), row = record(value), teams = record(row.teams), market = record(row.market);
    const home = teams.home, away = teams.away, openingReceiver = row.openingReceiver;
    if (ids.has(scope.eventId) || !timestamp(row.forecastAt) || Date.parse(row.forecastAt) >= Date.parse(scope.kickoff)
      || typeof row.historyThrough !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.historyThrough)
      || !timestamp(row.historyThrough) || Date.parse(row.historyThrough) >= Date.parse(row.forecastAt)
      || typeof row.neutral !== 'boolean' || openingReceiver !== null && openingReceiver !== 'home' && openingReceiver !== 'away'
      || !(row.market === null || finite(market.spread) && Math.abs(market.spread) < 40 && finite(market.total) && market.total > Math.abs(market.spread) && market.total < 100)
      || !validTeam(home) || !validTeam(away) || !validCalibration(row.calibration)
      || home.players.some(player => away.players.some(opponent => opponent.id === player.id)))
      throw new Error(`First-touchdown inputs could not be verified for NFL game ${scope.eventId}.`);
    ids.add(scope.eventId);
    return { ...scope, forecastAt: row.forecastAt, historyThrough: row.historyThrough, neutral: row.neutral,
      openingReceiver, market: row.market === null ? null : { spread: Number(market.spread), total: Number(market.total) },
      teams: { home, away }, calibration: row.calibration };
  });
}

function softmax(logits: number[]) {
  if (!logits.length) return [];
  const max = Math.max(...logits), weights = logits.map(value => Math.exp(value - max));
  const total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map(value => value / total);
}
function teamStrength(input: FirstTDInput, side: Side) {
  const own = input.teams[side].offense, opponent = input.teams[side === 'home' ? 'away' : 'home'].defense;
  function pair(key: keyof TeamFeatures, baseline: number, scale: number) {
    const values = [own[key], opponent[key]].filter(finite);
    return values.length ? bounded((values.reduce((sum, value) => sum + value, 0) / values.length - baseline) / scale, -2, 2) : 0;
  }
  const points = input.market ? (input.market.total + (side === 'home' ? 1 : -1) * input.market.spread) / 2 : null;
  return 0.38 * pair('epa15', 0, 0.24) + 0.32 * pair('firstDriveTD', 0.21, 0.16)
    + 0.19 * pair('quarterPoints', 4.4, 3.5) + 0.28 * pair('halfEPA', 0, 0.19)
    + 0.22 * pair('halfRedTD', 0.56, 0.24) + (points === null ? 0 : 0.23 * bounded((points - 22) / 8, -2, 2))
    + (!input.neutral && side === 'home' ? 0.09 : 0) + (input.openingReceiver === side ? 0.16 : 0);
}
function playerWeight(player: FirstTDPlayerInput, defense: TeamFeatures) {
  const f = player.features;
  const rush = 0.75 * f.inside5 + 0.29 * f.inside10 + 0.14 * f.inside20 + 0.42 * f.rushTDShare
    + 0.28 * (player.goalShare ?? 0);
  const receiving = 0.26 * f.redTargets + 0.37 * f.targets10 + 0.38 * f.endZoneTargets + 0.34 * f.recTDShare
    + 0.18 * (player.redShare ?? 0);
  const vulnerability = (value: number | null, baseline: number) => value === null ? 1
    : bounded(1 + 0.3 * (value - baseline) / baseline, 0.72, 1.28);
  const rushDefense = vulnerability(defense.rushTD, 0.85) * vulnerability(defense.goalLineTD, 0.43);
  const roleScore = player.position === 'RB' ? 1.42 * rush * rushDefense + 0.8 * receiving
    : player.position === 'WR' ? 0.62 * rush * rushDefense + 1.34 * receiving + 0.28 * f.explosive
      : player.position === 'TE' ? 0.45 * rush * rushDefense + 1.13 * receiving + 0.17 * f.targets10
        : (1.32 * rush + 0.095 * f.designedRuns) * rushDefense + 0.6 * receiving;
  const matchup = vulnerability(defense[player.position], { QB: 0.19, RB: 0.89, WR: 0.86, TE: 0.4 }[player.position])
    * vulnerability(defense.redTD, 0.56);
  const early = 0.066 * f.earlyTouches + 0.081 * f.earlyTargets + 0.09 * f.driveTouches + 0.12 * f.driveTargets;
  const depth = player.depth === null ? 1 : bounded(1.13 - 0.08 * player.depth, 0.65, 1.05);
  return (0.025 + matchup * roleScore + early + 0.12 * f.halfRed + 0.044 * f.usage5 + 0.023 * f.usage10
    + 0.10 * (player.halfSnapShare ?? 0)) * depth * (player.sameTeam ? 1 : 0.73);
}
export function firstTDDistribution(input: FirstTDInput) {
  const { calibration } = input;
  const [offense, defense, special, none] = calibration.priors;
  const [home, away, defensive, specialTeams, noTD] = softmax([
    Math.log(offense / 2) + teamStrength(input, 'home') / calibration.teamTemperature,
    Math.log(offense / 2) + teamStrength(input, 'away') / calibration.teamTemperature,
    Math.log(defense), Math.log(special), Math.log(none),
  ]);
  const teamProbabilities = { home, away };
  const other: Record<Side, number> = { home: 0, away: 0 };
  const players = (['home', 'away'] as const).flatMap(side => {
    const team = input.teams[side], opponents = input.teams[side === 'home' ? 'away' : 'home'];
    const weights = softmax(team.players.map(player => Math.log(playerWeight(player, opponents.defense)) / calibration.playerTemperature));
    const unknown = weights.length ? calibration.other : 1;
    other[side] = teamProbabilities[side] * unknown;
    return team.players.map((player, index): FirstTDPlayer => ({
      id: player.id, name: player.name, team: input[side], position: player.position,
      probability: teamProbabilities[side] * (1 - unknown) * weights[index], teamProbability: teamProbabilities[side],
      earlyTouches: player.features.earlyTouches, earlyTargets: player.features.earlyTargets,
      goalShare: player.goalShare, redShare: player.redShare,
      confidence: !player.sameTeam || player.games < 4 ? 'Limited'
        : player.games >= 8 && player.depth !== null && team.games >= 8 && opponents.games >= 8 ? 'High' : 'Moderate',
    }));
  }).sort((a, b) => b.probability - a.probability || a.id.localeCompare(b.id));
  return { players, home, away, defensive, specialTeams, noTD, other };
}
export function firstTDReports(scopes: FirstTDScope[], inputs: FirstTDInput[], now = Date.now()): FirstTDReport[] {
  const stored = new Map(inputs.map(input => [input.eventId, input]));
  return scopes.flatMap(scope => {
    const input = stored.get(scope.eventId);
    if (!input || !matchesScope(input, scope) || Date.parse(input.forecastAt) > now) return [];
    const { players, home, away, defensive, specialTeams, noTD, other } = firstTDDistribution(input);
    const displayed = players.slice(0, 8);
    return [{ ...scope, forecastAt: input.forecastAt, historyThrough: input.historyThrough, players: displayed,
      homeProbability: home, awayProbability: away, defensive, specialTeams, noTD,
      otherOffense: other.home + other.away + players.slice(8).reduce((sum, player) => sum + player.probability, 0),
      marketIncluded: input.market !== null, openingReceiverKnown: input.openingReceiver !== null }];
  });
}

export function readFirstTDReports(value: unknown, scopes: FirstTDScope[]): FirstTDReport[] {
  const { version, reports } = record(value);
  if (version !== firstTDVersion || !Array.isArray(reports) || reports.length > scopes.length) throw new Error('Invalid NFL first-touchdown response.');
  const expected = new Map(scopes.map(scope => [scope.eventId, scope]));
  return reports.map(value => {
    const scope = scopeFrom(value), row = record(value), requested = expected.get(scope.eventId);
    if (!requested || !matchesScope(scope, requested) || !timestamp(row.forecastAt)
      || Date.parse(row.forecastAt) >= Date.parse(scope.kickoff) || !timestamp(row.historyThrough)
      || typeof row.marketIncluded !== 'boolean' || typeof row.openingReceiverKnown !== 'boolean'
      || !probability(row.homeProbability) || !probability(row.awayProbability) || !probability(row.defensive)
      || !probability(row.specialTeams) || !probability(row.noTD) || !probability(row.otherOffense)
      || !Array.isArray(row.players) || row.players.length > 8) throw new Error('First-touchdown projections do not match this game.');
    expected.delete(scope.eventId);
    const players: FirstTDPlayer[] = [];
    for (const raw of row.players) {
      const { id, name, team, position, probability: chance, teamProbability, earlyTouches, earlyTargets, goalShare, redShare, confidence } = record(raw);
      if (typeof id !== 'string' || typeof name !== 'string' || !name.trim() || (team !== scope.home && team !== scope.away)
        || !(position === 'QB' || position === 'RB' || position === 'WR' || position === 'TE')
        || !probability(chance) || !probability(teamProbability) || chance > teamProbability
        || teamProbability !== (team === scope.home ? row.homeProbability : row.awayProbability)
        || !finite(earlyTouches) || earlyTouches < 0 || !finite(earlyTargets) || earlyTargets < 0
        || !(goalShare === null || probability(goalShare)) || !(redShare === null || probability(redShare))
        || !(confidence === 'High' || confidence === 'Moderate' || confidence === 'Limited')
        || players.some(player => player.id === id) || (players.at(-1)?.probability ?? 1) < chance)
        throw new Error('Invalid player evidence in the NFL first-touchdown response.');
      players.push({ id, name, team, position, probability: chance, teamProbability, earlyTouches, earlyTargets, goalShare, redShare, confidence });
    }
    if (Math.abs(row.homeProbability + row.awayProbability + row.defensive + row.specialTeams + row.noTD - 1) > 1e-8
      || Math.abs(players.reduce((total, player) => total + player.probability, 0) + row.otherOffense - row.homeProbability - row.awayProbability) > 1e-8)
      throw new Error('First-touchdown outcome probabilities do not sum to one.');
    return { ...scope, forecastAt: row.forecastAt, historyThrough: row.historyThrough, players, homeProbability: row.homeProbability,
      awayProbability: row.awayProbability, defensive: row.defensive, specialTeams: row.specialTeams, noTD: row.noTD,
      otherOffense: row.otherOffense, marketIncluded: row.marketIncluded, openingReceiverKnown: row.openingReceiverKnown };
  });
}
