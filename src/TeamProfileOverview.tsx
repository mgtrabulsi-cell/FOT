import { useEffect, useState } from 'react';
import { fetchTeamGameLog, teamSeasonLabel } from './services/teamGameLogs';
import type { TeamLogEntry, TeamLogLeague } from './services/teamGameLogs';
import { fetchTeamMarketRecords, fetchTeamScoringRanks, recentTeamGames, teamStraightRecord, teamVenueRecords } from './services/teamProfile';
import type { RecordCounts, TeamMarketRecords, TeamScoringRanks } from './services/teamProfile';
import type { Game } from './services/sportsData';

type Props = { league: TeamLogLeague; teamId: string; season: number; entries?: TeamLogEntry[]; online: boolean };
type RecentReport = { entries: TeamLogEntry[]; games: Game[]; market: TeamMarketRecords | null; earlierUnavailable: boolean };
const gamesCount = (record: RecordCounts) => record[0] + record[1] + record[2];
const recordLabel = (record?: RecordCounts) => record && gamesCount(record) ? record.join('-') : '—';
const rankLabel = (rank: TeamScoringRanks['offense'], size: number) => `${rank.tied ? 'T-' : '#'}${rank.rank} of ${size}`;

function ProfileStat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div><dt>{label}</dt><dd><strong>{value}</strong><small>{detail}</small></dd></div>;
}

export default function TeamProfileOverview({ league, teamId, season, entries, online }: Props) {
  const [recent, setRecent] = useState<RecentReport | null>(null);
  const [recentError, setRecentError] = useState('');
  const [ranks, setRanks] = useState<TeamScoringRanks | null>(null);
  const [rankError, setRankError] = useState('');
  const [recentRetry, setRecentRetry] = useState(0), [rankRetry, setRankRetry] = useState(0);

  useEffect(() => {
    if (!entries || !online) return;
    const source = entries, controller = new AbortController(), { signal } = controller;
    setRecentError('');
    void (async () => {
      let games = recentTeamGames(source, teamId, season), earlierUnavailable = false;
      if (games.length < 10 && season > 2002) {
        try {
          const earlier = await fetchTeamGameLog(league, teamId, season - 1, signal);
          games = recentTeamGames([...source, ...earlier], teamId, season);
        } catch (cause) {
          signal.throwIfAborted();
          console.warn('Earlier team games could not load', league, teamId, season - 1, cause);
          earlierUnavailable = true;
        }
      }
      signal.throwIfAborted();
      const report = { entries: source, games, market: null, earlierUnavailable };
      setRecent(report);
      const market = await fetchTeamMarketRecords(games, teamId, signal);
      if (!signal.aborted) setRecent({ ...report, market });
    })().catch((cause: unknown) => {
      if (!signal.aborted) {
        console.error('Team recent-game analysis failed', league, teamId, season, cause);
        setRecentError('Recent-game analysis could not load.');
      }
    });
    return () => controller.abort();
  }, [league, teamId, season, entries, online, recentRetry]);

  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    setRankError('');
    void fetchTeamScoringRanks(league, season, teamId, controller.signal).then(result => {
      if (!controller.signal.aborted) setRanks(result);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setRankError(cause instanceof Error ? cause.message : 'League scoring ranks could not load.');
    });
    return () => controller.abort();
  }, [league, teamId, season, online, rankRetry]);

  const report = recent?.entries === entries ? recent : null;
  const games = report?.games ?? recentTeamGames(entries ?? [], teamId, season);
  const earlier = games.some(game => game.seasonYear < season);
  const venues = teamVenueRecords(entries ?? [], teamId, season);
  const closingDetail = (record: RecordCounts | undefined, terms: string) => record && games.length
    ? `${terms}. ${gamesCount(record)} of ${games.length} graded.`
    : games.length ? online && !recentError ? 'Checking closing lines...' : 'Closing lines unavailable.' : 'No games to grade.';
  const rankStatus = rankError || !online ? 'League rank unavailable.' : 'Loading league rank...';
  const recentProblem = recentError || (report?.earlierUnavailable ? 'The prior season could not load.' : '');
  const marketProblem = !!report?.market?.failed;

  return <div className="team-profile-overview">
    <section aria-labelledby="team-recent-heading">
      <h3 id="team-recent-heading">Last 10 games</h3>
      <p className="team-profile-note">
        Completed games through the selected season, excluding preseason.
        {earlier && ` Includes ${teamSeasonLabel(league, season - 1)} games.`}
        {' Spread and total records use ESPN-reported closing lines only.'}
      </p>
      <dl className="team-profile-stats">
        <ProfileStat label="Straight-up record" value={recordLabel(teamStraightRecord(games, teamId))}
          detail={games.length ? `Wins-Losses-Ties. ${games.length} of 10 games.` : entries ? 'No completed games in the sample.' : 'Waiting for team games.'} />
        <ProfileStat label="Against the spread" value={recordLabel(report?.market?.spread)}
          detail={closingDetail(report?.market?.spread, 'Covers-Non-covers-Pushes')} />
        <ProfileStat label="Over / Under" value={recordLabel(report?.market?.total)}
          detail={closingDetail(report?.market?.total, 'Overs-Unders-Pushes')} />
      </dl>
      {!!entries && online && !report && !recentError && games.length < 10 && season > 2002
        && <p className="team-profile-note" role="status">Checking the prior season to complete the sample...</p>}
      {(recentProblem || marketProblem) && <p className="feed-warning" role="status">
        {recentProblem} {marketProblem && 'Some closing lines could not be verified and were not graded.'}
        {online && <> <button type="button" onClick={() => setRecentRetry(value => value + 1)}>Retry recent analysis</button></>}
      </p>}
    </section>
    <section aria-labelledby="team-season-heading">
      <h3 id="team-season-heading">{teamSeasonLabel(league, season)} regular season</h3>
      <p className="team-profile-note">Scoring ranks compare the full league. Home and away records exclude neutral-site games.</p>
      <dl className="team-profile-stats">
        <ProfileStat label="Scoring offense" value={ranks ? rankLabel(ranks.offense, ranks.leagueSize) : '—'}
          detail={ranks ? `${ranks.offense.average.toFixed(1)} points scored per game` : rankStatus} />
        <ProfileStat label="Scoring defense" value={ranks ? rankLabel(ranks.defense, ranks.leagueSize) : '—'}
          detail={ranks ? `${ranks.defense.average.toFixed(1)} points allowed per game` : rankStatus} />
        <ProfileStat label="Home record" value={recordLabel(venues.home)} detail={gamesCount(venues.home) ? 'Wins-Losses-Ties' : 'No completed home games shown.'} />
        <ProfileStat label="Away record" value={recordLabel(venues.away)} detail={gamesCount(venues.away) ? 'Wins-Losses-Ties' : 'No completed away games shown.'} />
      </dl>
      {rankError && <p className="feed-warning" role="status">{rankError} {online && <button type="button" onClick={() => setRankRetry(value => value + 1)}>Retry ranks</button>}</p>}
    </section>
  </div>;
}
