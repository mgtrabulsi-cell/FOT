import assert from 'node:assert/strict';
import test from 'node:test';
import { firstTDDistribution, firstTDReports, firstTDVersion, playerFeatureNames, readFirstTDInputs,
  readFirstTDReports, readFirstTDScopes, teamFeatureNames } from '../supabase/functions/_shared/nflFirstTouchdown.ts';
import { firstTDHistory, seedCalibration, verifiedFirstTDGame } from './nfl-first-touchdown.mjs';

const rushID = '00-0000001', receiverID = '00-0000002', qbID = '00-0000003';
const source = { espn: '173', gameday: '2025-11-09', gametime: '13:00', season: '2025', game_type: 'REG',
  week: '10', location: 'Home', home_team: 'CIN', away_team: 'BAL', home_score: '0', away_score: '0' };
const rush = (values = {}) => ({ order_sequence: '11', play_id: '13', qtr: '1', play_type: 'run', posteam: 'CIN',
  rush_attempt: '1', rusher_player_id: rushID, fixed_drive: '1', yardline_100: '4', epa: '0.5',
  total_home_score: '0', total_away_score: '0', ...values });
const defensePossession = rush({ order_sequence: '20', play_id: '10', posteam: 'BAL', rusher_player_id: qbID });

test('First scores follow provider sequence and distinguish offensive, defensive, special teams, and no touchdown', () => {
  const first = rush({ play_type: 'pass', rush_attempt: '0', pass_attempt: '1', pass_touchdown: '1', passer_player_id: qbID,
    receiver_player_id: receiverID, touchdown: '1', td_team: 'CIN', total_home_score: '6' });
  const later = { ...defensePossession, total_home_score: '6' };
  const scored = verifiedFirstTDGame({ ...source, home_score: '6' }, [first, later]);
  assert.deepEqual(scored?.first, { type: 'offense', side: 'home', player: receiverID }, 'Passing TD goes to the receiver despite differing play IDs');
  assert.equal(verifiedFirstTDGame({ ...source, home_score: '6' }, [later, first]), null, 'Actual reversed sequence is not graded');
  assert.equal(verifiedFirstTDGame(source, [first, later]), null, 'A partial or mismatched final cannot enter the study');
  const returned = rush({ touchdown: '1', td_team: 'BAL', return_touchdown: '1', total_away_score: '6' });
  for (const [type, play] of [['defense', returned], ['special', { ...returned, play_type: 'punt' }]]) {
    const game = verifiedFirstTDGame({ ...source, away_score: '6' }, [play,
      rush({ order_sequence: '15', total_away_score: '6' }), { ...defensePossession, total_away_score: '6' }]);
    assert.deepEqual(game?.first, { type });
  }
  const game = verifiedFirstTDGame(source, [rush({ touchdown: '1', play_deleted: '1', td_team: 'CIN' }), rush(), defensePossession]);
  assert.equal(game?.first, null);
});

test('As-of history excludes later and overlapping games and uses the prior week roster for historical player roles', () => {
  const makeGame = (gameday, epa, homeId = rushID, pos = 'RB') => {
    const roster = new Map([
      ['CIN:10', new Map([[homeId, { name: 'Home Player', position: pos }]])],
      ['BAL:10', new Map([[qbID, { name: 'Away Player', position: 'QB' }]])],
    ]);
    return verifiedFirstTDGame({ ...source, gameday }, [rush({ rusher_player_id: homeId, epa }), defensePossession], roster);
  };
  const history = ['01', '02', '03', '04'].map(date => makeGame(`2025-11-${date}`, '0.50'));
  history.push(makeGame('2025-11-08', '40', receiverID, 'WR'), makeGame('2025-11-09', '40', rushID, 'TE'));
  const lookup = firstTDHistory(history);
  const prediction = lookup(source, '2025-11-08T23:59:00Z');
  assert.equal(prediction.historyThrough, '2025-11-04');
  assert.equal(prediction.teams.home.offense.epa15, 0.5);
  assert.deepEqual(prediction.teams.home.players.map(player => [player.id, player.position]), [[rushID, 'RB']]);
  assert.equal(lookup(source, '2025-11-09T17:59:59Z').historyThrough, '2025-11-08');
});

const player = (id, position = 'RB') => ({ id: `00-${String(id).padStart(7, '0')}`, name: `Player ${id}`, position, depth: 1,
  games: 8, sameTeam: true, goalShare: 0.3, redShare: 0.2, halfSnapShare: null,
  features: { ...Object.fromEntries(playerFeatureNames.map(feature => [feature, 0.5])), inside5: 1.5, targets10: 0.1 } });
const metrics = Object.fromEntries(teamFeatureNames.map(feature => [feature, null]));
const team = players => ({ games: 10, offense: { ...metrics }, defense: { ...metrics }, players });
const input = { eventId: '173', kickoff: '2025-11-09T18:00:00Z', home: 'CIN', away: 'BAL',
  forecastAt: '2025-11-08T18:00:00Z', historyThrough: '2025-11-02', neutral: true, market: null, openingReceiver: null,
  calibration: seedCalibration, teams: {
    home: team([player(1), player(2, 'WR'), player(3, 'QB'), player(4, 'TE'), player(5, 'WR')]),
    away: team([player(6), player(7, 'WR'), player(8, 'QB'), player(9, 'TE'), player(10, 'WR')]),
  } };

test('The two-stage model responds to team and positional matchup evidence without assigning all probability to eight players', () => {
  const base = firstTDDistribution(input);
  const adjusted = structuredClone(input);
  adjusted.market = { spread: 10, total: 45 };
  adjusted.teams.away.defense.RB = 1.8;
  const favorable = firstTDDistribution(adjusted);
  assert.ok(favorable.home > base.home);
  const conditional = model => model.players.find(entry => entry.id === rushID).probability / model.home;
  assert.ok(conditional(favorable) > conditional(base));
  const total = favorable.players.reduce((sum, player) => sum + player.probability, 0)
    + favorable.defensive + favorable.specialTeams + favorable.noTD + favorable.other.home + favorable.other.away;
  assert.ok(Math.abs(total - 1) < 1e-10);
  const scope = readFirstTDScopes([{ eventId: '173', kickoff: '2025-11-09T18:00Z', home: 'CIN', away: 'BAL' }]);
  const reports = firstTDReports(scope, readFirstTDInputs({ version: firstTDVersion, games: [adjusted] }));
  assert.equal(reports[0].players.length, 8);
  assert.deepEqual(reports[0].players, favorable.players.slice(0, 8));
  assert.ok(reports[0].otherOffense > favorable.other.home + favorable.other.away);
  assert.deepEqual(readFirstTDReports({ version: firstTDVersion, reports }, scope), reports);
  const reversed = { ...reports[0], players: [...reports[0].players].reverse() };
  assert.throws(() => readFirstTDReports({ version: firstTDVersion, reports: [reversed] }, scope), /Invalid player evidence/);
});

test('Feed validation rejects unverifiable forecasts and serves only the requested kickoff and matchup', () => {
  const envelope = games => ({ version: firstTDVersion, games });
  const { eventId, kickoff, home, away } = input, scope = { eventId, kickoff, home, away };
  assert.throws(() => readFirstTDInputs(envelope([{ ...input, forecastAt: input.kickoff }])), /could not be verified/);
  assert.throws(() => readFirstTDInputs(envelope([input, input])), /could not be verified/);
  assert.throws(() => readFirstTDScopes([scope, scope]), /duplicate/);
  assert.deepEqual(firstTDReports([{ ...scope, away: 'BUF' }], [input]), []);
  assert.deepEqual(firstTDReports([{ ...scope, kickoff: '2025-11-09T21:00Z' }], [input]), []);
  assert.deepEqual(firstTDReports([scope], [input], Date.parse(input.forecastAt) - 1), []);
  assert.equal(firstTDReports([scope], [input], Date.parse(kickoff) + 3600000).length, 1, 'A verified pregame capture remains available after kickoff');
});
