import { createDraftStorage } from './draftStorage.ts';
import { readNFLGameSimulation } from '../../supabase/functions/_shared/nflSimulation.ts';
import type { NFLGameSimulation } from '../../supabase/functions/_shared/nflSimulation.ts';
import type { Game } from './sportsData.ts';

const storage = createDraftStorage('gamewire-nfl-simulations');
const memory = new Map<string, NFLGameSimulation>();
let storedForecasts: Promise<unknown[]> | undefined;
const key = (game: Game) => `${game.eventId}:${game.home.id}:${game.away.id}`;
const parse = (game: Game, value: unknown) =>
  readNFLGameSimulation(value, game.eventId, game.date, { home: game.home.id, away: game.away.id });
const parseStored = (game: Game, value: unknown) => {
  const row = typeof value === 'object' && value !== null ? value as { kickoff?: unknown } : {};
  const kickoff = typeof row.kickoff === 'string' ? row.kickoff : game.date;
  const result = readNFLGameSimulation(value, game.eventId, kickoff, { home: game.home.id, away: game.away.id });
  if (result.status !== 'ready') throw new Error('The saved simulation is incomplete.');
  if (Date.parse(result.kickoff) !== Date.parse(game.date) && Date.parse(result.forecastAt ?? '') >= Date.parse(game.date))
    throw new Error('The saved simulation was not created before the current kickoff.');
  return result;
};
const usableAtKickoff = (game: Game, forecast: NFLGameSimulation) =>
  Date.parse(forecast.kickoff) === Date.parse(game.date) || Date.parse(forecast.forecastAt ?? '') < Date.parse(game.date);
const loadStoredForecasts = () => storedForecasts ??= storage.loadAll().catch(cause => {
  storedForecasts = undefined;
  throw cause;
});

export async function readSavedGameSimulation(game: Game): Promise<NFLGameSimulation | null> {
  const name = key(game);
  const cached = memory.get(name);
  if (cached && usableAtKickoff(game, cached)) return cached;
  try {
    const stored = await storage.load(name);
    const updated = memory.get(name);
    if (updated && usableAtKickoff(game, updated)) return updated;
    let candidates = stored === undefined ? await loadStoredForecasts() : [stored];
    const matches = (values: unknown[]) => values.flatMap(value => {
      if (typeof value !== 'object' || value === null || (value as { eventId?: unknown }).eventId !== game.eventId) return [];
      try { return [parseStored(game, value)]; } catch { return []; }
    });
    let results = matches(candidates);
    if (!results.length && stored !== undefined) {
      candidates = await loadStoredForecasts();
      results = matches(candidates);
    }
    const result = results.sort((first, second) => Date.parse(second.forecastAt ?? '') - Date.parse(first.forecastAt ?? ''))[0];
    if (!result) return null;
    const updatedAfterRead = memory.get(name);
    if (updatedAfterRead && usableAtKickoff(game, updatedAfterRead)) return updatedAfterRead;
    memory.set(name, result);
    if (stored === undefined || !results.some(candidate => candidate === stored)) {
      try { await storage.save(name, result); }
      catch (cause) { console.error('Could not update the simulation cache for offline use', game.eventId, cause); }
    }
    return result;
  } catch (cause) {
    console.error('Could not restore the device simulation', game.eventId, cause);
    return null;
  }
}

export async function saveGameSimulation(game: Game, forecast: NFLGameSimulation): Promise<boolean> {
  const result = parse(game, forecast);
  if (result.status !== 'ready') return false;
  const name = key(game), previous = memory.get(name);
  const latest = previous && usableAtKickoff(game, previous)
    && Date.parse(previous.forecastAt ?? '') > Date.parse(result.forecastAt ?? '') ? previous : result;
  memory.set(name, latest);
  try {
    await storage.save(name, latest);
    storedForecasts = undefined;
    return true;
  } catch (cause) {
    console.error('Could not save the simulation for offline use', game.eventId, cause);
    return false;
  }
}
