import { access, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asyncBufferFromFile, parquetMetadataAsync, parquetReadObjects } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { basketMarkets, basketZones, calibratedFirstBasket, firstBasketVersion, rawFirstBasket,
  readFirstBasketInputs } from '../supabase/functions/_shared/nbaFirstBasket.ts';

const release = 'https://github.com/sportsdataverse/sportsdataverse-data/releases/download';
const espn = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const day = 86_400_000;
const splitSeasons = [2024, 2025, 2026];
const liveCalibration = {
  fieldGoal: { team: 1.75, player: 1, other: 0.0072 },
  points: { team: 1.75, player: 1, other: 0.0064 },
};
const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', dateStyle: 'short' });
const total = values => values.reduce((a, b) => a + b, 0);
const mean = values => values.length ? total(values) / values.length : 0;
const number = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const round = value => Number(value.toFixed(5));
const id = value => /^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '';
const posterior = (made, trials, base, strength) => (made + base * strength) / (trials + strength);
const freshCount = () => ({ made: 0, total: 0 });
const zones = fn => Object.fromEntries(basketZones.map(zone => [zone, fn(zone)]));
const freshPossession = () => ({ shots: 0, makes: 0, rebounds: 0, putbacks: 0, decision: null, trips: new Map(), pendingMiss: false });
const freshStats = () => ({ firstShot: 0, firstShotMade: 0, fieldGoal: 0, points: 0, gameFieldGoal: 0, gamePoints: 0, opening: 0,
  q1Shots: 0, q1Free: 0, q1Drives: 0, q1Rebounds: 0, q1Putbacks: 0, rimLayups: 0, rimDunks: 0, zones: zones(freshCount) });
const playCols = ('game_id order_index period_number clock_display_value team_id offense_team_id possession_number home_score away_score score_value points_attempted scoring_play '
  + 'is_field_goal is_made_shot is_free_throw ft_trip_id ft_trip_kind ft_kind is_and_one is_turnover is_offensive_rebound is_deadball_rebound is_jump_ball '
  + 'jump_ball_winner_player_id jump_ball_loser_player_id jump_ball_recoverer_player_id '
  + 'shooter_player_id assist_player_id turnover_player_id rebound_player_id shot_distance shot_family coordinate_x_raw coordinate_y_raw is_driving is_putback is_putback_type').split(' ');
const scheduleCols = 'game_id date status_type_completed home_id away_id home_score away_score neutral_site season_type'.split(' ');
const playerCols = 'game_id team_id athlete_id athlete_display_name athlete_position_abbreviation starter did_not_play assists field_goals_attempted offensive_rebounds'.split(' ');

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`NBA source returned HTTP ${response.status}: ${url}`);
  return response;
}
async function source(cache, tag, file, immutable) {
  const path = immutable ? join(cache, file) : join(cache, 'current', file);
  if (immutable) {
    try { await access(path); return path; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, new Uint8Array(await (await download(`${release}/${tag}/${file}`)).arrayBuffer()));
  return path;
}
async function* parquet(path, columns) {
  const file = await asyncBufferFromFile(path), metadata = await parquetMetadataAsync(file);
  const keys = new Set(metadata.schema.map(field => field.name));
  if (columns.some(column => !keys.has(column))) throw new Error(`NBA archive missing columns: ${columns.filter(column => !keys.has(column)).join(', ')} (${path})`);
  let start = 0;
  for (const group of metadata.row_groups) {
    const end = start + Number(group.num_rows);
    yield* await parquetReadObjects({ file, metadata, compressors, columns, rowStart: start, rowEnd: end });
    start = end;
  }
}

function shotZone(play) {
  if (number(play.points_attempted) === 3 || number(play.score_value) === 3) return 'three';
  const distance = number(play.shot_distance), x = number(play.coordinate_x_raw), y = number(play.coordinate_y_raw);
  if (distance !== null && distance >= 0 && distance <= 4) return 'rim';
  if (x !== null && y !== null && x >= 0 && x <= 50 && y >= 0 && y <= 94) return Math.abs(x - 25) <= 8 && y <= 19 ? 'paint' : 'midrange';
  return distance !== null && distance >= 0 && distance <= 95 ? distance <= 10 ? 'paint' : 'midrange' : null;
}

export function collectBasketGame(source, box, plays, year) {
  const home = id(source.home_id), away = id(source.away_id);
  const teams = Object.fromEntries([home, away].map(team => [team, { players: new Map(), possessions: new Map(), zones: zones(freshCount),
    firstShot: null, first: { fieldGoal: null, points: null }, q1Points: 0, preTipPoints: 0, start: null }]));
  if (!home || !away || home === away || !source.status_type_completed || ![2, 3].includes(Number(source.season_type))
    || !Number.isInteger(year)
    || !Number.isFinite(Date.parse(source.date)) || number(source.home_score) === null || number(source.away_score) === null) return null;
  for (const row of box) {
    const playerId = id(row.athlete_id), team = teams[id(row.team_id)];
    if (!playerId || !team || !row.athlete_display_name || row.did_not_play) continue;
    team.players.set(playerId, { ...freshStats(), id: playerId, name: row.athlete_display_name, position: row.athlete_position_abbreviation,
      starter: row.starter === true, reb: number(row.offensive_rebounds) ?? 0, ast: number(row.assists) ?? 0, fga: number(row.field_goals_attempted) ?? 0 });
  }
  if (Object.values(teams).some(team => [...team.players.values()].filter(player => player.starter).length !== 5)) return null;
  const first = { fieldGoal: null, points: null }, sideOf = player => teams[home].players.has(player) ? home : teams[away].players.has(player) ? away : null;
  let tip = null, openingJumpSeen = false, lastOrder = -1, homeScore = 0, awayScore = 0, unverifiedFirstScore = false, pendingTrip;
  for (const play of plays) {
    const order = number(play.order_index);
    if (order === null || order <= lastOrder) return null;
    lastOrder = order;
    const h = number(play.home_score), a = number(play.away_score);
    const quarter = Number(play.period_number), teamId = id(play.team_id), team = teams[teamId];
    if (play.is_jump_ball && !openingJumpSeen && quarter === 1 && play.clock_display_value === '12:00') {
      openingJumpSeen = true;
      const winner = id(play.jump_ball_winner_player_id), loser = id(play.jump_ball_loser_player_id), receiver = id(play.jump_ball_recoverer_player_id);
      if (teams[sideOf(winner)]?.players.get(winner)?.starter && teams[sideOf(loser)]?.players.get(loser)?.starter
        && sideOf(winner) !== sideOf(loser) && sideOf(receiver) === sideOf(winner)
        && (!teamId || teamId === sideOf(winner))) tip = { winner, loser, teamId: sideOf(winner) };
    }
    const scorer = id(play.shooter_player_id), player = team?.players.get(scorer);
    const fg = play.is_field_goal === true && !play.is_free_throw, ft = play.is_free_throw === true;
    const technical = ft && (play.ft_kind === 'technical' || play.ft_trip_kind === 'technical');
    const possessionFT = ft && !technical && !play.is_and_one && play.ft_trip_kind !== 'and_one';
    const dh = h === null ? 0 : h - homeScore, da = a === null ? 0 : a - awayScore;
    const score = teamId === home && da === 0 ? dh : teamId === away && dh === 0 ? da : 0;
    const made = fg && play.is_made_shot === true && [2, 3].includes(score);
    const madeFT = ft && play.scoring_play === true && score === 1;
    if ((made || madeFT) && team) {
      const outcome = { teamId, scorer: player ? scorer : null };
      if (!first.points && technical && !openingJumpSeen && quarter === 1 && play.clock_display_value === '12:00') team.preTipPoints = 1;
      first.points ??= outcome;
      team.first.points ??= outcome;
      if (made) { first.fieldGoal ??= outcome; team.first.fieldGoal ??= outcome; }
    } else if ((!first.points && (dh > 0 || da > 0)) || (!first.fieldGoal && (dh >= 2 || da >= 2))) {
      unverifiedFirstScore = true;
    }
    homeScore = h ?? homeScore;
    awayScore = a ?? awayScore;
    if (!team) continue;
    if (fg) {
      const zone = shotZone(play);
      if (zone) {
        team.zones[zone].total++;
        if (made) team.zones[zone].made++;
        if (player) {
          player.zones[zone].total++;
          if (made) {
            player.zones[zone].made++;
            if (zone === 'rim' && play.shot_family === 'layup') player.rimLayups++;
            if (zone === 'rim' && play.shot_family === 'dunk') player.rimDunks++;
          }
        }
      }
      if (!team.firstShot) {
        team.firstShot = scorer || 'unknown';
        if (player) { player.firstShot = 1; player.firstShotMade = Number(made); }
      }
    }
    if (quarter !== 1) continue;
    if (made || madeFT) team.q1Points += score;
    if (player && fg) { player.q1Shots++; if (play.is_driving) player.q1Drives++; }
    if (player && ft) player.q1Free++;
    const rebounder = team.players.get(id(play.rebound_player_id));
    if (rebounder && play.is_offensive_rebound && !play.is_deadball_rebound) rebounder.q1Rebounds++;
    if (player && made && (play.is_putback || play.is_putback_type)) player.q1Putbacks++;
    const possessionId = number(play.possession_number);
    if (possessionId === null || id(play.offense_team_id) !== teamId
      || !(fg || possessionFT || play.is_turnover || play.is_offensive_rebound && !play.is_deadball_rebound)) continue;
    const trip = possessionFT ? String(play.ft_trip_id ?? possessionId) : null;
    if (pendingTrip && (trip !== pendingTrip.key || teamId !== pendingTrip.teamId)) {
      pendingTrip.sample.retained = pendingTrip.teamId === teamId;
      pendingTrip = undefined;
    }
    if (!team.possessions.has(possessionId)) team.possessions.set(possessionId, freshPossession());
    const possession = team.possessions.get(possessionId);
    if (fg) {
      possession.decision ??= 'fieldGoal';
      possession.shots++;
      possession.makes += Number(made);
      if (made && (play.is_putback || play.is_putback_type)) possession.putbacks++;
      possession.pendingMiss = !made;
    } else if (trip !== null) {
      possession.decision ??= 'freeThrow';
      const sample = possession.trips.get(trip) ?? { scored: false, retained: null };
      sample.scored ||= madeFT;
      possession.trips.set(trip, sample);
      pendingTrip = { key: trip, teamId, sample };
    } else if (play.is_turnover) {
      possession.decision ??= 'turnover';
    } else if (play.is_offensive_rebound && possession.pendingMiss) {
      possession.rebounds++;
      possession.pendingMiss = false;
    }
    if (team.start === null && possession.decision) team.start = possessionId;
    if (team.start === possessionId) {
      const participants = new Set([
        fg || ft ? scorer : '', fg ? id(play.assist_player_id) : '',
        play.is_turnover ? id(play.turnover_player_id) : '', play.is_offensive_rebound ? id(play.rebound_player_id) : '',
      ]);
      for (const participant of participants) {
        const involved = team.players.get(participant);
        if (involved) involved.opening++;
      }
    }
  }
  if (unverifiedFirstScore || !first.fieldGoal?.scorer || !first.points?.scorer || homeScore !== Number(source.home_score) || awayScore !== Number(source.away_score)
    || Object.values(teams).some(team => !team.firstShot || team.start === null)) return null;
  for (const team of Object.values(teams)) for (const market of basketMarkets) {
    const player = team.players.get(team.first[market]?.scorer);
    if (player) player[market] = 1;
  }
  teams[first.fieldGoal.teamId].players.get(first.fieldGoal.scorer).gameFieldGoal = 1;
  teams[first.points.teamId].players.get(first.points.scorer).gamePoints = 1;
  return { eventId: id(source.game_id), kickoff: new Date(source.date).toISOString(), date: eastern.format(new Date(source.date)), home, away,
    year, neutral: source.neutral_site === true, teams, first, tip };
}

async function historyFrom(schedulePath, boxPath, playPath, year) {
  const schedule = new Map(), boxes = new Map(), games = [];
  for await (const row of parquet(schedulePath, scheduleCols)) if (row.status_type_completed) schedule.set(id(row.game_id), row);
  for await (const row of parquet(boxPath, playerCols)) {
    const key = id(row.game_id);
    if (!boxes.has(key)) boxes.set(key, []);
    boxes.get(key).push(row);
  }
  let key = '', plays = [];
  const finished = new Set();
  const finish = () => {
    const source = schedule.get(key), box = boxes.get(key);
    if (!source || !box) return;
    const result = collectBasketGame(source, box, plays, year);
    if (result) games.push(result);
  };
  for await (const play of parquet(playPath, playCols)) {
    const next = id(play.game_id);
    if (key !== next) {
      finish();
      if (finished.has(next)) throw new Error(`NBA source rows are not grouped by game ID (${next}).`);
      finished.add(next);
      key = next;
      plays = [];
    }
    plays.push(play);
  }
  finish();
  return games;
}

function possessions(samples, opening, fallback) {
  const values = samples.flatMap(sample => opening ? [sample.possessions.get(sample.start)] : [...sample.possessions.values()]).filter(p => p?.decision);
  const aggregate = key => total(values.map(sample => sample[key]));
  const decisions = outcome => values.filter(sample => sample.decision === outcome).length;
  const shots = aggregate('shots'), makes = aggregate('makes'), trips = values.flatMap(sample => [...sample.trips.values()]);
  const resolvedTrips = trips.filter(trip => trip.retained !== null), emptyTrips = resolvedTrips.filter(trip => !trip.scored);
  const base = fallback ?? { turnover: 0.13, freeThrowTrip: 0.10, fieldGoal: 0.46, freeThrowScore: 0.81, offensiveRebound: 0.23,
    putbackShare: 0.25, freeThrowRetain: 0.10, emptyTripRetain: 0.20 };
  const shrink = (n, d, key) => round(posterior(n, d, base[key], opening ? 12 : 20));
  return { turnover: shrink(decisions('turnover'), values.length, 'turnover'), freeThrowTrip: shrink(decisions('freeThrow'), values.length, 'freeThrowTrip'),
    fieldGoal: shrink(makes, shots, 'fieldGoal'), freeThrowScore: shrink(trips.filter(trip => trip.scored).length, trips.length, 'freeThrowScore'),
    offensiveRebound: shrink(Math.min(shots - makes, aggregate('rebounds')), shots - makes, 'offensiveRebound'),
    putbackShare: shrink(Math.min(aggregate('putbacks'), aggregate('rebounds')), aggregate('rebounds'), 'putbackShare'),
    freeThrowRetain: shrink(resolvedTrips.filter(trip => trip.retained).length, resolvedTrips.length, 'freeThrowRetain'),
    emptyTripRetain: shrink(emptyTrips.filter(trip => trip.retained).length, emptyTrips.length, 'emptyTripRetain') };
}
const neutralAccuracy = { rim: 0.63, paint: 0.45, midrange: 0.42, three: 0.36 };
const zonePrior = { C: [0.57, 0.23, 0.13, 0.07], PF: [0.46, 0.19, 0.15, 0.20], SF: [0.32, 0.15, 0.18, 0.35],
  SG: [0.28, 0.13, 0.20, 0.39], PG: [0.34, 0.16, 0.19, 0.31] };
function playerRole(position, previous) {
  if (['C', 'PF', 'SF', 'SG', 'PG'].includes(position)) return { role: position, inferredRole: false };
  if (position === 'G') return { role: mean(previous.map(row => row.ast)) >= 3.8 ? 'PG' : 'SG', inferredRole: true };
  const shotMix = total(previous.map(row => row.fga));
  const inside = total(previous.map(row => row.zones.rim.total + row.zones.paint.total));
  return { role: mean(previous.map(row => row.reb)) >= 1.15 || (shotMix > 0 && inside / shotMix >= 0.60) ? 'PF' : 'SF', inferredRole: true };
}
function recentPlayer(candidate, previous, nowYear) {
  const starts = previous.filter(game => game.player.starter), sample = starts.length ? starts : previous;
  const thisSeason = sample.filter(game => game.year === nowYear);
  const all = sample.map(game => game.player);
  const [last5, last10, last20] = [5, 10, 20].map(size => sample.slice(-size).map(game => game.player));
  const regular = thisSeason.map(game => game.player);
  const blend = (key, base, cap) => {
    const average = (rows, prior, smoothing) => posterior(total(rows.map(row => row[key])), rows.length, prior, smoothing);
    const long = average(all, base, 12), season = average(regular, long, 10);
    return round(Math.min(cap, 0.35 * average(last5, season, 5) + 0.26 * average(last10, season, 8)
      + 0.22 * average(last20, season, 10) + 0.17 * season));
  };
  const { role, inferredRole } = playerRole(candidate.position, all.slice(-30));
  const sumField = key => total(all.map(player => player[key]));
  const attempts = total(basketZones.map(zone => total(all.map(player => player.zones[zone].total))));
  const probabilities = zones(zone => posterior(total(all.map(player => player.zones[zone].total)), attempts, zonePrior[role][basketZones.indexOf(zone)], 18));
  const rimMakes = total(all.map(player => player.zones.rim.made));
  const zoneAccuracy = zones(zone => round(posterior(total(all.map(row => row.zones[zone].made)),
    total(all.map(row => row.zones[zone].total)), neutralAccuracy[zone], 18)));
  const baseConversion = total(basketZones.map(zone => probabilities[zone] * zoneAccuracy[zone]));
  return { id: candidate.id, name: candidate.name, starts: starts.length, role, inferredRole,
    firstShot: starts.length ? round(mean(starts.map(game => game.player.firstShot))) : null,
    shotTrend: blend('firstShot', 0.15, 1), openingInvolvement: blend('opening', 0.22, 50),
    firstShotAccuracy: round(posterior(sumField('firstShotMade'), sumField('firstShot'), baseConversion, 20)),
    quarterAttempts: blend('q1Shots', 1.5, 50), quarterFreeThrows: blend('q1Free', 0.40, 50), drives: blend('q1Drives', 0.25, 50),
    offensiveRebounds: blend('q1Rebounds', 0.20, 50), putbacks: blend('q1Putbacks', 0.04, 50),
    teamFirstFieldGoals: blend('fieldGoal', 0.14, 1), teamFirstPoints: blend('points', 0.14, 1),
    gameFirstFieldGoals: blend('gameFieldGoal', 0.07, 1), gameFirstPoints: blend('gamePoints', 0.07, 1),
    zones: zones(zone => round(probabilities[zone])), accuracy: zoneAccuracy,
    layupShare: round(posterior(sumField('rimLayups'), rimMakes, 0.64, 15)),
    dunkShare: round(posterior(sumField('rimDunks'), rimMakes, 0.18, 15)) };
}

export const seedBasketCalibration = Object.fromEntries(basketMarkets.map(market => [market, { team: 1, player: 1, other: 0.05 }]));
export function basketHistory(history) {
  const byTeam = new Map(), byPlayer = new Map(), matchup = new Map(), jumps = new Map();
  for (const game of history.toSorted((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff))) {
    for (const [team, other] of [[game.home, game.away], [game.away, game.home]]) {
      if (!byTeam.has(team)) byTeam.set(team, []);
      byTeam.get(team).push({ game, own: game.teams[team], defense: game.teams[other] });
      for (const player of game.teams[team].players.values()) {
        if (!byPlayer.has(player.id)) byPlayer.set(player.id, []);
        byPlayer.get(player.id).push({ date: game.date, team, player, year: game.year });
      }
    }
    if (game.tip) {
      const key = [game.tip.winner, game.tip.loser].sort().join(':');
      if (!matchup.has(key)) matchup.set(key, []);
      matchup.get(key).push(game);
      for (const jumper of [game.tip.winner, game.tip.loser]) {
        if (!jumps.has(jumper)) jumps.set(jumper, []);
        jumps.get(jumper).push(game);
      }
    }
  }
  return (scope, capturedAt, availability, neutral = false) => {
    const date = eastern.format(new Date(scope.kickoff)), cutoff = [date, eastern.format(new Date(capturedAt))].sort()[0];
    const year = seasonFor(date), lower = `${year - 3}-10-01`;
    const prior = (samples, dateFor) => (samples ?? []).filter(sample => dateFor(sample) < cutoff && dateFor(sample) >= lower);
    const side = (teamId, isHome) => {
      const samples = prior(byTeam.get(teamId), row => row.game.date).slice(-34);
      const latest = samples.slice(-15);
      if (samples.length < 4) return null;
      const inferred = new Map(latest.flatMap(row => [...row.own.players]));
      const eligible = availability ? availability[teamId]?.players : [...inferred.values()].filter(player => prior(byPlayer.get(player.id), row => row.date).at(-1)?.team === teamId);
      if (!eligible?.length || eligible.length > 30) return null;
      const starters = availability?.[teamId]?.starters;
      const players = eligible.map(candidate => {
        const history = prior(byPlayer.get(candidate.id), row => row.date), last = latest.slice(-8);
        const starts = last.reduce((count, row, index) => count + (row.own.players.get(candidate.id)?.starter ? index + 1 : 0), 0);
        const evidence = recentPlayer(candidate, history, year);
        const weight = starters ? starters.has(candidate.id) ? 1 : 0.035
          : (0.05 + 0.95 * starts / (last.length * (last.length + 1) / 2)) * (candidate.availability ?? 1);
        return { ...evidence, startWeight: round(weight), lineup: starters?.has(candidate.id) ? 'Confirmed' : 'Eligible' };
      }).sort((a, b) => b.startWeight - a.startWeight || b.shotTrend - a.shotTrend || a.id.localeCompare(b.id));
      if (!starters) for (const player of players.slice(0, 5)) if (player.startWeight >= 0.27) player.lineup = 'Expected';
      const gamesWithTip = samples.filter(sample => sample.game.tip);
      const record = rows => ({ made: rows.filter(row => row.game.tip.teamId === teamId).length, total: rows.length });
      const possibleJumpers = players.filter(player => player.lineup !== 'Eligible').map(player => {
        const rounds = prior(jumps.get(player.id), game => game.date), recent = rounds.filter(game => game.date >= latest[0].game.date);
        return { id: player.id, name: player.name, record: { made: rounds.filter(game => game.tip.winner === player.id).length, total: rounds.length },
          priority: recent.length * player.startWeight };
      }).filter(player => player.priority > 0).sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));
      const jumper = possibleJumpers.length ? { id: possibleJumpers[0].id, name: possibleJumpers[0].name, record: possibleJumpers[0].record } : null;
      const own = latest.map(r => r.own), defense = latest.map(r => r.defense);
      const q1 = possessions(own, false), q1Def = possessions(defense, false);
      const afterTip = Object.fromEntries(basketMarkets.map(market => {
        const observed = won => {
          const eligible = gamesWithTip.filter(row => (row.game.tip.teamId === teamId) === won);
          return { made: eligible.filter(row => row.game.first[market].teamId === teamId).length, total: eligible.length };
        };
        return [market, { won: observed(true), lost: observed(false) }];
      }));
      return { through: latest.at(-1).game.date, team: { games: samples.length, tip: record(gamesWithTip), splitTip: record(gamesWithTip.filter(row => !neutral && !row.game.neutral && (row.game.home === teamId) === isHome)),
        jumper, opening: possessions(own, true, q1), firstQuarter: q1, openingDefense: possessions(defense, true, q1Def), quarterDefense: q1Def,
        homeAdvantage: isHome && !neutral, preTipPoints: { made: total(samples.map(sample => sample.own.preTipPoints)), total: samples.length },
        openingEfficiency: round(mean(own.map(sample => { const p = sample.possessions.get(sample.start); return (p?.makes || [...p?.trips.values() ?? []].some(trip => trip.scored)) ? 1 : 0; }))),
        quarterEfficiency: round(Math.min(1, total(own.map(sample => sample.q1Points)) / (2.25 * total(own.map(sample => sample.possessions.size))))),
        allowedAccuracy: zones(zone => round(posterior(total(defense.map(sample => sample.zones[zone].made)), total(defense.map(sample => sample.zones[zone].total)), neutralAccuracy[zone], 25))),
        afterTip, players } };
    };
    const home = side(scope.homeTeamId, true), away = side(scope.awayTeamId, false);
    if (!home || !away) return null;
    const duplicate = new Set(away.team.players.map(player => player.id));
    if (home.team.players.some(player => duplicate.has(player.id))) return null;
    const headToHead = home.team.jumper && away.team.jumper
      ? prior(matchup.get([home.team.jumper.id, away.team.jumper.id].sort().join(':')), game => game.date) : [];
    return { ...scope, capturedAt, through: [home.through, away.through].sort().at(-1), calibration: seedBasketCalibration,
      tipMatchup: { made: headToHead.filter(game => game.tip.winner === home.team.jumper?.id).length, total: headToHead.length },
      teams: { home: home.team, away: away.team } };
  };
}

const seasonFor = date => Number(date.slice(0, 4)) + (Number(date.slice(5, 7)) >= 9 ? 1 : 0);
const forecastScope = game => ({ eventId: game.eventId, kickoff: game.kickoff, homeTeamId: game.home, awayTeamId: game.away });
function evaluate(rows, calibration, summarize) {
  const hit = [0, 0, 0, 0], ranks = [1, 3, 5, 8];
  const bins = bounds => bounds.slice(1).map((max, index) => ({ min: bounds[index], max, count: 0, estimates: 0, hits: 0 }));
  const topBins = bins([0, 0.10, 0.15, 0.20, 1]), allBins = bins([0, 0.025, 0.05, 0.10, 0.15, 0.20, 1]);
  function record(bins, probability, hit) {
    const bin = bins.find(bin => probability >= bin.min && (probability < bin.max || bin.max === 1));
    if (bin) { bin.count++; bin.estimates += probability; bin.hits += Number(hit); }
  }
  const calibrationTable = bins => bins.filter(bin => bin.count).map(({ min, max, hits, estimates, count }) => ({
    min, max, count, meanForecast: round(estimates / count), observed: round(hits / count),
  }));
  let logLoss = 0, brier = 0;
  for (const { input, raw, actual } of rows) {
    const forecast = calibratedFirstBasket(input, raw, calibration);
    const found = forecast.players.findIndex(player => player.id === actual.scorer && player.teamId === actual.teamId);
    const otherSide = actual.teamId === input.homeTeamId ? 0 : 1;
    logLoss -= Math.log(Math.max(1e-12, found < 0 ? forecast.others[otherSide] : forecast.players[found].probability));
    if (!summarize) continue;
    brier += total(forecast.players.map((player, index) => (player.probability - Number(index === found)) ** 2))
      + total(forecast.others.map((probability, side) => (probability - Number(found < 0 && side === otherSide)) ** 2)) + forecast.noScore ** 2;
    ranks.forEach((rank, index) => { if (found >= 0 && found < rank) hit[index]++; });
    if (forecast.players.length) record(topBins, forecast.players[0].probability, found === 0);
    forecast.players.forEach((player, index) => record(allBins, player.probability, found === index));
  }
  return { games: rows.length, logLoss: round(logLoss / rows.length), brier: round(brier / rows.length),
    hitRates: Object.fromEntries(ranks.map((rank, index) => [`top${rank}`, round(hit[index] / rows.length)])),
    topCandidateCalibration: calibrationTable(topBins), allCandidateCalibration: calibrationTable(allBins) };
}

function backtest(history, lookup) {
  const splits = splitSeasons.map(year => history.filter(game => game.year === year).flatMap(game => {
    const input = lookup(forecastScope(game), new Date(Date.parse(game.kickoff) - 1000).toISOString(), undefined, game.neutral);
    return input ? [{ input, actual: game.first }] : [];
  }));
  if (splits.some(split => split.length < 600)) throw new Error(`Not enough verified NBA games in the chronological split (${splits.map(split => split.length).join(', ')}).`);
  const [training, validate, test] = splits;
  const calibration = {}, heldOut = {}, baseline = {};
  for (const market of basketMarkets) {
    const other = (1 + training.filter(({ input, actual }) => {
      const { teamId, scorer } = actual[market];
      return !input.teams[teamId === input.homeTeamId ? 'home' : 'away'].players.some(player => player.id === scorer);
    }).length) / (training.length + 2);
    const snapshot = group => group.map(({ input, actual }) => ({ input, actual: actual[market], raw: rawFirstBasket(input, market) }));
    const settings = { team: 1, player: 1, other }, samples = snapshot(validate), heldOutSamples = snapshot(test);
    let best = Infinity;
    for (const team of [0.6, 0.85, 1, 1.3, 1.75, 2.5, 4]) for (const player of [0.6, 0.85, 1, 1.3, 1.75, 2.5]) {
      const trial = { team, player, other }, loss = evaluate(samples, trial, false).logLoss;
      if (loss < best) { best = loss; calibration[market] = trial; }
    }
    heldOut[market] = evaluate(heldOutSamples, calibration[market], true);
    baseline[market] = evaluate(heldOutSamples, settings, true);
  }
  return { seasons: splitSeasons, split: splits.map(split => split.length), calibration, heldOut, baseline };
}

const mapLimit = async (rows, limit, task) => {
  for (let at = 0; at < rows.length; at += limit) await Promise.all(rows.slice(at, at + limit).map(task));
};
async function availabilityFor(scope, rosters) {
  const payload = await (await download(`${espn}/summary?event=${scope.eventId}`)).json();
  const game = payload.header?.competitions?.[0];
  const team = side => id(game?.competitors?.find(row => row.homeAway === side)?.id);
  if (String(game?.id) !== scope.eventId || game.status?.type?.state !== 'pre' || game.timeValid === false
    || Date.parse(game.date) !== Date.parse(scope.kickoff) || team('home') !== scope.homeTeamId || team('away') !== scope.awayTeamId)
    throw new Error('Pregame summary no longer matches the scheduled NBA game.');
  return Object.fromEntries([scope.homeTeamId, scope.awayTeamId].map(teamId => {
    const entries = rosters.get(teamId);
    if (!entries) return [teamId, null];
    const box = payload.boxscore?.players?.find(block => id(block.team?.id) === teamId)?.statistics?.find(group => Array.isArray(group.athletes));
    const names = box?.athletes.filter(player => player.starter === true && player.didNotPlay !== true).map(player => id(player.athlete?.id)) ?? [];
    const starters = names.length === 5 && new Set(names).size === 5 && names.every(name => entries.some(p => p.id === name)) ? new Set(names) : null;
    const injured = new Map((payload.injuries?.find(group => id(group.team?.id) === teamId)?.injuries ?? [])
      .map(row => [id(row.athlete?.id), String(row.status ?? '').trim().toLowerCase()]));
    const players = entries.flatMap(player => {
      const status = injured.get(player.id);
      return /^(out|suspended|inactive)$/.test(status) && !starters?.has(player.id) ? []
        : [{ ...player, availability: status === 'doubtful' ? 0.25 : status === 'questionable' || status === 'day-to-day' ? 0.65 : 1 }];
    });
    return [teamId, { players, starters }];
  }));
}

async function upcomingGames(lookup, calibration) {
  const now = Date.now(), easternMidnight = Date.parse(eastern.format(now));
  const dates = Array.from({ length: 4 }, (_, offset) => new Date(easternMidnight + offset * day).toISOString().slice(0, 10).replaceAll('-', ''));
  const days = await Promise.all(dates.map(async date => {
    const scoreboard = await (await download(`${espn}/scoreboard?dates=${date}&limit=100`)).json();
    if (!Array.isArray(scoreboard.events)) throw new Error(`ESPN returned an invalid NBA schedule for ${date}.`);
    return scoreboard.events;
  }));
  const events = [...new Map(days.flat().flatMap(event => {
    const current = event.competitions?.[0];
    const team = side => id(current?.competitors?.find(row => row.homeAway === side)?.id);
    const eventId = id(event.id), time = Date.parse(event.date), homeTeamId = team('home'), awayTeamId = team('away');
    return eventId && homeTeamId && awayTeamId && time > now && time < now + 3 * day
      && current?.timeValid !== false && current?.status?.type?.state === 'pre'
      ? [[eventId, { eventId, kickoff: new Date(time).toISOString(), homeTeamId, awayTeamId, neutral: current.neutralSite === true }]] : [];
  })).values()];
  const rosters = new Map();
  await mapLimit([...new Set(events.flatMap(scope => [scope.homeTeamId, scope.awayTeamId]))], 4, async teamId => {
    try {
      const payload = await (await download(`${espn}/teams/${teamId}/roster`)).json();
      if (!Array.isArray(payload.athletes) || id(payload.team?.id) !== teamId) throw new Error('Roster did not match the requested team.');
      rosters.set(teamId, payload.athletes.filter(player => player.status?.type === 'active' && id(player.id) && player.fullName)
        .map(row => ({ id: id(row.id), name: row.fullName, position: row.position?.abbreviation })));
    } catch (error) { console.error(`First basket: NBA team ${teamId} roster could not refresh.`, error); }
  });
  const saved = new Map();
  await mapLimit(events, 4, async ({ neutral, ...scope }) => {
    try {
      const candidates = await availabilityFor(scope, rosters);
      const now = Date.now();
      if (now >= Date.parse(scope.kickoff)) return;
      const forecast = lookup(scope, new Date(now).toISOString(), candidates, neutral);
      if (!forecast || forecast.teams.home.players.length + forecast.teams.away.players.length < 8)
        throw new Error('Not enough verified NBA roster or historical possession evidence.');
      const [verified] = readFirstBasketInputs({ version: firstBasketVersion, games: [{ ...forecast, calibration }] });
      saved.set(scope.eventId, verified);
    } catch (error) { console.error(`First basket: matchup ${scope.eventId} could not refresh.`, error); }
  });
  if (events.length && !saved.size) throw new Error('No current NBA matchup could produce a verified first-basket forecast.');
  console.log(`Refreshed ${saved.size}/${events.length} scheduled NBA matchup inputs.`);
  return [...saved.values()].sort((a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff));
}

async function main() {
  const opts = Object.fromEntries(process.argv.slice(2).map(argument => {
    const divider = argument.indexOf('=');
    return [argument.slice(0, divider), argument.slice(divider + 1)];
  }));
  const cache = opts['--cache'], output = opts['--output'];
  if (!cache) throw new Error('Provide --cache=PATH and, to emit a forecast, --output=PATH.');
  await mkdir(cache, { recursive: true });
  const currentSeason = seasonFor(eastern.format(Date.now()));
  const years = output ? [currentSeason - 2, currentSeason - 1, currentSeason] : splitSeasons;
  const history = [];
  for (const year of years) {
    const paths = await Promise.all([
      source(cache, 'espn_nba_schedules', `nba_schedule_${year}.parquet`, year < currentSeason),
      source(cache, 'espn_nba_player_boxscores', `player_box_${year}.parquet`, year < currentSeason),
      source(cache, 'espn_nba_pbp', `play_by_play_${year}.parquet`, year < currentSeason),
    ]);
    const games = await historyFrom(...paths, year);
    console.log(`${year}: ${games.length} NBA games passed starter, scoring sequence and final-score checks (${games.filter(game => game.tip).length} verified opening tips).`);
    history.push(...games);
  }
  const lookup = basketHistory(history);
  if (output) {
    const games = await upcomingGames(lookup, liveCalibration);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify({ version: firstBasketVersion, games }));
  } else {
    const study = backtest(history, lookup);
    console.log(JSON.stringify({ kind: 'NBA first-basket chronological validation', ...study }, null, 2));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
