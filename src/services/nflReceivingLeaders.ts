import { selectedSimulationScenario, type NFLGameSimulation } from '../../supabase/functions/_shared/nflSimulation.ts';
import type { Game } from './sportsData';

export function nflReceivingLeaders(games: Game[], forecasts: Record<string, NFLGameSimulation>) {
  let ready = 0;
  const candidates = games.flatMap(game => {
    const forecast = forecasts[game.eventId];
    if (forecast?.status !== 'ready' || forecast.eventId !== game.eventId
      || !(Date.parse(forecast.forecastAt ?? '') < Math.min(Date.parse(game.date), Date.parse(forecast.kickoff)))) return [];
    const scenario = selectedSimulationScenario(forecast);
    if (scenario?.home?.id !== game.home.id || scenario?.away?.id !== game.away.id) return [];
    ready++;
    return [scenario.home, scenario.away].flatMap(team => team.players.flatMap(player => {
      const { receptions, receivingYards, receivingTouchdowns } = player.stats;
      if (player.issue || !receptions || !receivingYards || !receivingTouchdowns || receptions.mean <= 0) return [];
      const production = (point: 'mean' | 'p10') =>
        receptions[point] + receivingYards[point] / 10 + 6 * receivingTouchdowns[point];
      return [{ id: player.id, name: player.name, team: team.abbr, matchup: `${game.away.abbr} at ${game.home.abbr}`,
        receptions: receptions.mean, yards: receivingYards.mean, touchdowns: receivingTouchdowns.mean,
        score: (production('mean') + production('p10')) / 2 }];
    }));
  }).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  const leaders = candidates.filter(row => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  }).slice(0, 3);
  return { ready, leaders };
}
