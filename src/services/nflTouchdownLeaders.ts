import { selectedSimulationScenario, type NFLGameSimulation } from '../../supabase/functions/_shared/nflSimulation.ts';
import type { Game } from './sportsData';

export function nflTouchdownLeaders(games: Game[], forecasts: Record<string, NFLGameSimulation>, now: number) {
  const upcoming = games.filter(game => game.status === 'UPCOMING' && Date.parse(game.date) > now);
  let ready = 0, updated = 0;
  const candidates = upcoming.flatMap(game => {
    const forecast = forecasts[game.eventId];
    const timestamp = Date.parse(forecast?.forecastAt ?? '');
    if (forecast?.eventId !== game.eventId || !(timestamp <= now && timestamp < Date.parse(forecast.kickoff))) return [];
    const scenario = selectedSimulationScenario(forecast);
    if (scenario?.home?.id !== game.home.id || scenario?.away?.id !== game.away.id) return [];
    ready++;
    updated = Math.max(updated, timestamp);
    return [scenario.home, scenario.away].flatMap(team => team.players.flatMap(player => {
      const mean = (player.stats.rushingTouchdowns?.mean ?? 0) + (player.stats.receivingTouchdowns?.mean ?? 0);
      if (player.issue || !Number.isFinite(mean) || mean <= 0) return [];
      return [{ id: player.id, name: player.name, position: player.position, team: team.abbr,
        opponent: team.id === game.home.id ? `vs ${game.away.abbr}` : `@ ${game.home.abbr}`,
        probability: -Math.expm1(-mean) }];
    }));
  }).sort((left, right) => right.probability - left.probability || left.name.localeCompare(right.name));
  const seen = new Set<string>();
  const leaders = candidates.filter(player => {
    if (seen.has(player.id)) return false;
    seen.add(player.id);
    return true;
  }).slice(0, 20);
  return { leaders, ready, total: upcoming.length, updated };
}