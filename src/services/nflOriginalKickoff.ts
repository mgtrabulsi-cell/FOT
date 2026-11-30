import type { Game } from './sportsData';

export function originalNFLKickoff(game: Game): string | undefined {
  if (game.eventId === '401873086' && game.home.id === '5' && game.away.id === '13'
    && Date.parse(game.date) === Date.parse('2026-11-30T01:20:00Z')) return '2026-11-29T18:00:00Z';
}
