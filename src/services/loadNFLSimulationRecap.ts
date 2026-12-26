import { loadSimulationAccuracy } from './gamewireBot';
import { simulationRecapSnapshot } from './nflSimulationRecap';
import { loadSavedNFLTouchdownOdds } from './nflTouchdownOdds';
import type { Game } from './sportsData';

export async function loadNFLSimulationRecap(game: Game, signal: AbortSignal) {
  if (game.league !== 'NFL' || game.status !== 'FINAL') throw new Error('NFL sim recaps are available only after a game finishes.');
  const loadSummary = async () => {
    const response = await fetch(`https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=${encodeURIComponent(game.eventId)}`,
      { signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`The final NFL box score could not load (${response.status}). Retry the recap.`);
    return response.json();
  };
  const [summary, report, odds] = await Promise.all([
    loadSummary(), loadSimulationAccuracy([game], signal), loadSavedNFLTouchdownOdds([game], signal),
  ]);
  return simulationRecapSnapshot(game, summary, report.games.find(row => row.eventId === game.eventId), odds);
}