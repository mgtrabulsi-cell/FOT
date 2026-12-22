import { supabase } from './supabaseClient';
import { guestSimulationId, guestSimulationLimit, savedGuestSimulationId } from './guestSimulation';
import { createDraftStorage } from './draftStorage';
import { readNBAGameSimulation } from '../../supabase/functions/_shared/nbaSimulation';
import type { NBAAccuracyReport, NBAActuals, NBAGameSimulation, nbaDailyPerformers } from '../../supabase/functions/_shared/nbaSimulation';
import type { Game } from './sportsData';
import { nbaCalendarDate } from './sportsData';

const storage = createDraftStorage('gamewire-nba-simulations');
const easternHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' });
export type NBADailyTriple = ReturnType<typeof nbaDailyPerformers>;

export function isNBADailyTripleLocked(date: string, now: Date) {
  const today = nbaCalendarDate(now);
  return date < today || (date === today && Number(easternHour.format(now)) >= 18);
}

function isDailyTriple(value: unknown): value is NBADailyTriple {
  return Array.isArray(value) && value.length <= 3 && value.every(player => typeof player?.id === 'string'
    && typeof player.name === 'string' && typeof player.eventId === 'string' && typeof player.stats?.pra?.mean === 'number');
}

export async function readSavedNBADailyTriple(date: string): Promise<NBADailyTriple | undefined> {
  const value = await storage.load(`daily-triple:${date}`).catch(() => undefined);
  return isDailyTriple(value) ? value : undefined;
}

export async function loadNBADailyTriple(date: string, signal: AbortSignal): Promise<NBADailyTriple | undefined> {
  if (!supabase) return undefined;
  const { data, error } = await supabase.from('gamewire_nba_daily_triples').select('players').eq('game_date', date).abortSignal(signal).maybeSingle();
  if (error) throw error;
  if (!data) return undefined;
  if (!isDailyTriple(data.players)) throw new Error('The saved Daily Triple is incomplete.');
  void storage.save(`daily-triple:${date}`, data.players).catch((cause: unknown) => console.error('Could not cache the Daily Triple', cause));
  return data.players;
}

const memory = new Map<string, NBAGameSimulation>();
const key = (game: Game) => `${game.eventId}:${Date.parse(game.date)}:${game.home.id}:${game.away.id}`;
let guestPreview: { key: string; forecast: NBAGameSimulation } | undefined;
function guestPreviewKey(game: Game) {
  const guestId = savedGuestSimulationId();
  return guestId ? `${guestId}:${nbaCalendarDate()}:${key(game)}` : null;
}
export function readGuestNBASimulation(game: Game) {
  return guestPreview?.key === guestPreviewKey(game) ? guestPreview.forecast : undefined;
}
const parse = (game: Game, value: unknown) => readNBAGameSimulation(value, game.eventId, game.date, { home: game.home.id, away: game.away.id });
const scope = (game: Game) => ({ eventId: game.eventId, kickoff: game.date, homeTeamId: game.home.id, awayTeamId: game.away.id });
async function request(body: Record<string, unknown>, signal: AbortSignal, allowGuest = false): Promise<unknown> {
  signal.throwIfAborted();
  const client = supabase;
  if (!client) throw new Error('NBA simulation account services are not configured.');
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort = () => controller.abort();
  const deadline = new Promise<never>((_resolve, reject) => {
    abort = () => { controller.abort(); reject(signal.reason ?? new Error('NBA simulation loading was cancelled.')); };
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => { reject(new Error('NBA simulation refresh timed out. Saved forecasts remain available.')); controller.abort(); }, 15000);
  });
  const fetchForecast = async () => {
    const session = await client.auth.getSession();
    controller.signal.throwIfAborted();
    if (session.error) throw session.error;
    const account = session.data.session?.user.is_anonymous ? null : session.data.session;
    if (!account && !allowGuest) throw new Error('Sign in to view GamewAIre NBA simulations.');
    const payload = account ? body : { ...body, guestId: await guestSimulationId() };
    controller.signal.throwIfAborted();
    const result = await client.functions.invoke<unknown>('nba-simulation', { body: payload, signal: controller.signal,
      headers: account ? { Authorization: `Bearer ${account.access_token}` } : undefined });
    if (result.error) {
      if (result.error.context instanceof Response) {
        const detail: unknown = await result.error.context.json();
        if (detail && typeof detail === 'object' && 'error' in detail && typeof detail.error === 'string') throw new Error(detail.error);
      }
      throw new Error(result.error.message || 'NBA simulations could not refresh.');
    }
    if (!result.data) throw new Error('NBA simulation returned an empty response.');
    return result.data;
  };
  try { return await Promise.race([fetchForecast(), deadline]); }
  finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
}
export function readCachedNBASimulation(game: Game) {
  return memory.get(key(game));
}
export async function readSavedNBASimulation(game: Game): Promise<NBAGameSimulation | null> {
  const cached = readCachedNBASimulation(game);
  if (cached) return cached;
  try {
    const value = await storage.load(key(game));
    if (value === undefined) return null;
    const result = parse(game, value);
    if (result.status !== 'ready') throw new Error('Saved NBA forecast is incomplete.');
    const latest = memory.get(key(game)) ?? result;
    memory.set(key(game), latest);
    return latest;
  } catch (cause) { console.error('Could not restore NBA simulation for offline use', game.eventId, cause); return null; }
}
export async function loadNBASimulation(game: Game, signal: AbortSignal, allowGuest = false): Promise<NBAGameSimulation> {
  if (allowGuest) {
    const initialKey = guestPreviewKey(game), previewDate = nbaCalendarDate();
    try {
      const result = parse(game, await request({ action: 'simulation', ...scope(game) }, signal, true));
      const previewKey = guestPreviewKey(game);
      if (result.status === 'ready' && previewKey && (!initialKey || previewKey === initialKey) && previewDate === nbaCalendarDate())
        guestPreview = { key: previewKey, forecast: result };
      return result;
    } catch (error) {
      if (error instanceof Error && error.message === guestSimulationLimit && guestPreview?.key === initialKey) guestPreview = undefined;
      throw error;
    }
  }
  const result = parse(game, await request({ action: 'simulation', ...scope(game) }, signal));
  if (result.status !== 'ready') return result;
  const previous = memory.get(key(game)), latest = previous && Date.parse(previous.forecastAt!) > Date.parse(result.forecastAt!) ? previous : result;
  memory.set(key(game), latest);
  try { await storage.save(key(game), latest); }
  catch (cause) {
    console.error('Could not save NBA simulation for offline use', game.eventId, cause);
    return { ...latest, warnings: [...latest.warnings, 'Device storage could not save this NBA simulation. Keep the app open and retry with available storage.'] };
  }
  return latest;
}
function validActuals(value: unknown, forecast: NBAGameSimulation): value is NBAActuals {
  if (!value || typeof value !== 'object') return false;
  const validSide = (value: unknown, id: string) => {
    if (!value || typeof value !== 'object' || !('id' in value) || value.id !== id || !('score' in value)
      || typeof value.score !== 'number' || !Number.isInteger(value.score) || value.score < 0
      || !('players' in value) || !value.players || typeof value.players !== 'object' || Array.isArray(value.players)) return false;
    return Object.entries(value.players).every(([id, line]: [string, unknown]) => {
      if (!/^\d{1,12}$/.test(id) || !line || typeof line !== 'object' || Array.isArray(line)) return false;
      const row = line as Record<string, unknown>;
      return ['points', 'rebounds', 'assists', 'minutes'].every(stat =>
        typeof row[stat] === 'number' && Number.isFinite(row[stat]) && row[stat] >= 0)
        && (row.threePointers === undefined || typeof row.threePointers === 'number'
          && Number.isInteger(row.threePointers) && row.threePointers >= 0 && row.threePointers * 3 <= Number(row.points));
    });
  };
  return 'home' in value && 'away' in value && validSide(value.home, forecast.homeTeamId) && validSide(value.away, forecast.awayTeamId);
}
export async function loadNBAAccuracy(games: Game[], signal: AbortSignal): Promise<NBAAccuracyReport> {
  const value = await request({ action: 'accuracy', games: games.map(scope) }, signal);
  if (!value || typeof value !== 'object' || !('games' in value) || !Array.isArray(value.games)
    || !('issues' in value) || !Array.isArray(value.issues) || !value.issues.every(issue => typeof issue === 'string'))
    throw new Error('NBA simulation results are malformed.');
  const rows = value.games.map((row: unknown) => {
    if (!row || typeof row !== 'object' || !('eventId' in row) || !('forecast' in row)
      || !('kickoff' in row) || !('actuals' in row) || !('settledAt' in row)) throw new Error('NBA simulation result is incomplete.');
    const game = games.find(game => game.eventId === row.eventId && Date.parse(game.date) === Date.parse(String(row.kickoff)));
    if (!game) throw new Error('NBA simulation results do not match the selected slate.');
    const forecast = parse(game, row.forecast);
    if (forecast.status !== 'ready') throw new Error('NBA accuracy requires a complete archived pregame forecast.');
    if (row.actuals === null ? row.settledAt !== null : !validActuals(row.actuals, forecast)
      || typeof row.settledAt !== 'string' || !Number.isFinite(Date.parse(row.settledAt)) || Date.parse(row.settledAt) < Date.parse(game.date))
      throw new Error('NBA final results have not been verified.');
    return { eventId: game.eventId, kickoff: game.date, forecast, actuals: row.actuals as NBAActuals | null, settledAt: row.settledAt as string | null };
  });
  if (new Set(rows.map(row => row.eventId)).size !== rows.length) throw new Error('NBA results contain duplicate games.');
  return { games: rows, issues: value.issues };
}
