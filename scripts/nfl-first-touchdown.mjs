import { createReadStream } from 'node:fs';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import { parse } from 'csv-parse';
import { firstTDDistribution, firstTDPositions, firstTDTeam, firstTDVersion, playerFeatureNames, readFirstTDInputs, teamFeatureNames } from '../supabase/functions/_shared/nflFirstTouchdown.ts';

const release = 'https://github.com/nflverse/nflverse-data/releases/download';
const scheduleURL = 'https://raw.githubusercontent.com/nflverse/nfldata/master/data/games.csv';
const espn = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard';
const day = 86400000;
const seasons = [2022, 2023, 2024, 2025];
const phase = game => game.game_type === 'REG' ? 2 : ['WC', 'DIV', 'CON', 'SB'].includes(game.game_type) ? 3 : 0;
const num = value => value !== '' && value !== 'NA' && value != null && Number.isFinite(Number(value)) ? Number(value) : null;
const sum = values => values.reduce((total, value) => total + value, 0);
const mean = values => values.length ? sum(values) / values.length : null;
const round = value => value === null ? null : Number(value.toFixed(5));
const position = value => value === 'FB' ? 'RB' : firstTDPositions.includes(value) ? value : null;
const playerID = id => typeof id === 'string' && /^\d{2}-\d{7}$/.test(id);
const zeros = keys => Object.fromEntries(keys.map(key => [key, 0]));
const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' });
const easternDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short' });

function kickoff(game) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(game.gameday) || !/^\d{2}:\d{2}$/.test(game.gametime)) return NaN;
  const nominal = Date.parse(`${game.gameday}T${game.gametime}:00Z`);
  const offset = Number(clock.formatToParts(nominal).find(part => part.type === 'timeZoneName').value.replace('GMT', ''));
  return nominal - offset * 3600000;
}
const easternDate = value => easternDay.format(value);
async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`NFL data returned HTTP ${response.status}: ${url}`);
  return response;
}
async function* csv(source, compressed = false, required = []) {
  const rows = new PassThroughParser(required);
  source.on('error', error => rows.destroy(error));
  const input = compressed ? source.pipe(createGunzip()) : source;
  input.on('error', error => rows.destroy(error));
  yield* input.pipe(rows);
}
function PassThroughParser(required) {
  return parse({ bom: true, skip_empty_lines: true, columns(header) {
    if (required.some(key => !header.includes(key))) throw new Error(`Missing NFL source columns: ${required.filter(key => !header.includes(key)).join(', ')}`);
    return required.length ? header.map(key => required.includes(key) ? key : false) : header;
  } });
}
async function remoteCSV(url, required, compressed = false) {
  const response = await download(url);
  return csv(Readable.fromWeb(response.body), compressed, required);
}
const collect = async source => { const result = []; for await (const row of source) result.push(row); return result; };

function freshTeam() {
  return { plays: 0, epa15: [], halfEPA: [], quarterPoints: 0, firstDrive: null, firstDriveTD: 0,
    redDrives: new Set(), redTD: new Set(), halfRedDrives: new Set(), halfRedTD: new Set(),
    goalAttempts: 0, goalTD: 0, redOpportunities: 0,
    rushTD: 0, recTD: 0, scoringByPosition: zeros(firstTDPositions), players: new Map() };
}
const statsFor = (team, id) => {
  if (!playerID(id)) return null;
  if (!team.players.has(id)) team.players.set(id, { ...zeros(playerFeatureNames), rushingTDs: 0, receivingTDs: 0, opportunities: 0 });
  return team.players.get(id);
};
const specials = new Set(['kickoff', 'punt', 'field_goal', 'extra_point']);
const flag = (play, name) => play[name] === '1';

function collectFirstTDPlay(game, play) {
  const homeScore = num(play.total_home_score), awayScore = num(play.total_away_score);
  if (homeScore !== null) game.homeScore = homeScore;
  if (awayScore !== null) game.awayScore = awayScore;
  const q = Number(play.qtr);
  if (q === 1) {
    if (homeScore !== null) game.teams.home.quarterPoints = homeScore;
    if (awayScore !== null) game.teams.away.quarterPoints = awayScore;
  }
  if (flag(play, 'play_deleted') || flag(play, 'two_point_attempt') || ['no_play', 'extra_point'].includes(play.play_type)) return;
  const side = firstTDTeam(play.posteam ?? '') === game.home ? 'home' : firstTDTeam(play.posteam ?? '') === game.away ? 'away' : null;
  const team = side ? game.teams[side] : null;
  const scored = flag(play, 'touchdown');
  const scoringTeam = firstTDTeam(play.td_team ?? '');
  const offensive = scored && side !== null && scoringTeam === game[side] && !specials.has(play.play_type) && !flag(play, 'return_touchdown');
  const scorer = playerID(play.td_player_id) ? play.td_player_id
    : offensive && flag(play, 'rush_touchdown') && playerID(play.rusher_player_id) ? play.rusher_player_id
      : offensive && flag(play, 'pass_touchdown') && playerID(play.receiver_player_id) ? play.receiver_player_id : null;
  if (scored && game.first === null) {
    game.first = scoringTeam !== game.home && scoringTeam !== game.away ? { type: 'unverified' }
      : offensive ? { type: 'offense', side, player: scorer }
        : { type: specials.has(play.play_type) ? 'special' : 'defense' };
  }
  if (!team || !['run', 'pass'].includes(play.play_type) || flag(play, 'qb_kneel') || flag(play, 'qb_spike')) return;
  const drive = num(play.fixed_drive) ?? num(play.drive), yard = num(play.yardline_100), epa = num(play.epa);
  if (team.firstDrive === null && drive !== null) team.firstDrive = drive;
  const firstDrive = drive !== null && drive === team.firstDrive, early = team.plays < 15;
  team.plays++;
  if (early && epa !== null) team.epa15.push(epa);
  if (q <= 2 && epa !== null) team.halfEPA.push(epa);
  const red = yard !== null && yard <= 20, inside10 = red && yard <= 10, inside5 = inside10 && yard <= 5;
  if (red && drive !== null) {
    team.redDrives.add(drive);
    if (q <= 2) team.halfRedDrives.add(drive);
  }
  if (offensive && firstDrive) team.firstDriveTD = 1;
  if (offensive && drive !== null) {
    team.redTD.add(drive);
    if (q <= 2) team.halfRedTD.add(drive);
  }
  const rusher = flag(play, 'rush_attempt') ? statsFor(team, play.rusher_player_id) : null;
  const receiver = flag(play, 'pass_attempt') ? statsFor(team, play.receiver_player_id) : null;
  const complete = flag(play, 'complete_pass');
  if (flag(play, 'pass_attempt')) statsFor(team, play.passer_player_id);
  if (rusher) {
    rusher.opportunities++;
    if (red) {
      rusher.inside20++;
      team.redOpportunities++;
      if (q <= 2) rusher.halfRed++;
      if (inside10) rusher.inside10++;
      if (inside5) { team.goalAttempts++; rusher.inside5++; if (offensive) team.goalTD++; }
    }
    if (early) rusher.earlyTouches++;
    if (firstDrive) rusher.driveTouches++;
    if (play.qb_scramble === '0') rusher.designedRuns++;
  }
  if (receiver) {
    receiver.opportunities++;
    if (red) {
      team.redOpportunities++;
      receiver.redTargets++;
      if (q <= 2) receiver.halfRed++;
      if (inside10) receiver.targets10++;
    }
    const air = num(play.air_yards);
    if (yard !== null && air !== null && air >= yard) receiver.endZoneTargets++;
    if ((air !== null && air >= 20) || complete && (num(play.yards_gained) ?? 0) >= 20) receiver.explosive++;
    if (early) { receiver.earlyTargets++; if (complete) receiver.earlyTouches++; }
    if (firstDrive) { receiver.driveTargets++; if (complete) receiver.driveTouches++; }
  }
  if (offensive && flag(play, 'rush_touchdown')) {
    team.rushTD++;
    const player = statsFor(team, scorer);
    if (player) player.rushingTDs++;
  }
  if (offensive && flag(play, 'pass_touchdown')) {
    team.recTD++;
    const player = statsFor(team, scorer);
    if (player) player.receivingTDs++;
  }
  const scorerPosition = side && game.positions[side]?.get(scorer)?.position;
  if (offensive && scorerPosition) team.scoringByPosition[scorerPosition]++;
}
const playColumns = ('game_id play_id order_sequence qtr posteam td_team touchdown play_type play_deleted two_point_attempt return_touchdown rush_touchdown pass_touchdown td_player_id rusher_player_id receiver_player_id passer_player_id total_home_score total_away_score qb_kneel qb_spike qb_scramble epa fixed_drive drive yardline_100 rush_attempt pass_attempt complete_pass air_yards yards_gained').split(' ');
async function localSource(year, cache, liveYear, folder, name) {
  const path = join(cache, name);
  if (year < liveYear) {
    try { await access(path); return path; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const response = await download(`${release}/${folder}/${name}`);
  await writeFile(path, new Uint8Array(await response.arrayBuffer()));
  return path;
}
async function historicalRoster(path) {
  const rosters = new Map();
  for await (const row of csv(createReadStream(path), true, ['week', 'team', 'gsis_id', 'full_name', 'position'])) {
    if (!playerID(row.gsis_id) || !row.full_name) continue;
    const key = `${firstTDTeam(row.team)}:${row.week}`, pos = position(row.position);
    if (!rosters.has(key)) rosters.set(key, new Map());
    const roster = rosters.get(key);
    const previous = roster.get(row.gsis_id);
    if (previous && previous.position !== pos) roster.set(row.gsis_id, { name: row.full_name, position: null });
    else if (!previous) roster.set(row.gsis_id, { name: row.full_name, position: pos });
  }
  return rosters;
}

export function verifiedFirstTDGame(source, plays, rosters = new Map()) {
  if (!source || !phase(source) || num(source.home_score) === null || num(source.away_score) === null || !Number.isFinite(kickoff(source))) return null;
  const home = firstTDTeam(source.home_team), away = firstTDTeam(source.away_team);
  const game = { source, home, away, teams: { home: freshTeam(), away: freshTeam() },
    positions: { home: rosters.get(`${home}:${source.week}`), away: rosters.get(`${away}:${source.week}`) },
    homeScore: null, awayScore: null, first: null };
  let lastOrder = -1;
  for (const play of plays) {
    // The provider inserts events such as timeouts with out-of-order play IDs.
    const order = num(play.order_sequence) ?? num(play.play_id);
    if (play.play_type && play.play_type !== 'no_play' && !flag(play, 'play_deleted')) {
      if (order === null || order < lastOrder) return null;
      lastOrder = order;
    }
    collectFirstTDPlay(game, play);
  }
  return game.homeScore === num(source.home_score) && game.awayScore === num(source.away_score)
    && game.teams.home.plays > 0 && game.teams.away.plays > 0 && game.first?.type !== 'unverified' ? game : null;
}

async function historyFrom(path, schedules, rosters) {
  const games = [], seen = new Set();
  let plays = [], previousId = '';
  const finish = () => {
    const game = verifiedFirstTDGame(schedules.get(previousId), plays, rosters);
    if (game) games.push(game);
  };
  for await (const play of csv(createReadStream(path), true, playColumns)) {
    if (play.game_id !== previousId) {
      finish();
      previousId = play.game_id;
      if (seen.has(previousId)) throw new Error(`Play-by-play rows are not grouped by game: ${previousId}`);
      seen.add(previousId);
      plays = [];
    }
    plays.push(play);
  }
  finish();
  return games;
}

function features(samples) {
  const metrics = {
    epa15: mean(samples.flatMap(s => s.epa15)),
    firstDriveTD: mean(samples.filter(s => s.firstDrive !== null).map(s => s.firstDriveTD)),
    quarterPoints: mean(samples.map(s => s.quarterPoints)), halfEPA: mean(samples.flatMap(s => s.halfEPA)),
    halfRedTD: mean(samples.flatMap(s => [...s.halfRedDrives].map(id => Number(s.halfRedTD.has(id))))),
    redTD: mean(samples.flatMap(s => [...s.redDrives].map(id => Number(s.redTD.has(id))))),
    rushTD: mean(samples.map(s => s.rushTD)),
    goalLineTD: sum(samples.map(s => s.goalAttempts)) ? sum(samples.map(s => s.goalTD)) / sum(samples.map(s => s.goalAttempts)) : null,
    ...Object.fromEntries(firstTDPositions.map(pos => [pos, mean(samples.map(s => s.scoringByPosition[pos]))])),
  };
  return Object.fromEntries(teamFeatureNames.map(key => [key, round(metrics[key])]));
}
function assemblePlayer(candidate, games, own, sameTeam) {
  const observed = games.map(sample => sample.players.get(candidate.id));
  const played = observed.filter(Boolean).length;
  if (!played || !sum(observed.map(row => row?.opportunities ?? 0))) return null;
  const playerTotal = key => sum(observed.map(row => row?.[key] ?? 0));
  const share = (numerator, denominator) => denominator ? round(numerator / denominator) : null;
  const stats = Object.fromEntries(playerFeatureNames.map(key => [key, round(playerTotal(key) / games.length)]));
  stats.usage5 = round(sum(observed.slice(-5).map(row => row?.opportunities ?? 0)) / Math.min(5, games.length));
  stats.usage10 = round(playerTotal('opportunities') / games.length);
  stats.rushTDShare = share(playerTotal('rushingTDs'), sum(games.map(s => s.rushTD))) ?? 0;
  stats.recTDShare = share(playerTotal('receivingTDs'), sum(games.map(s => s.recTD))) ?? 0;
  return { ...candidate, games: played, sameTeam, halfSnapShare: null, features: stats,
    goalShare: sameTeam ? share(playerTotal('inside5'), sum(own.map(s => s.goalAttempts))) : null,
    redShare: sameTeam ? share(playerTotal('inside20') + playerTotal('redTargets'), sum(own.map(s => s.redOpportunities))) : null };
}
export const seedCalibration = { priors: [0.94, 0.04, 0.01, 0.01], other: 0.10, teamTemperature: 1, playerTemperature: 1 };
export function firstTDHistory(games) {
  const teams = new Map(), personal = new Map();
  for (const game of games.toSorted((a, b) => kickoff(a.source) - kickoff(b.source))) {
    for (const side of ['home', 'away']) {
      const team = game[side], offense = game.teams[side], defense = game.teams[side === 'home' ? 'away' : 'home'];
      const sample = { date: game.source.gameday, team, offense, defense, positions: game.positions[side] };
      if (!teams.has(team)) teams.set(team, []);
      teams.get(team).push(sample);
      for (const id of offense.players.keys()) {
        if (!personal.has(id)) personal.set(id, []);
        personal.get(id).push(sample);
      }
    }
  }
  return (source, forecastAt, rosters, market = null, neutral = source.location !== 'Home') => {
    const cutoff = [source.gameday, easternDate(Date.parse(forecastAt))].sort()[0];
    // Same-day games are excluded so overlapping games cannot leak into a prediction.
    const prior = samples => (samples ?? []).filter(sample => sample.date < cutoff && sample.date >= `${Number(source.season) - 1}-08-01`);
    const sides = {};
    for (const side of ['home', 'away']) {
      const abbr = firstTDTeam(source[`${side}_team`]), samples = prior(teams.get(abbr)).slice(-10);
      if (samples.length < 4) return null;
      const own = samples.map(sample => sample.offense);
      const inferred = rosters ? [] : [...new Set(own.slice(-5).flatMap(sample => [...sample.players.keys()]))].flatMap(id => {
        const latest = prior(personal.get(id)).at(-1), identity = latest?.positions?.get(id);
        return latest?.team === abbr && identity?.position ? [{ id, ...identity, depth: null }] : [];
      });
      const candidates = (rosters ? rosters.get(abbr) ?? [] : inferred).flatMap(candidate => {
        const sameTeam = own.some(sample => (sample.players.get(candidate.id)?.opportunities ?? 0) > 0);
        const appearances = sameTeam ? own : prior(personal.get(candidate.id)).slice(-10).map(sample => sample.offense);
        return assemblePlayer(candidate, appearances, own, sameTeam) ?? [];
      });
      sides[side] = { abbr, history: samples.at(-1).date, data: { games: samples.length, offense: features(own),
        defense: features(samples.map(sample => sample.defense)),
        players: candidates.sort((a, b) => b.features.usage10 - a.features.usage10 || a.id.localeCompare(b.id)).slice(0, 40) } };
    }
    const awayIDs = new Set(sides.away.data.players.map(player => player.id));
    sides.home.data.players = sides.home.data.players.filter(player => !awayIDs.has(player.id));
    return { eventId: source.espn, kickoff: new Date(kickoff(source)).toISOString(), home: sides.home.abbr, away: sides.away.abbr,
      forecastAt, historyThrough: [sides.home.history, sides.away.history].sort().at(-1), neutral, market, openingReceiver: null,
      teams: { home: sides.home.data, away: sides.away.data }, calibration: seedCalibration };
  };
}

function evaluated(rows, calibration) {
  let brier = 0, logLoss = 0, top3 = 0, top8 = 0;
  for (const { input, actual } of rows) {
    const result = firstTDDistribution({ ...input, calibration });
    const outcomes = new Map(result.players.map(player => [player.id, player.probability]));
    for (const [key, value] of Object.entries({ ...result.other, defense: result.defensive, special: result.specialTeams, none: result.noTD })) outcomes.set(key, value);
    const credited = actual?.type === 'offense' && result.players.some(player => player.team === input[actual.side] && player.id === actual.player);
    const target = actual?.type === 'offense' ? credited ? actual.player : actual.side : actual?.type ?? 'none';
    const ranked = credited ? result.players.findIndex(player => player.id === target) : -1;
    top3 += Number(ranked >= 0 && ranked < 3); top8 += Number(ranked >= 0 && ranked < 8);
    for (const [key, value] of outcomes) brier += (value - Number(key === target)) ** 2;
    logLoss -= Math.log(Math.max(1e-12, outcomes.get(target) ?? 0));
  }
  return { games: rows.length, brier: round(brier / rows.length), logLoss: round(logLoss / rows.length),
    top3: round(top3 / rows.length), top8: round(top8 / rows.length) };
}
export function validateFirstTD(games, lookup) {
  const groups = { train: [], calibrate: [], test: [] };
  for (const game of games) {
    const season = Number(game.source.season);
    if (season > 2025) continue;
    const input = lookup(game.source, new Date(kickoff(game.source) - 1000).toISOString());
    if (input) groups[season <= 2023 ? 'train' : season === 2024 ? 'calibrate' : 'test'].push({ input, actual: game.first });
  }
  const split = { train: groups.train.length, calibration: groups.calibrate.length, test: groups.test.length };
  if (Object.values(split).some(size => size < 150)) throw new Error(`Insufficient verified games in a chronological first-touchdown split: ${JSON.stringify(split)}.`);
  const totals = [1, 1, 1, 1];
  let missed = 1;
  for (const { input, actual } of groups.train) {
    totals[actual?.type === 'offense' ? 0 : actual?.type === 'defense' ? 1 : actual?.type === 'special' ? 2 : 3]++;
    if (actual?.type === 'offense' && !input.teams[actual.side].players.some(player => player.id === actual.player)) missed++;
  }
  const seed = { ...seedCalibration, priors: totals.map(total => total / sum(totals)), other: missed / (totals[0] + 1) };
  let best = Infinity, calibration = seed;
  for (const teamTemperature of [0.5, 0.7, 0.9, 1, 1.25, 1.5, 2, 2.5, 3]) {
    for (const playerTemperature of [0.5, 0.7, 0.9, 1, 1.25, 1.5, 2]) {
      const trial = { ...seed, teamTemperature, playerTemperature };
      const loss = evaluated(groups.calibrate, trial).logLoss;
      if (loss < best) { calibration = trial; best = loss; }
    }
  }
  return { calibration, heldOut: evaluated(groups.test, calibration), baseline: evaluated(groups.test, seed), split };
}

async function rosterFor(year, asOf, targetTeams) {
  const depth = new Map();
  const rows = await remoteCSV(`${release}/depth_charts/depth_charts_${year}.csv.gz`, ['dt', 'team', 'gsis_id', 'espn_id', 'pos_abb', 'pos_rank'], true);
  for await (const row of rows) {
    const date = Date.parse(row.dt), team = firstTDTeam(row.team), rank = num(row.pos_rank);
    if (!targetTeams.has(team) || !(date < asOf && date >= asOf - 8 * day) || !position(row.pos_abb) || !Number.isInteger(rank) || rank < 1 || rank > 10) continue;
    const key = `${team}:${row.gsis_id || row.espn_id}`, previous = depth.get(key);
    if (!previous || previous.date < date || previous.date === date && previous.rank > rank) depth.set(key, { date, rank });
  }
  const rosters = new Map(), affiliations = new Map();
  const entries = await remoteCSV(`${release}/rosters/roster_${year}.csv`, ['gsis_id', 'espn_id', 'team', 'full_name', 'position', 'status', 'status_description_abbr']);
  for await (const row of entries) {
    const pos = position(row.position), team = firstTDTeam(row.team);
    if (row.status !== 'ACT' || /^(IR|PUP|NFI|SUS|OUT)$/i.test(row.status_description_abbr) || !playerID(row.gsis_id) || !pos || !row.full_name) continue;
    if (!affiliations.has(row.gsis_id)) affiliations.set(row.gsis_id, new Set());
    affiliations.get(row.gsis_id).add(team);
    if (!targetTeams.has(team)) continue;
    if (!rosters.has(team)) rosters.set(team, new Map());
    rosters.get(team).set(row.gsis_id, { id: row.gsis_id, name: row.full_name, position: pos,
      depth: (depth.get(`${team}:${row.gsis_id}`) ?? depth.get(`${team}:${row.espn_id}`))?.rank ?? null });
  }
  return new Map([...rosters].map(([key, rows]) => [key, [...rows.values()].filter(player => affiliations.get(player.id).size === 1)]));
}
async function espnFixtures(upcoming) {
  const scopes = [...new Set(upcoming.map(row => `${row.season}:${phase(row)}:${phase(row) === 2 ? row.week : Number(row.week) - 18}`))];
  const verified = new Map();
  for (const scope of scopes) {
    const [season, type, week] = scope.split(':');
    const response = await download(`${espn}?dates=${season}&seasontype=${type}&week=${week}&limit=1000`);
    const data = await response.json();
    if (!Array.isArray(data.events)) throw new Error(`ESPN NFL week ${scope} did not return events.`);
    for (const event of data.events) {
      const competition = event.competitions?.[0], sides = competition?.competitors;
      if (!Array.isArray(sides) || competition.timeValid === false || event.status?.type?.state !== 'pre') continue;
      const home = firstTDTeam(sides.find(team => team.homeAway === 'home')?.team.abbreviation ?? '');
      const away = firstTDTeam(sides.find(team => team.homeAway === 'away')?.team.abbreviation ?? '');
      verified.set(event.id, { date: Date.parse(event.date), home, away });
    }
  }
  return verified;
}
async function previousInputs(source, backup) {
  let upstreamFailure;
  if (source) {
    try {
      const response = await fetch(source, { signal: AbortSignal.timeout(12000) });
      if (response.ok) return readFirstTDInputs(await response.json());
      if (response.status !== 404) throw new Error(`Previous first-touchdown archive returned HTTP ${response.status}.`);
    } catch (error) {
      console.error('Could not read the public first-touchdown archive.', error);
      upstreamFailure = error;
    }
  }
  if (backup) {
    try {
      const inputs = readFirstTDInputs(JSON.parse(await readFile(backup, 'utf8')));
      console.log(`Restored ${inputs.length} matchup inputs from the last verified backup.`);
      return inputs;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  if (upstreamFailure) throw upstreamFailure;
  return [];
}

async function main() {
  const args = new Map(process.argv.slice(2).map(arg => { const at = arg.indexOf('='); return at < 0 ? [arg, true] : [arg.slice(0, at), arg.slice(at + 1)]; }));
  const output = args.get('--output'), cache = args.get('--cache'), upstream = args.get('--previous'), backup = args.get('--backup');
  if (typeof cache !== 'string' || [output, upstream, backup].some(value => value !== undefined && typeof value !== 'string'))
    throw new Error('Provide --cache=PATH and optionally --output=PATH, --previous=URL, and --backup=PATH.');
  const previous = output ? await previousInputs(upstream, backup) : [];
  const write = async games => {
    if (!output) return;
    const payload = { version: firstTDVersion, games };
    readFirstTDInputs(payload);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(payload));
  };
  try {
    await mkdir(cache, { recursive: true });
    const schedules = new Map((await collect(await remoteCSV(scheduleURL, ['game_id', 'season', 'game_type', 'week', 'gameday', 'gametime', 'away_team',
      'home_team', 'away_score', 'home_score', 'location', 'espn', 'spread_line', 'total_line']))).map(row => [row.game_id, row]));
    const year = Number(easternDate(Date.now()).slice(0, 4));
    const season = Number(easternDate(Date.now()).slice(5, 7)) < 3 ? year - 1 : year;
    const years = [...new Set([...seasons, ...(output && season > seasons.at(-1) ? [season - 1, season] : [])])].sort();
    const history = [];
    for (const year of years) {
      const [playPath, rosterPath] = await Promise.all([
        localSource(year, cache, season, 'pbp', `play_by_play_${year}.csv.gz`),
        localSource(year, cache, season, 'weekly_rosters', `roster_weekly_${year}.csv.gz`),
      ]);
      const verified = await historyFrom(playPath, schedules, await historicalRoster(rosterPath));
      console.log(`${year}: ${verified.length} games matched the final score and verified play order.`);
      history.push(...verified);
    }
    const lookup = firstTDHistory(history), study = validateFirstTD(history, lookup);
    console.log(JSON.stringify({ kind: 'first-touchdown chronological validation', ...study }, null, 2));
    if (!output) return;
    const now = Date.now();
    const games = new Map(previous.filter(row => Date.parse(row.kickoff) > now - 36 * day).map(row => [row.eventId, row]));
    const upcoming = [...schedules.values()].filter(row => row.season === String(season) && phase(row) && /^\d{1,12}$/.test(row.espn)
      && num(row.away_score) === null && num(row.home_score) === null && kickoff(row) > now && kickoff(row) < now + 14 * day);
    const verified = await espnFixtures(upcoming);
    const roster = upcoming.length ? await rosterFor(season, now, new Set(upcoming.flatMap(row => [firstTDTeam(row.home_team), firstTDTeam(row.away_team)]))) : null;
    const capturedAt = Date.now(), forecastAt = new Date(capturedAt).toISOString();
    let updated = 0;
    for (const row of upcoming) {
      const event = verified.get(row.espn), stored = games.get(row.espn);
      if (kickoff(row) <= capturedAt || stored && Date.parse(stored.kickoff) <= capturedAt) continue;
      if (!event || event.date !== kickoff(row) || event.home !== firstTDTeam(row.home_team) || event.away !== firstTDTeam(row.away_team)) {
        console.error(`First touchdown: kickoff or matchup could not be verified for ${row.game_id}.`);
        continue;
      }
      const spread = num(row.spread_line), total = num(row.total_line);
      const market = spread !== null && total !== null && Math.abs(spread) < 40 && total > Math.abs(spread) && total < 100 ? { spread, total } : null;
      const input = lookup(row, forecastAt, roster, market);
      if (!input || input.teams.home.players.length + input.teams.away.players.length < 8) {
        console.error(`First touchdown: verified player evidence is incomplete for ${row.game_id}.`);
        continue;
      }
      games.set(row.espn, { ...input, calibration: study.calibration });
      updated++;
    }
    if (upcoming.length && !updated && !previous.length) throw new Error('No current NFL matchup had verified first-touchdown inputs.');
    await write([...games.values()].sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff)));
    console.log(`Published ${updated}/${upcoming.length} upcoming matchup inputs; previously captured pregame records retained.`);
  } catch (error) {
    if (!output || !previous.length) throw error;
    console.error('First-touchdown inputs could not refresh; retaining the verified previous archive.', error);
    await write(previous);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
