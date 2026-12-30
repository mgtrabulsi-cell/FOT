import { array, numeric, object, text } from '../../supabase/functions/_shared/gamewaire.ts';
import { espnWebSportsBase } from './sportsDatabase.ts';
import type { Game } from './sportsData.ts';

export function readClosingGameLines(value: unknown, game: Game, preferredProvider?: string) {
  const summary = object(value), header = object(summary.header), competition = object(array(header.competitions)[0]);
  const competitors = array(competition.competitors).map(object);
  if (text(header.id) !== game.eventId || Date.parse(text(competition.date)) !== Date.parse(game.date)
    || competitors.length !== 2
    || !competitors.some(row => row.homeAway === 'home' && text(object(row.team).id) === game.home.id)
    || !competitors.some(row => row.homeAway === 'away' && text(object(row.team).id) === game.away.id))
    throw new Error('Closing lines must match the selected game, kickoff and teams.');
  const status = object(object(competition.status).type);
  if (status.state !== 'post' || status.completed !== true) return null;
  const providers = array(summary.pickcenter).map(object);
  const name = (row: Record<string, unknown>) => text(object(row.provider).displayName) || text(object(row.provider).name);
  const market = preferredProvider ? providers.find(row => name(row) === preferredProvider) : providers[0];
  if (!market || !name(market)) return null;

  const close = (side: unknown) => object(object(side).close).line;
  const spreads = object(market.pointSpread), home = numeric(close(spreads.home)), away = numeric(close(spreads.away));
  const spreadError = home !== undefined && away !== undefined && Math.abs(home + away) > 1e-9
    ? 'The provider reported inconsistent home and away closing spreads.' : '';
  const totals = object(market.total);
  const totalLine = (side: unknown, prefix: string) => {
    const line = close(side);
    return numeric(typeof line === 'string' ? line.trim().replace(new RegExp(`^${prefix}`, 'i'), '') : line);
  };
  const over = totalLine(totals.over, 'o'), under = totalLine(totals.under, 'u');
  const totalError = over !== undefined && under !== undefined && (over <= 0 || over !== under)
    ? 'The provider reported inconsistent closing totals.' : '';
  return {
    provider: name(market),
    spread: home !== undefined && away !== undefined && !spreadError ? { home, away } : null,
    total: over !== undefined && under !== undefined && !totalError ? over : null,
    spreadError,
    totalError,
  };
}

export async function fetchClosingGameSummary(game: Game, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(`${espnWebSportsBase}/${game.feedPath}/summary?event=${encodeURIComponent(game.eventId)}`,
    { signal, cache: 'no-store' });
  if (!response.ok) throw new Error(`${game.league} closing lines returned HTTP ${response.status}.`);
  return response.json();
}
