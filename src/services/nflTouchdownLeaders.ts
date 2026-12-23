import { selectedSimulationScenario, type NFLGameSimulation } from '../../supabase/functions/_shared/nflSimulation.ts';
import type { Game, NFLBoxScoreData } from './sportsData';

function playerName(name: string) {
  return name.toLowerCase().replace(/[^a-z]/g, '');
}

export function hasScoredTouchdown(player: { eventId: string; id: string; name: string; team: string }, box?: NFLBoxScoreData) {
  if (!box || box.eventId !== player.eventId || box.state === 'pre') return false;
  const team = box.teams.find(side => side.abbreviation === player.team);
  return team?.categories.some(category => {
    if (!['rushing', 'receiving'].includes(category.name)) return false;
    const column = category.labels.findIndex(label => /^(?:(?:rush|rec) )?tds?$/i.test(label.trim()));
    return column >= 0 && category.athletes.some(athlete => Number(athlete.stats[column]) > 0 &&
      (box.source === 'api-sports' ? playerName(athlete.name) === playerName(player.name) : athlete.id === player.id));
  }) ?? false;
}

export function nflTouchdownLeaders(games: Game[], forecasts: Record<string, NFLGameSimulation>, now: number) {
  let ready = 0, updated = 0;
  const candidates = games.flatMap(game => {
    const forecast = forecasts[game.eventId];
    const timestamp = Date.parse(forecast?.forecastAt ?? '');
    if (forecast?.eventId !== game.eventId || !(timestamp <= now && timestamp < Date.parse(forecast.kickoff) && timestamp < Date.parse(game.date))) return [];
    const scenario = selectedSimulationScenario(forecast);
    if (scenario?.home?.id !== game.home.id || scenario?.away?.id !== game.away.id) return [];
    ready++;
    updated = Math.max(updated, timestamp);
    return [scenario.home, scenario.away].flatMap(team => team.players.flatMap(player => {
      const mean = (player.stats.rushingTouchdowns?.mean ?? 0) + (player.stats.receivingTouchdowns?.mean ?? 0);
      if (player.issue || !Number.isFinite(mean) || mean <= 0) return [];
      return [{ eventId: game.eventId, id: player.id, name: player.name, position: player.position, team: team.abbr,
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
  return { leaders, ready, total: games.length, updated };
}