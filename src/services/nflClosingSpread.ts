import { fetchClosingGameSummary, readClosingGameLines } from './closingGameLines.ts';
import type { Game } from './sportsData';

export type NFLClosingSpread = {
  eventId: string; kickoff: string; homeTeamId: string; awayTeamId: string;
  homeLine: number; awayLine: number; provider: string;
};

export function readNFLClosingSpread(value: unknown, game: Game): NFLClosingSpread | null {
  const market = readClosingGameLines(value, game, game.nflMarket?.provider);
  if (market?.spreadError) throw new Error(market.spreadError);
  if (!market?.spread) return null;
  return { eventId: game.eventId, kickoff: game.date, homeTeamId: game.home.id, awayTeamId: game.away.id,
    homeLine: market.spread.home, awayLine: market.spread.away, provider: market.provider };
}

export async function fetchNFLClosingSpread(game: Game, signal: AbortSignal): Promise<NFLClosingSpread | null> {
  return readNFLClosingSpread(await fetchClosingGameSummary(game, signal), game);
}
