import { roundedSimulationBox, selectedSimulationScenario, type NFLGameSimulation } from '../../supabase/functions/_shared/nflSimulation.ts';
import { currentYardageHits, nflFireStats, qualifiesForNFLFire, type NFLFireStat, type NFLFireHits, type NFLFireRecord, type NFLYardageHistory } from '../../supabase/functions/_shared/nflSimulationAccuracy.ts';
import type { Game } from './sportsData';

function compareFireRecords(left: NFLFireRecord, right: NFLFireRecord) {
  return right.count / right.games - left.count / left.games || right.games - left.games;
}

export function nflReceivingLeaders(games: Game[], forecasts: Record<string, NFLGameSimulation>, hits?: NFLFireHits, yards?: NFLYardageHistory) {
  const readyGames = games.flatMap(game => {
    const forecast = forecasts[game.eventId];
    if (forecast?.status !== 'ready' || forecast.eventId !== game.eventId
      || !(Date.parse(forecast.forecastAt ?? '') < Math.min(Date.parse(game.date), Date.parse(forecast.kickoff)))) return [];
    const scenario = selectedSimulationScenario(forecast);
    if (scenario?.home?.id !== game.home.id || scenario?.away?.id !== game.away.id) return [];
    return [{ game, teams: [scenario.home, scenario.away] }];
  });
  const history = yards ?? hits;
  const onFire = history ? readyGames.flatMap(({ game, teams }) => teams.flatMap(team => {
    if (!team.totals || !team.players.some(player => history[player.id])) return [];
    const box = roundedSimulationBox({ ...team, totals: team.totals });
    return team.players.flatMap(player => {
      if (player.issue || !history[player.id]) return [];
      const stats = (Object.keys(nflFireStats) as NFLFireStat[]).flatMap(stat => {
        const projected = box.players[player.id]?.[stat];
        if (projected === undefined || projected <= 0) return [];
        const record = yards ? currentYardageHits(yards[player.id], stat, projected) : hits?.[player.id]?.[stat];
        return record && qualifiesForNFLFire(record)
          ? [{ label: nflFireStats[stat], ...record, projected }] : [];
      }).sort(compareFireRecords);
      return stats.length ? [{ id: player.id, name: player.name, team: team.abbr, matchup: `${game.away.abbr} at ${game.home.abbr}`, stats }] : [];
    });
  })).sort((left, right) => compareFireRecords(left.stats[0], right.stats[0]) || left.name.localeCompare(right.name)) : [];
  const candidates = readyGames.flatMap(({ game, teams }) => {
    return teams.flatMap(team => team.players.flatMap(player => {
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
  return { ready: readyGames.length, leaders, onFire: onFire.slice(0, 10) };
}
