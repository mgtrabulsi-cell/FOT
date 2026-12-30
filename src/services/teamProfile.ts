import { defensiveStandings } from '../../supabase/functions/_shared/gamewaireSources.ts';
import { fetchClosingGameSummary, readClosingGameLines } from './closingGameLines.ts';
import { teamLogResult } from './teamGameLogs.ts';
import type { TeamLogEntry, TeamLogLeague } from './teamGameLogs.ts';
import type { Game } from './sportsData.ts';

export type RecordCounts = [positive: number, negative: number, even: number];
export type TeamMarketRecords = { spread: RecordCounts; total: RecordCounts; failed: number };
type ScoringRank = { rank: number; tied: boolean; average: number };
export type TeamScoringRanks = { offense: ScoringRank; defense: ScoringRank; leagueSize: number };

export function recentTeamGames(entries: TeamLogEntry[], teamId: string, season: number): Game[] {
  const eligible = entries.filter(({ game, seasonType }) => seasonType !== 1 && game.status === 'FINAL'
    && (game.seasonYear === season || game.seasonYear === season - 1)
    && (game.home.id === teamId || game.away.id === teamId));
  return [...new Map(eligible.map(({ game }) => [game.eventId, game])).values()]
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date)).slice(0, 10);
}

export function teamStraightRecord(games: Game[], teamId: string): RecordCounts {
  const record: RecordCounts = [0, 0, 0];
  for (const game of games) {
    const result = teamLogResult(game, teamId);
    record[result === 'W' ? 0 : result === 'L' ? 1 : 2]++;
  }
  return record;
}

export function teamVenueRecords(entries: TeamLogEntry[], teamId: string, season: number) {
  const regular = entries.filter(({ game, seasonType }) => seasonType === 2 && game.status === 'FINAL'
    && game.seasonYear === season && !game.neutralSite).map(({ game }) => game);
  return {
    home: teamStraightRecord(regular.filter(game => game.home.id === teamId), teamId),
    away: teamStraightRecord(regular.filter(game => game.away.id === teamId), teamId),
  };
}

type GameLines = NonNullable<ReturnType<typeof readClosingGameLines>>;
const closingCache = new Map<string, GameLines>();
export async function fetchTeamMarketRecords(games: Game[], teamId: string, signal: AbortSignal): Promise<TeamMarketRecords> {
  const records: TeamMarketRecords = { spread: [0, 0, 0], total: [0, 0, 0], failed: 0 };
  const add = (record: RecordCounts, delta: number) => { record[Math.abs(delta) < 1e-9 ? 2 : delta > 0 ? 0 : 1]++; };
  for (let offset = 0; offset < games.length; offset += 4) {
    signal.throwIfAborted();
    await Promise.all(games.slice(offset, offset + 4).map(async game => {
      const key = `${game.feedPath}:${game.eventId}:${game.date}:${game.home.id}:${game.away.id}`;
      let lines: GameLines | null;
      try {
        lines = closingCache.get(key) ?? readClosingGameLines(await fetchClosingGameSummary(game,
          AbortSignal.any([signal, AbortSignal.timeout(10_000)])), game);
      } catch (cause) {
        signal.throwIfAborted();
        console.warn('Could not verify team-profile closing lines', game.id, cause);
        records.failed++;
        return;
      }
      signal.throwIfAborted();
      if (!lines) return;
      if (lines.spreadError || lines.totalError) {
        console.warn('Invalid team-profile closing lines', game.id, lines.spreadError || lines.totalError);
        records.failed++;
      }
      if (lines.spread && lines.total !== null) closingCache.set(key, lines);
      const home = game.home.id === teamId;
      if (lines.spread) {
        const margin = home ? game.home.score - game.away.score : game.away.score - game.home.score;
        add(records.spread, margin + (home ? lines.spread.home : lines.spread.away));
      }
      if (lines.total !== null) add(records.total, game.home.score + game.away.score - lines.total);
    }));
  }
  return records;
}

export function readTeamScoringRanks(value: unknown, league: TeamLogLeague, season: number): Map<string, TeamScoringRanks> {
  const teams = [...defensiveStandings(value, league, season, new Date().toISOString()).values()];
  const results = new Map<string, TeamScoringRanks>();
  for (const team of teams) {
    if (!team.teamId || !/^\d+$/.test(team.teamId) || results.has(team.teamId))
      throw new Error('Scoring ranks require a distinct standings entry for each team.');
    results.set(team.teamId, {
      offense: {
        rank: 1 + teams.filter(other => other.pointsScored > team.pointsScored + 1e-8).length,
        tied: teams.filter(other => Math.abs(other.pointsScored - team.pointsScored) < 1e-8).length > 1,
        average: team.pointsScored,
      },
      defense: { rank: team.rank, tied: team.tied, average: team.pointsAllowed },
      leagueSize: team.leagueSize,
    });
  }
  return results;
}

const scoringCache = new Map<string, { expires: number; ranks: Map<string, TeamScoringRanks> }>();
export async function fetchTeamScoringRanks(league: TeamLogLeague, season: number, teamId: string, signal: AbortSignal) {
  const key = `${league}:${season}`;
  const saved = scoringCache.get(key);
  let ranks = saved && saved.expires > Date.now() ? saved.ranks : null;
  if (!ranks) {
    const path = league === 'NFL' ? 'football/nfl' : 'basketball/nba';
    const response = await fetch(`https://site.web.api.espn.com/apis/v2/sports/${path}/standings?season=${season}&type=0&level=2`,
      { signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) });
    if (!response.ok) throw new Error(`The league standings returned HTTP ${response.status}.`);
    ranks = readTeamScoringRanks(await response.json(), league, season);
    signal.throwIfAborted();
    scoringCache.set(key, { expires: Date.now() + 5 * 60_000, ranks });
  }
  const result = ranks.get(teamId);
  if (!result) throw new Error('This team is not in the selected season standings.');
  return result;
}
