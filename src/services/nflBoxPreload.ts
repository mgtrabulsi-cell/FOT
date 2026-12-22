import { fetchNFLBoxScore } from './sportsData.ts';
import type { Game } from './sportsData.ts';
import { readRenderSnapshot } from './renderSnapshots.ts';

export async function preloadNFLBoxes(games: Game[], signal: AbortSignal): Promise<string[]> {
  const failed: string[] = [];
  const due = games.filter((game) => {
    if (game.league !== 'NFL' || (game.status !== 'LIVE' && game.status !== 'FINAL')) return false;
    const saved = readRenderSnapshot('box', `${game.feedPath}:${game.eventId}`, game.status === 'LIVE' ? 15_000 : undefined);
    return !saved || (game.status === 'FINAL' && !saved.isFinal)
      || !saved.teams.every(team => team.categories.some(group => group.athletes.length)) || !saved.teams.length;
  }).sort((left, right) => Number(right.status === 'LIVE') - Number(left.status === 'LIVE'));
  for (let start = 0; start < due.length; start += 2) {
    signal.throwIfAborted();
    await Promise.all(due.slice(start, start + 2).map(async (game) => {
      try {
        await fetchNFLBoxScore(game.feedPath, game.eventId, signal, game);
      } catch (error) {
        if (signal.aborted) throw error;
        console.error(`Could not preload NFL box score ${game.eventId}`, error);
        failed.push(game.eventId);
      }
    }));
  }
  return failed;
}
