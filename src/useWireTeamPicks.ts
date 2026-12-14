import { useEffect, useMemo, useState } from 'react';
import { engineRequest } from './services/gamewaire';
import type { Sport } from './services/gamewaire';
import type { Game } from './services/sportsData';
import { matchWirePicks, wireAnalysisNotice } from './services/wireTeamPicks';
import type { WireAnalysisCoverage, WireTeamPick } from './services/wireTeamPicks';
import { subscribeForegroundRefresh } from './services/foregroundRefresh';
import { subscribePickOrderRefresh } from './services/gamewaireOrderRefresh';
import { useBoardSimulations, useNFLBoardSimulations } from './useNFLBoardSimulations';
import { loadNBASimulation, readSavedNBASimulation } from './services/nbaSimulation';
import { projectedNBAScore } from '../supabase/functions/_shared/nbaSimulation';
import { projectedSimulationScore, selectedSimulationScenario } from '../supabase/functions/_shared/nflSimulation';
import { wireMoneylineMatchesScore } from './services/wireTeamPicks';

export function useWireTeamPicks(games: Game[], sport: Sport, userId?: string, enabled = true) {
  const [candidates, setCandidates] = useState<{ scope: string; picks: WireTeamPick[]; coverage: WireAnalysisCoverage }>({
    scope: '', picks: [], coverage: { analyzedGames: 0, upcomingAnalyzedGames: 0, pendingGames: 0, failedGames: 0 },
  });
  const [error, setError] = useState(''), [revision, setRevision] = useState(0);
  const ids = games.map(game => game.eventId).sort().join(',');
  const dates = games.map(game => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(game.date))).sort();
  const firstDate = dates[0], lastDate = dates[dates.length - 1];
  const scope = `${sport}:${userId ?? 'guest'}:${ids}:${firstDate}:${lastDate}`;
  useEffect(() => subscribeForegroundRefresh(() => setRevision(value => value + 1)), []);
  useEffect(() => subscribePickOrderRefresh(() => setRevision(value => value + 1)), []);
  useEffect(() => {
    setError('');
    if (!enabled || !userId || !ids) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12_000);
    const load = async () => {
      const result = await engineRequest<WireAnalysisCoverage & { picks: WireTeamPick[] }>({
        action: 'scoreboardPicks', sport, firstDate, lastDate,
      }, controller.signal);
      if (!Array.isArray(result.picks) || [result.analyzedGames, result.upcomingAnalyzedGames, result.pendingGames, result.failedGames].some(count => !Number.isInteger(count) || count < 0))
        throw new Error('Invalid matchup-score response');
      if (result.failedRefreshGames !== undefined && (!Number.isInteger(result.failedRefreshGames) || result.failedRefreshGames < 0))
        throw new Error('Invalid matchup-refresh response');
      if (!controller.signal.aborted) {
        setCandidates({ scope, picks: result.picks, coverage: result });
      }
    };
    let active = true;
    void load().catch((cause: unknown) => {
      if (active) setError(`GamewAIre picks could not refresh: ${controller.signal.aborted ? 'request timed out' : cause instanceof Error ? cause.message : 'source unavailable'}. Any visible picks are saved pregame selections, not live prices.`);
    }).finally(() => window.clearTimeout(timeout));
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && navigator.onLine) setRevision(value => value + 1);
    }, 60_000);
    return () => { active = false; controller.abort(); window.clearTimeout(timeout); window.clearInterval(timer); };
  }, [scope, ids, sport, userId, enabled, revision, firstDate, lastDate, games.length]);
  const matched = useMemo(() => matchWirePicks(games, enabled && userId && candidates.scope === scope ? candidates.picks : []), [games, candidates, scope, enabled, userId]);
  const moneylineGames = games.filter(game => [game.away, game.home].some(team => matched[`${game.eventId}:${team.id}`]?.market === 'h2h'));
  const nfl = useNFLBoardSimulations(moneylineGames, sport === 'NFL' && enabled && !!userId);
  const nba = useBoardSimulations(moneylineGames, sport === 'NBA' && enabled && !!userId, loadNBASimulation, readSavedNBASimulation);
  const badges = { ...matched };
  for (const game of moneylineGames) {
    const forecast = sport === 'NFL' ? nfl.simulations[game.eventId] : nba.simulations[game.eventId];
    let score: { away: number; home: number } | undefined;
    if (forecast?.status === 'ready' && Date.parse(forecast.kickoff) === Date.parse(game.date)) {
      if ('scenarios' in forecast) {
        const scenario = selectedSimulationScenario(forecast);
        if (scenario?.away?.id === game.away.id && scenario.home?.id === game.home.id)
          score = projectedSimulationScore(scenario) ?? undefined;
      } else if (forecast.awayTeamId === game.away.id && forecast.homeTeamId === game.home.id && forecast.away && forecast.home) {
        const projected = projectedNBAScore(forecast);
        if (projected) score = projected;
      }
    }
    for (const team of [game.away, game.home]) {
      const key = `${game.eventId}:${team.id}`;
      if (badges[key]?.market === 'h2h' && !wireMoneylineMatchesScore(team.id === game.away.id, score)) delete badges[key];
    }
  }
  const notice = enabled && userId && candidates.scope === scope ? wireAnalysisNotice(candidates.coverage, games) : '';
  return { badges, error, notice };
}
