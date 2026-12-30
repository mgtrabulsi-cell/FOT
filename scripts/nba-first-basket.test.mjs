import assert from 'node:assert/strict';
import test from 'node:test';
import { basketHistory, collectBasketGame } from './nba-first-basket.mjs';
import { basketMarkets, calibratedFirstBasket, firstBasketReport, firstBasketVersion, openingTip,
  rawFirstBasket, readFirstBasketInputs, readFirstBasketReport } from '../supabase/functions/_shared/nbaFirstBasket.ts';
import { basketFixture } from './fixtures/nbaFirstBasket.ts';

const scope = { eventId: '401234567', homeTeamId: '1', awayTeamId: '2', kickoff: '2026-04-04T23:00:00Z' };
const capture = '2026-04-04T17:00:00Z';
const players = [1, 2].flatMap(team => Array.from({ length: 5 }, (_, i) => ({
  athlete_id: team * 10 + i, team_id: team, athlete_display_name: `Player ${team}${i}`, athlete_position_abbreviation: i === 0 ? 'C' : 'G',
  starter: true, did_not_play: false, assists: 2, offensive_rebounds: 1, field_goals_attempted: 4,
})));
const schedule = { game_id: scope.eventId, date: scope.kickoff, home_id: 1, away_id: 2, status_type_completed: true, home_score: 4, away_score: 3, season_type: 2 };
const play = (order_index, team_id, home_score, away_score, extra) => ({ order_index, period_number: 1, team_id, home_score, away_score, ...extra });
const shots = [
  play(0, 2, 0, 1, { is_free_throw: true, ft_kind: 'technical', is_technical: false, scoring_play: true, shooter_player_id: 21, clock_display_value: '12:00' }),
  play(1, 1, 0, 1, { is_jump_ball: true, jump_ball_winner_player_id: 10, jump_ball_loser_player_id: 20, jump_ball_recoverer_player_id: 11, clock_display_value: '12:00' }),
  play(2, 1, 0, 1, { is_field_goal: true, shooter_player_id: 10, shot_distance: 4, possession_number: 1, offense_team_id: 1 }),
  play(3, 1, 0, 1, { is_offensive_rebound: true, rebound_player_id: 11, possession_number: 1, offense_team_id: 1 }),
  play(4, 1, 2, 1, { is_field_goal: true, is_made_shot: true, is_putback: true, shot_family: 'layup', shot_distance: 2, shooter_player_id: 11, possession_number: 1, offense_team_id: 1 }),
  play(5, 2, 2, 1, { is_turnover: true, turnover_player_id: 20, possession_number: 2, offense_team_id: 2 }),
  play(6, 1, 2, 1, { is_free_throw: true, ft_trip_id: '13', shooter_player_id: 12, possession_number: 3, offense_team_id: 1 }),
  play(7, 1, 2, 1, { is_offensive_rebound: true, rebound_player_id: 11, possession_number: 3, offense_team_id: 1 }),
  play(8, 1, 4, 1, { is_field_goal: true, is_made_shot: true, shooter_player_id: 12, possession_number: 3, offense_team_id: 1 }),
  play(9, 2, 4, 3, { is_field_goal: true, is_made_shot: true, shooter_player_id: 22, possession_number: 4, offense_team_id: 2 }),
];

test('Opening plays verify the actual scoring order, the jumpers, and possession outcomes', () => {
  const game = collectBasketGame(schedule, players, shots, 2026);
  assert.deepEqual(game.first.points, { teamId: '2', scorer: '21' });
  assert.deepEqual(game.first.fieldGoal, { teamId: '1', scorer: '11' });
  assert.deepEqual(game.tip, { teamId: '1', winner: '10', loser: '20' });
  assert.equal(game.teams['2'].preTipPoints, 1);
  assert.equal(game.teams['2'].possessions.get(game.teams['2'].start).decision, 'turnover');
  const opening = game.teams['1'].possessions.get(game.teams['1'].start);
  assert.equal(opening.rebounds, 1);
  assert.equal(opening.putbacks, 1);
  assert.deepEqual(game.teams['1'].possessions.get(3).trips.get('13'), { scored: false, retained: true });
  assert.equal(game.teams['1'].players.get('10').firstShotMade, 0);
  assert.equal(collectBasketGame({ ...schedule, home_score: 6 }, players, shots, 2026), null);
  assert.equal(collectBasketGame(schedule, players, shots.toReversed(), 2026), null);
});

test('As-of historical forecasts cannot see later roster participation or plays on the target day', () => {
  const historical = [25, 26, 27, 28, 29, 30].map(day => collectBasketGame({
    ...schedule, game_id: String(400000000 + day), date: `2026-03-${day}T23:00:00Z`,
  }, players, shots, 2026));
  const sameDay = collectBasketGame({ ...schedule, game_id: '401999999', date: '2026-04-04T15:00:00Z' }, players, shots, 2026);
  const target = collectBasketGame(schedule, players, shots, 2026);
  const base = basketHistory(historical)(scope, capture);
  assert.ok(base);
  assert.deepEqual(basketHistory([...historical, sameDay, target])(scope, capture), base);
  assert.equal(base.teams.home.players.find(player => player.id === '10').starts, 6);
  assert.equal(base.teams.home.jumper.id, '10');
});

test('First points can favor a free-throw shooter; the field-goal market cannot award a free throw', () => {
  const input = basketFixture(scope, capture);
  for (const team of Object.values(input.teams)) {
    for (const key of ['opening', 'firstQuarter', 'openingDefense', 'quarterDefense'])
      Object.assign(team[key], { freeThrowTrip: .75, freeThrowScore: .95 });
  }
  input.teams.home.players[4].quarterFreeThrows = 18;
  const score = market => calibratedFirstBasket(input, rawFirstBasket(input, market), input.calibration[market]);
  const fieldGoal = score('fieldGoal'), points = score('points');
  const fgShooter = fieldGoal.players.find(player => player.id === '104');
  const pointsShooter = points.players.find(player => player.id === '104');
  assert.ok(fieldGoal.players.every(player => player.expectedMethod !== 'freeThrow'));
  assert.equal(pointsShooter.expectedMethod, 'freeThrow');
  assert.ok(pointsShooter.probability > fgShooter.probability * 2);
  const unalteredTip = openingTip(input);
  input.teams.home.players[4].quarterFreeThrows = 0;
  assert.equal(openingTip(input), unalteredTip);
});

test('The top eight retain their full-field probabilities and the archive rejects mismatched or post-tip captures', () => {
  const input = basketFixture(scope, capture);
  const reports = firstBasketReport(scope, readFirstBasketInputs({ version: firstBasketVersion, games: [input] }), Date.parse(scope.kickoff));
  assert.deepEqual(readFirstBasketReport({ version: firstBasketVersion, report: reports }, scope), reports);
  for (const market of basketMarkets) {
    const { players, other, noScore } = reports.markets[market];
    const full = calibratedFirstBasket(input, rawFirstBasket(input, market), input.calibration[market]);
    assert.equal(full.players.length, 20);
    assert.equal(players.length, 8);
    assert.deepEqual(players, full.players.slice(0, 8));
    assert.ok(other > .1);
    assert.ok(Math.abs(players.reduce((sum, player) => sum + player.probability, other + noScore) - 1) < 1e-10);
  }
  assert.equal(firstBasketReport({ ...scope, kickoff: '2026-04-05T23:00:00Z' }, [input]), null);
  assert.throws(() => readFirstBasketInputs({ version: firstBasketVersion, games: [{ ...input, capturedAt: scope.kickoff }] }), /could not be verified/);
  reports.markets.fieldGoal.players[0].expectedMethod = 'freeThrow';
  assert.throws(() => readFirstBasketReport({ version: firstBasketVersion, report: reports }, scope), /did not match/);
});
