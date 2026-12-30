export const firstBasketVersion = 'nba-first-basket-v1';
export const basketMarkets = ['fieldGoal', 'points'] as const;
export const basketZones = ['rim', 'paint', 'midrange', 'three'] as const;
const roles = ['C', 'PF', 'SF', 'SG', 'PG'] as const;
export type BasketMarket = typeof basketMarkets[number];
export type BasketZone = typeof basketZones[number];
export type BasketRole = typeof roles[number];
const methods = [...basketZones, 'layup', 'dunk', 'putback', 'freeThrow'] as const;
type Method = typeof methods[number];
type IndependentRate = { made: number; total: number };
type ZoneValues = Record<BasketZone, number>;
type Side = 'home' | 'away';

export type FirstBasketScope = { eventId: string; kickoff: string; homeTeamId: string; awayTeamId: string };
export type PossessionEvidence = {
  turnover: number; freeThrowTrip: number; fieldGoal: number; freeThrowScore: number; offensiveRebound: number; putbackShare: number;
  freeThrowRetain: number; emptyTripRetain: number;
};
export type BasketPlayerInput = {
  id: string; name: string; role: BasketRole; inferredRole: boolean; starts: number; lineup: 'Confirmed' | 'Expected' | 'Eligible';
  startWeight: number; firstShot: number | null; shotTrend: number; firstShotAccuracy: number; openingInvolvement: number;
  quarterAttempts: number; quarterFreeThrows: number; drives: number; offensiveRebounds: number; putbacks: number;
  teamFirstFieldGoals: number; teamFirstPoints: number; gameFirstFieldGoals: number; gameFirstPoints: number;
  zones: ZoneValues; accuracy: ZoneValues; layupShare: number; dunkShare: number;
};
type TipPlayer = { id: string; name: string; record: IndependentRate };
export type BasketTeamInput = {
  games: number; tip: IndependentRate; splitTip: IndependentRate; jumper: TipPlayer | null;
  opening: PossessionEvidence; firstQuarter: PossessionEvidence; openingDefense: PossessionEvidence; quarterDefense: PossessionEvidence;
  homeAdvantage: boolean; openingEfficiency: number; quarterEfficiency: number; preTipPoints: IndependentRate;
  allowedAccuracy: ZoneValues; afterTip: Record<BasketMarket, { won: IndependentRate; lost: IndependentRate }>;
  players: BasketPlayerInput[];
};
export type BasketCalibration = { team: number; player: number; other: number };
export type FirstBasketInput = FirstBasketScope & { capturedAt: string; through: string;
  tipMatchup: IndependentRate; teams: Record<Side, BasketTeamInput>; calibration: Record<BasketMarket, BasketCalibration> };
export type FirstBasketPlayer = Pick<BasketPlayerInput, 'id' | 'name' | 'role' | 'inferredRole' | 'starts' | 'lineup' | 'firstShot'> & {
  teamId: string; teamProbability: number; probability: number; expectedMethod: Method; reason: string;
};
export type FirstBasketMarketReport = { home: number; away: number; other: number; noScore: number; players: FirstBasketPlayer[] };
export type FirstBasketReport = FirstBasketScope & { capturedAt: string; through: string;
  homeTip: number; homeJumper: string | null; awayJumper: string | null; markets: Record<BasketMarket, FirstBasketMarketReport> };

const num = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const probability = (value: unknown): value is number => num(value) && value >= 0 && value <= 1;
const count = (value: unknown): value is number => num(value) && Number.isInteger(value) && value >= 0;
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const id = (value: unknown): value is string => typeof value === 'string' && /^\d{1,12}$/.test(value);
const name = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 120;
const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const blend = (first: number, second: number, weight: number) => first * weight + second * (1 - weight);
const logit = (value: number) => Math.log(clamp(value, 0.00001, 0.99999) / (1 - clamp(value, 0.00001, 0.99999)));
const logistic = (value: number) => 1 / (1 + Math.exp(-value));
const rate = (sample: IndependentRate, baseline: number, prior: number) => (sample.made + baseline * prior) / (sample.total + prior);

export function readFirstBasketScope(value: unknown): FirstBasketScope {
  const { eventId, kickoff, homeTeamId, awayTeamId } = object(value);
  if (!id(eventId) || !timestamp(kickoff) || !id(homeTeamId) || !id(awayTeamId) || homeTeamId === awayTeamId)
    throw new Error('Choose a valid NBA matchup.');
  return { eventId, kickoff, homeTeamId, awayTeamId };
}
function sameGame(a: FirstBasketScope, b: FirstBasketScope) {
  return a.eventId === b.eventId && Date.parse(a.kickoff) === Date.parse(b.kickoff) && a.homeTeamId === b.homeTeamId && a.awayTeamId === b.awayTeamId;
}
const lineup = (value: unknown): value is BasketPlayerInput['lineup'] => value === 'Confirmed' || value === 'Expected' || value === 'Eligible';
const validRate = (value: unknown): value is IndependentRate => {
  const { made, total } = object(value);
  return count(made) && count(total) && made <= total;
};
const validZones = (value: unknown): value is ZoneValues => basketZones.every(zone => probability(object(value)[zone]));
const validPossession = (value: unknown) => {
  const p = object(value);
  return probability(p.turnover) && probability(p.freeThrowTrip) && p.turnover + p.freeThrowTrip <= 1
    && [p.fieldGoal, p.freeThrowScore, p.offensiveRebound, p.putbackShare, p.freeThrowRetain, p.emptyTripRetain].every(probability);
};
function validPlayer(value: unknown): value is BasketPlayerInput {
  const p = object(value), zones = p.zones;
  return id(p.id) && name(p.name) && roles.some(role => role === p.role) && typeof p.inferredRole === 'boolean'
    && count(p.starts) && lineup(p.lineup) && probability(p.startWeight) && (p.firstShot === null || probability(p.firstShot))
    && probability(p.layupShare) && probability(p.dunkShare) && p.layupShare + p.dunkShare <= 1
    && [p.shotTrend, p.firstShotAccuracy, p.teamFirstFieldGoals, p.teamFirstPoints, p.gameFirstFieldGoals, p.gameFirstPoints].every(probability)
    && [p.openingInvolvement, p.quarterAttempts, p.quarterFreeThrows, p.drives, p.offensiveRebounds, p.putbacks].every(n => num(n) && n >= 0 && n <= 50)
    && validZones(zones) && validZones(p.accuracy) && Math.abs(sum(basketZones.map(zone => zones[zone])) - 1) < 0.0001;
}
function validTeam(value: unknown): value is BasketTeamInput {
  const t = object(value), jumper = object(t.jumper);
  return count(t.games) && t.games >= 4 && t.games <= 34 && validRate(t.tip) && validRate(t.splitTip)
    && (t.jumper === null || id(jumper.id) && name(jumper.name) && validRate(jumper.record))
    && [t.opening, t.firstQuarter, t.openingDefense, t.quarterDefense].every(validPossession)
    && typeof t.homeAdvantage === 'boolean' && probability(t.openingEfficiency) && probability(t.quarterEfficiency)
    && validZones(t.allowedAccuracy) && validRate(t.preTipPoints) && t.preTipPoints.total === t.games
    && basketMarkets.every(market => {
      const outcomes = object(object(t.afterTip)[market]);
      return validRate(outcomes.won) && validRate(outcomes.lost);
    })
    && Array.isArray(t.players) && t.players.length > 0 && t.players.length <= 30 && t.players.every(validPlayer)
    && new Set(t.players.map(p => p.id)).size === t.players.length && (t.jumper === null || t.players.some(p => p.id === jumper.id));
}
function validCalibration(value: unknown): value is Record<BasketMarket, BasketCalibration> {
  return basketMarkets.every(market => {
    const c = object(object(value)[market]);
    return num(c.team) && c.team >= 0.5 && c.team <= 4 && num(c.player) && c.player >= 0.5 && c.player <= 4
      && probability(c.other) && c.other < 1;
  });
}
function dates(capturedAt: unknown, through: unknown, kickoff: string) {
  return timestamp(capturedAt) && timestamp(through) && /^\d{4}-\d{2}-\d{2}$/.test(through)
    && Date.parse(through) < Date.parse(capturedAt) && Date.parse(capturedAt) < Date.parse(kickoff);
}
export function readFirstBasketInputs(value: unknown): FirstBasketInput[] {
  const { version, games } = object(value);
  if (version !== firstBasketVersion || !Array.isArray(games) || games.length > 420) throw new Error('NBA first-basket evidence is unavailable or malformed.');
  const seen = new Set<string>();
  return games.map(entry => {
    const scope = readFirstBasketScope(entry), { capturedAt, through, tipMatchup, teams, calibration } = object(entry);
    const { home, away } = object(teams);
    if (seen.has(scope.eventId) || !timestamp(capturedAt) || !timestamp(through) || !dates(capturedAt, through, scope.kickoff)
      || !validRate(tipMatchup) || !validTeam(home) || !validTeam(away) || !validCalibration(calibration)
      || home.players.length + away.players.length < 8 || home.players.some(player => away.players.some(other => other.id === player.id)))
      throw new Error(`NBA first-basket evidence could not be verified for game ${scope.eventId}.`);
    seen.add(scope.eventId);
    return { ...scope, capturedAt, through, tipMatchup, teams: { home, away }, calibration };
  });
}

export function openingTip(input: FirstBasketInput) {
  const { home, away } = input.teams;
  const teamRating = (team: BasketTeamInput) => rate(team.splitTip, rate(team.tip, 0.5, 12), 14);
  const playerRating = (team: BasketTeamInput) => team.jumper ? rate(team.jumper.record, teamRating(team), 15) : teamRating(team);
  const base = logistic(0.35 * (logit(teamRating(home)) - logit(teamRating(away)))
    + 0.55 * (logit(playerRating(home)) - logit(playerRating(away))) + (home.homeAdvantage ? 0.04 : 0));
  return rate(input.tipMatchup, base, 20);
}

function attack(team: BasketTeamInput, opponent: BasketTeamInput, opening: boolean): PossessionEvidence {
  const own = opening ? team.opening : team.firstQuarter, def = opening ? opponent.openingDefense : opponent.quarterDefense;
  const fieldGoal = blend(own.fieldGoal, def.fieldGoal, 0.7);
  return {
    turnover: blend(own.turnover, def.turnover, 0.7), freeThrowTrip: blend(own.freeThrowTrip, def.freeThrowTrip, 0.7),
    fieldGoal: clamp(fieldGoal + 0.14 * ((opening ? team.openingEfficiency : team.quarterEfficiency) - 0.46), 0.1, 0.85),
    freeThrowScore: own.freeThrowScore, offensiveRebound: blend(own.offensiveRebound, def.offensiveRebound, 0.65),
    putbackShare: own.putbackShare, freeThrowRetain: blend(own.freeThrowRetain, def.freeThrowRetain, 0.65),
    emptyTripRetain: blend(own.emptyTripRetain, def.emptyTripRetain, 0.65),
  };
}

function possessionRace(input: FirstBasketInput, market: BasketMarket, tip: number) {
  const sides = ['home', 'away'] as const;
  const profiles = sides.map((side, i) => [false, true].map(opening => attack(input.teams[side], input.teams[sides[1 - i]], opening)));
  const result = sides.map(() => ({ fieldGoal: 0, putback: 0, freeThrow: 0 }));
  // State is (team with ball, teams that have used their opening possession, offensive rebound).
  const key = (side: number, openingMask: number, secondChance: number) => side * 8 + openingMask * 2 + secondChance;
  let state = new Float64Array(16);
  if (market === 'points') sides.forEach((side, index) => {
    result[index].freeThrow = rate(input.teams[side].preTipPoints, 0, 100);
  });
  const unresolved = 1 - result[0].freeThrow - result[1].freeThrow;
  state[key(0, 0, 0)] = tip * unresolved;
  state[key(1, 0, 0)] = (1 - tip) * unresolved;
  for (let step = 0; step < 85 && state.some(value => value > 1e-11); step++) {
    const next = new Float64Array(16);
    for (let i = 0; i < state.length; i++) {
      if (!state[i]) continue;
      const side = i >> 3, mask = i >> 1 & 3, secondChance = i & 1;
      const p = profiles[side][mask & 1 << side ? 0 : 1], shot = 1 - p.turnover - p.freeThrowTrip;
      const make = state[i] * shot * p.fieldGoal, miss = state[i] * shot * (1 - p.fieldGoal);
      const trip = state[i] * p.freeThrowTrip;
      const point = market === 'points' ? trip * p.freeThrowScore : 0;
      const retain = (trip - point) * (market === 'points' ? p.emptyTripRetain : p.freeThrowRetain);
      const putback = secondChance ? make * p.putbackShare : 0;
      result[side].fieldGoal += make - putback;
      result[side].putback += putback;
      result[side].freeThrow += point;
      next[key(side, mask, 1)] += miss * p.offensiveRebound;
      next[key(side, mask, 0)] += retain;
      next[key(1 - side, mask | 1 << side, 0)] += state[i] * p.turnover + (trip - point - retain) + miss * (1 - p.offensiveRebound);
    }
    state = next;
  }
  return { outcomes: result, noScore: clamp(state.reduce((total, value) => total + value, 0), 0, 1) };
}

const defaultAccuracy = { rim: 0.63, paint: 0.45, midrange: 0.42, three: 0.36 };
const roleWeights = {
  C:  [1.32, 0.68, 0.55, 1.48, 0.03], PF: [1.17, 0.87, 0.69, 1.23, 0.05], SF: [1.02, 1.04, 1.05, 0.84, 0.09],
  SG: [0.85, 1.24, 1.28, 0.52, 0.13], PG: [0.94, 1.37, 1.10, 0.48, 0.17],
} as const;
type RawBasketPlayer = { player: BasketPlayerInput; side: number; chance: number; expectedMethod: Method };
export function rawFirstBasket(input: FirstBasketInput, market: BasketMarket) {
  const tip = openingTip(input), { outcomes, noScore } = possessionRace(input, market, tip);
  const sides = ['home', 'away'] as const;
  const teamMass = outcomes.map(outcome => sum(Object.values(outcome)));
  const firstRate = (team: BasketTeamInput, won: boolean, base: number) => rate(team.afterTip[market][won ? 'won' : 'lost'], base, 30);
  const baseHome = teamMass[0] + teamMass[1] > 0 ? teamMass[0] / (teamMass[0] + teamMass[1]) : 0.5;
  const historicalHome = (tip * firstRate(input.teams.home, true, baseHome) + (1 - tip) * firstRate(input.teams.home, false, baseHome)
    + 1 - (1 - tip) * firstRate(input.teams.away, true, 1 - baseHome) - tip * firstRate(input.teams.away, false, 1 - baseHome)) / 2;
  const home = blend(baseHome, historicalHome, 0.72);
  const players = sides.flatMap((side, i): RawBasketPlayer[] => {
    const team = input.teams[side], opponent = input.teams[sides[1 - i]], outcome = outcomes[i];
    const weighted = team.players.map(player => {
      const [inside, opening, outside, boards, drive] = roleWeights[player.role];
      const zoneWeights = Object.fromEntries(basketZones.map(zone => [zone, player.zones[zone] * player.accuracy[zone]
        * clamp(opponent.allowedAccuracy[zone] / defaultAccuracy[zone], 0.72, 1.28)
        * (zone === 'rim' || zone === 'paint' ? inside : outside)])) as ZoneValues;
      const conversion = sum(Object.values(zoneWeights));
      const firstTry = 2.1 * player.shotTrend * (0.8 + 0.4 * player.firstShotAccuracy);
      const evidence = 0.08 + opening * (firstTry + 0.09 * player.openingInvolvement) + 0.11 * player.quarterAttempts + drive * player.drives
        + 0.3 * (market === 'points' ? player.teamFirstPoints : player.teamFirstFieldGoals)
        + 0.15 * (market === 'points' ? player.gameFirstPoints : player.gameFirstFieldGoals);
      return { player, zoneWeights, conversion, fieldGoal: player.startWeight * evidence * conversion,
        putback: player.startWeight * boards * (0.025 + 0.4 * player.offensiveRebounds + player.putbacks),
        freeThrow: player.startWeight * (0.04 + player.quarterFreeThrows) };
    });
    const totals = { fieldGoal: sum(weighted.map(p => p.fieldGoal)), putback: sum(weighted.map(p => p.putback)), freeThrow: sum(weighted.map(p => p.freeThrow)) };
    return weighted.map(p => {
      const field = outcome.fieldGoal * p.fieldGoal / (totals.fieldGoal || 1);
      const putback = outcome.putback * p.putback / (totals.putback || 1);
      const freeThrow = outcome.freeThrow * p.freeThrow / (totals.freeThrow || 1);
      const zoneChance = (zone: BasketZone) => p.conversion ? field * p.zoneWeights[zone] / p.conversion : 0;
      const rim = zoneChance('rim');
      const methods: { method: Method; chance: number }[] = [
        { method: 'rim', chance: rim * (1 - p.player.layupShare - p.player.dunkShare) },
        { method: 'layup', chance: rim * p.player.layupShare }, { method: 'dunk', chance: rim * p.player.dunkShare },
        ...(['paint', 'midrange', 'three'] as const).map(zone => ({ method: zone, chance: zoneChance(zone) })),
        { method: 'putback', chance: putback }, { method: 'freeThrow', chance: freeThrow },
      ];
      return { player: p.player, side: i, chance: field + putback + freeThrow,
        expectedMethod: methods.sort((a, b) => b.chance - a.chance)[0].method };
    });
  });
  return { home, noScore, players, tip };
}

export function calibratedFirstBasket(input: FirstBasketInput, raw: ReturnType<typeof rawFirstBasket>, calibration: BasketCalibration) {
  const { noScore } = raw, total = 1 - noScore, home = total * logistic(logit(raw.home) / calibration.team), away = total - home;
  const others = [0, 0];
  const players = [home, away].flatMap((teamProbability, side): FirstBasketPlayer[] => {
    const candidates = raw.players.filter(player => player.side === side && player.chance > 0);
    const weights = candidates.map(player => player.chance ** (1 / calibration.player)), denominator = sum(weights);
    others[side] = teamProbability * (denominator ? calibration.other : 1);
    return candidates.map(({ player, expectedMethod }, index) => {
      const { id, name, firstShot, starts, role, inferredRole, lineup } = player;
      const appearance = lineup === 'Confirmed' ? 'Confirmed starter.' : lineup === 'Expected' ? 'Expected starter from recent lineups.' : 'Eligible; not projected to start.';
      const profile = expectedMethod === 'freeThrow' ? 'Early free-throw activity' : expectedMethod === 'putback' ? 'Early offensive boards and putbacks'
        : expectedMethod === 'three' ? 'Perimeter shot mix' : expectedMethod === 'midrange' ? 'Midrange shot mix' : 'Inside scoring profile';
      const reason = firstShot === null ? `${appearance} No verified starting sample; estimate leans on role and shot opportunities.`
        : `${appearance} ${profile} and opening involvement inform this ranking, adjusted for the opponent.`;
      return { id, name, role, inferredRole, lineup, starts, firstShot, expectedMethod, reason, teamId: side ? input.awayTeamId : input.homeTeamId,
        teamProbability, probability: (teamProbability - others[side]) * weights[index] / denominator };
    });
  }).sort((a, b) => b.probability - a.probability || a.id.localeCompare(b.id));
  return { home, away, noScore, players, others };
}

export function firstBasketReport(scope: FirstBasketScope, inputs: FirstBasketInput[], now = Date.now()): FirstBasketReport | null {
  const input = inputs.find(game => sameGame(scope, game) && Date.parse(game.capturedAt) <= now);
  if (!input) return null;
  const reportMarket = (market: BasketMarket): FirstBasketMarketReport => {
    const { players, home, away, noScore, others } = calibratedFirstBasket(input, rawFirstBasket(input, market), input.calibration[market]);
    return { home, away, noScore, players: players.slice(0, 8), other: sum(others) + sum(players.slice(8).map(player => player.probability)) };
  };
  return { ...scope, capturedAt: input.capturedAt, through: input.through, homeTip: openingTip(input),
    homeJumper: input.teams.home.jumper?.name ?? null, awayJumper: input.teams.away.jumper?.name ?? null,
    markets: { fieldGoal: reportMarket('fieldGoal'), points: reportMarket('points') } };
}

function validMarketReport(value: unknown, scope: FirstBasketScope, market: BasketMarket): value is FirstBasketMarketReport {
  const { home, away, other, noScore, players } = object(value);
  if (!probability(home) || !probability(away) || !probability(other) || !probability(noScore)
    || Math.abs(home + away + noScore - 1) > 0.0001 || !Array.isArray(players) || players.length > 8) return false;
  const seen = new Set<string>();
  let sumPlayers = 0, previous = 1;
  for (const entry of players) {
    const p = object(entry), team = p.teamId === scope.homeTeamId ? home : p.teamId === scope.awayTeamId ? away : -1;
    if (!id(p.id) || seen.has(p.id) || !name(p.name) || !roles.some(role => role === p.role) || typeof p.inferredRole !== 'boolean'
      || !count(p.starts) || !lineup(p.lineup) || !(p.firstShot === null || probability(p.firstShot))
      || p.teamProbability !== team || !probability(p.probability) || p.probability > team || p.probability > previous
      || !methods.some(method => method === p.expectedMethod) || (market === 'fieldGoal' && p.expectedMethod === 'freeThrow')
      || typeof p.reason !== 'string' || !p.reason || p.reason.length > 300) return false;
    seen.add(p.id);
    sumPlayers += p.probability;
    previous = p.probability;
  }
  return Math.abs(sumPlayers + other + noScore - 1) <= 0.0001;
}

export function readFirstBasketReport(value: unknown, scope: FirstBasketScope): FirstBasketReport | null {
  const { version, report } = object(value);
  if (version !== firstBasketVersion) throw new Error('Unsupported NBA first-basket projections.');
  if (report === null) return null;
  const game = readFirstBasketScope(report);
  const { capturedAt, through, homeTip, homeJumper, awayJumper, markets } = object(report);
  const { fieldGoal, points } = object(markets);
  if (!sameGame(game, scope) || !timestamp(capturedAt) || !timestamp(through) || !dates(capturedAt, through, game.kickoff)
    || !probability(homeTip) || !(homeJumper === null || name(homeJumper)) || !(awayJumper === null || name(awayJumper))
    || !validMarketReport(fieldGoal, scope, 'fieldGoal') || !validMarketReport(points, scope, 'points'))
    throw new Error('NBA first-basket projections did not match this matchup.');
  return { ...game, capturedAt, through, homeTip, homeJumper, awayJumper, markets: { fieldGoal, points } };
}
