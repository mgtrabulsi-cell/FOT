import { supabase } from './supabaseClient';
import { guestSimulationId } from './guestSimulation';
import type { BotDirectory, BotFormat, BotPlayer, BotReport, PlayerWeekHistory } from '../../supabase/functions/_shared/gamewireBot';
import { readRankingList } from '../../supabase/functions/_shared/gamewireRankings';
import type { RankingList } from '../../supabase/functions/_shared/gamewireRankings';
import { readNFLGameSimulation } from '../../supabase/functions/_shared/nflSimulation';
import { readSimulationAccuracyReport } from '../../supabase/functions/_shared/nflSimulationAccuracy';
import { readFirstTDReports, readFirstTDScopes } from '../../supabase/functions/_shared/nflFirstTouchdown';
import { readFirstBasketReport } from '../../supabase/functions/_shared/nbaFirstBasket';
import type { FirstBasketScope } from '../../supabase/functions/_shared/nbaFirstBasket';
import { originalNFLKickoff } from './nflOriginalKickoff';
import type { Game } from './sportsData';
import { saveGameSimulation } from './nflSimulationCache.ts';
export { readSavedGameSimulation } from './nflSimulationCache.ts';
export type { BotDirectory, BotFormat, BotPlayer, BotReport } from '../../supabase/functions/_shared/gamewireBot';
export type { PlayerWeekHistory } from '../../supabase/functions/_shared/gamewireBot';

export async function loadGameSimulation(game: Game, signal: AbortSignal, allowGuest = false) {
  signal.throwIfAborted();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort = () => controller.abort();
  const interrupted = new Promise<never>((_resolve, reject) => {
    abort = () => { controller.abort(); reject(signal.reason ?? new Error('Simulation loading was cancelled.')); };
    signal.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => {
      reject(new Error('Simulation refresh timed out. Saved simulations remain available; retrying automatically.'));
      controller.abort();
    }, 15000);
  });
  let value: unknown;
  try {
    value = await Promise.race([request<unknown>({ action: 'simulation', eventId: game.eventId, kickoff: game.date,
      homeTeamId: game.home.id, awayTeamId: game.away.id }, controller.signal, allowGuest), interrupted]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
  const archivedKickoff = object(value).kickoff;
  const original = typeof archivedKickoff === 'string' && object(value).status === 'ready'
    && Date.parse(String(object(value).forecastAt)) < Math.min(Date.now(), Date.parse(archivedKickoff), Date.parse(game.date));
  const result = readNFLGameSimulation(value, game.eventId, original ? archivedKickoff : game.date, { home: game.home.id, away: game.away.id });
  if (result.status === 'ready' && !await saveGameSimulation({ ...game, date: result.kickoff }, result))
    return { ...result, warnings: [...result.warnings, 'Device storage could not save this simulation for offline use. Keep the app open and retry with available storage.'] };
  return result;
}

export function loadNFLFireHits(before: string, signal: AbortSignal) {
  return request<import('../../supabase/functions/_shared/nflSimulationAccuracy').NFLFireHits>({ action: 'simulation-fire', before }, signal);
}

export async function loadFirstTouchdownProjections(scope: unknown, signal: AbortSignal) {
  const scopes = readFirstTDScopes(scope);
  const value = await request<unknown>(scopes, AbortSignal.any([signal, AbortSignal.timeout(12_000)]), false, 'nfl-first-touchdown');
  return readFirstTDReports(value, scopes);
}

export async function loadFirstBasketProjections(scope: FirstBasketScope, signal: AbortSignal) {
  const value = await request<unknown>(scope, AbortSignal.any([signal, AbortSignal.timeout(12_000)]), false, 'nba-first-basket');
  return readFirstBasketReport(value, scope);
}

export function loadNFLYardageHistory(before: string, signal: AbortSignal) {
  return request<import('../../supabase/functions/_shared/nflSimulationAccuracy').NFLYardageHistory>({ action: 'simulation-yardage-history', before }, signal);
}

export async function loadSimulationAccuracy(games: Game[], signal: AbortSignal) {
  const excluded = games.filter(game => originalNFLKickoff(game));
  const issues = excluded.map(game => `${game.away.abbr} at ${game.home.abbr}: the original forecast is not graded against the rescheduled kickoff.`);
  const scope = games.filter(game => !originalNFLKickoff(game)).map(game => ({ eventId: game.eventId, kickoff: game.date, homeTeamId: game.home.id, awayTeamId: game.away.id }));
  if (!scope.length && issues.length) return { games: [], issues, pending: 0 };
  const loadScope = async (batch: typeof scope): Promise<ReturnType<typeof readSimulationAccuracyReport>> => {
    let value: unknown;
    try {
      value = await request<unknown>({ action: 'simulation-accuracy', games: batch }, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof Error) || error.message !== 'An accuracy archive does not match the requested kickoff.' || !batch.length) throw error;
      if (batch.length === 1) {
        const game = games.find(entry => entry.eventId === batch[0].eventId);
        return { games: [], pending: 0, issues: [`${game ? `${game.away.abbr} at ${game.home.abbr}` : batch[0].eventId}: forecast not graded because the archived kickoff differs.`] };
      }
      const middle = Math.floor(batch.length / 2);
      const first = await loadScope(batch.slice(0, middle));
      const second = await loadScope(batch.slice(middle));
      return { games: [...first.games, ...second.games], pending: first.pending + second.pending, issues: [...first.issues, ...second.issues] };
    }
    return readSimulationAccuracyReport(value, batch);
  };
  const report = await loadScope(scope);
  return { ...report, issues: [...report.issues, ...issues] };
}

export async function loadBotHistory(playerId: string, season: number, format: BotFormat, signal: AbortSignal): Promise<PlayerWeekHistory> {
  const value = await request<unknown>({ action: 'history', playerId, season, format }, signal);
  if (!validHistory(value, playerId, season, format)) throw new Error('The Bot returned invalid weekly forecast history. Retry.');
  return value;
}
function validHistory(value: unknown, playerId: string, season: number, format: BotFormat): value is PlayerWeekHistory {
  const row = object(value);
  return list(row.issues, issue => typeof issue === 'string') && list(row.weeks, item => {
    const week = object(item), actuals = object(week.actuals);
    return strings(week, ['id', 'player_id', 'team_id', 'position', 'format', 'event_id', 'event_start', 'opponent', 'model_version', 'forecast_at'])
      && week.player_id === playerId && week.season === season && week.format === format
      && Number.isInteger(week.week) && Number(week.week) >= 1 && Number(week.week) <= 18
      && /^\d+$/.test(String(week.event_id)) && Number.isFinite(Date.parse(String(week.event_start)))
      && (week.forecast_at === '' && Array.isArray(week.projections) && !week.projections.length
        || Number.isFinite(Date.parse(String(week.forecast_at))) && Date.parse(String(week.forecast_at)) < Date.parse(String(week.event_start)))
      && (week.settled_at === null || Number.isFinite(Date.parse(String(week.settled_at))) && Date.parse(String(week.settled_at)) >= Date.parse(String(week.event_start)))
      && (week.actuals === null && week.settled_at === null || week.settled_at !== null && week.actuals !== null
        && typeof week.actuals === 'object' && !Array.isArray(week.actuals) && Object.values(actuals).every(nullableNumber))
      && list(week.projections, stat => { const projection = object(stat);
        return strings(projection, ['market', 'label']) && finite(projection.estimate) && finite(projection.base)
          && (projection.simulation === undefined || validSimulationAlignment(projection.simulation)); });
  });
}
function validSimulationAlignment(value: unknown): boolean {
  const row = object(value);
  return strings(row, ['eventId', 'scenarioId', 'version', 'forecastAt'])
    && /^\d{1,12}$/.test(String(row.eventId)) && Number.isFinite(Date.parse(String(row.forecastAt)))
    && (row.originalEstimate === null || finite(row.originalEstimate));
}

async function request<T>(body: Record<string, unknown> | object[], signal: AbortSignal, allowGuest = false, functionName = 'gamewire-bot'): Promise<T> {
  if (!supabase) throw new Error('Account services are not configured.');
  const { data: session, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const account = session.session?.user?.is_anonymous ? null : session.session;
  if (!account && !allowGuest) throw new Error('Sign in to use GamewAIre analysis.');
  if (!account) body = { ...body, guestId: await guestSimulationId() };
  const { data, error } = await supabase.functions.invoke<T>(functionName, { body, signal,
    headers: account ? { Authorization: `Bearer ${account.access_token}` } : undefined });
  if (error) {
    if (error.context instanceof Response) {
      const detail: unknown = await error.context.json();
      if (detail && typeof detail === 'object' && 'error' in detail && typeof detail.error === 'string') throw new Error(detail.error);
    }
    throw new Error(error.message || 'The verified player breakdown could not load. Retry.');
  }
  if (!data) throw new Error('The Bot returned an empty response. Retry.');
  return data;
}
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const strings = (value: Record<string, unknown>, keys: string[]) => keys.every((key) => typeof value[key] === 'string');
const list = (value: unknown, check: (item: unknown) => boolean) => Array.isArray(value) && value.every(check);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const count = (value: unknown) => Number.isInteger(value) && Number(value) >= 0;
const nullableNumber = (value: unknown) => value === null || finite(value);
function validProjectionEvidence(value: unknown) {
 const row = object(value), defense = object(row.defense), usage = object(row.usage), comparable = object(row.comparable), observed = object(row.observed);
 return nullableNumber(row.foundation) && nullableNumber(row.independent) && finite(row.editorialAdjustment)
   && ['Favorable', 'Neutral', 'Unfavorable', 'Unverified'].includes(String(row.matchup)) && row.confidence === 'Uncalibrated'
   && typeof row.edge === 'string' && list(row.risks, (risk) => typeof risk === 'string')
   && (row.defense === null || finite(defense.recent) && finite(defense.season) && count(defense.games)
     && nullableNumber(defense.opportunityAverage) && count(defense.opportunityGames) && nullableNumber(defense.efficiency))
   && (row.usage === null || typeof usage.label === 'string' && finite(usage.recent) && finite(usage.season) && count(usage.games) && count(usage.recentGames) && Number(usage.recentGames) > 0 && Number(usage.recentGames) <= 3
     && nullableNumber(usage.efficiency) && ['Rising', 'Stable', 'Falling', 'Limited sample'].includes(String(usage.trend)))
   && count(comparable.games) && ['mean', 'median', 'weighted'].every((key) => nullableNumber(comparable[key]))
   && finite(comparable.adjustment) && Math.abs(comparable.adjustment) <= 5 && typeof comparable.note === 'string'
   && (row.observed === null || count(observed.games) && Number(observed.games) >= 3 && ['mean', 'median', 'low', 'high'].every((key) => finite(observed[key])))
   && list(row.observations, (item) => { const sample = object(item); return strings(sample, ['eventId', 'date'])
     && Number.isFinite(Date.parse(String(sample.date))) && finite(sample.value) && (sample.opportunity === null || count(sample.opportunity)); });
}
function validPlayer(value: unknown): value is BotPlayer {
 const row = object(value);
 return strings(row, ['id', 'name', 'position', 'teamId', 'team', 'teamAbbr']) && /^\d{1,12}$/.test(String(row.id))
   && /^\d{1,2}$/.test(String(row.teamId)) && ['QB', 'RB', 'WR', 'TE'].includes(String(row.position));
}
function validReport(value: unknown): value is BotReport {
 const row = object(value), editorial = object(row.editorial), ranking = object(editorial.ranking), matchup = object(row.matchup);
 const stats = (item: unknown) => { const stat = object(item); return strings(stat, ['label']) && finite(stat.average) && Number.isInteger(stat.games) && Number(stat.games) > 0; };
 return validPlayer(row.player) && strings(row, ['checkedAt', 'summary', 'matchupText', 'availability', 'propNote'])
   && Number.isFinite(Date.parse(String(row.checkedAt))) && Number.isInteger(row.season) && Number.isInteger(row.week)
   && ['ppr', 'half', 'standard'].includes(String(row.format)) && typeof row.eligibleForGuidance === 'boolean'
   && ['Must Start', 'Start', 'Flex', 'Sit', 'Must Sit', 'Monitor', 'No upcoming game', 'Game locked'].includes(String(row.indication))
   && list(row.workload, stats) && list(row.production, stats) && (row.fantasyAverage === null || finite(row.fantasyAverage))
   && list(row.warnings, (item) => typeof item === 'string')
   && list(row.dataIssues, (item) => typeof item === 'string')
   && list(row.projections, (item) => {
     const projection = object(item);
     const role = object(projection.role);
     return strings(projection, ['market', 'label', 'context', 'explanation']) && ['yards', 'receptions'].includes(String(projection.unit))
       && (projection.role == null || ['depth-chart', 'recent-usage'].includes(String(role.source)) && Number.isInteger(role.rank) && Number(role.rank) >= 1)
       && (projection.defenseRank == null || Number.isInteger(projection.defenseRank) && Number(projection.defenseRank) >= 1 && Number(projection.defenseRank) <= 32)
       && (projection.limitedData === undefined || typeof projection.limitedData === 'boolean')
       && (projection.basis === undefined || ['matchup', 'current-season'].includes(String(projection.basis)))
       && (projection.evidence === undefined || validProjectionEvidence(projection.evidence))
       && (projection.simulation === undefined || validSimulationAlignment(projection.simulation))
       && (projection.estimate === null || finite(projection.estimate))
       && ['baseline', 'defenseAverage', 'share', 'historyAverage', 'contenderAverage'].every((key) => projection[key] === null || finite(projection[key]))
       && ['playerGames', 'defenseGames', 'historyGames', 'contenderGames'].every((key) => Number.isInteger(projection[key]))
       && list(projection.sourceGames, (item) => { const game = object(item); return strings(game, ['id', 'date']) && /^\d+$/.test(String(game.id)) && ['team', 'opponent'].includes(String(game.role)); })
       && list(projection.warnings, (warning) => typeof warning === 'string');
   })
   && (row.matchup === null || strings(matchup, ['eventId', 'start', 'opponentId', 'opponent']) && typeof matchup.home === 'boolean' && ['pre', 'in', 'post'].includes(String(matchup.state)))
   && list(row.props, (item) => { const prop = object(item), comparison = object(prop.comparison); return strings(prop, ['selection', 'book', 'savedAt', 'breakdown']) && finite(prop.american)
     && (prop.comparison === undefined || typeof comparison.market === 'string' && finite(comparison.line) && Number(comparison.line) >= 0 && finite(comparison.difference)
       && ['Above saved line', 'Below saved line', 'At saved line'].includes(String(comparison.assessment))
       && ['observedOverRate', 'observedUnderRate'].every((key) => comparison[key] === null || finite(comparison[key]) && Number(comparison[key]) >= 0 && Number(comparison[key]) <= 100)
       && ['games', 'over', 'under', 'pushes'].every((key) => count(comparison[key])) && Number(comparison.over) + Number(comparison.under) + Number(comparison.pushes) === comparison.games); })
   && list(editorial.graphics, (item) => { const graphic = object(item); return strings(graphic, ['id', 'reason', 'updatedAt']) && ['start', 'sit'].includes(String(graphic.kind)); })
   && (editorial.ranking === null || strings(ranking, ['position', 'format', 'publishedAt']) && Number.isInteger(ranking.rank) && Number(ranking.rank) >= 1 && Number(ranking.rank) <= 30);
}
export function readBotReport(value: unknown): BotReport {
 if (!validReport(value)) throw new Error('The Bot returned an incomplete player breakdown. Refresh the preview and retry.');
 return value;
}
function validDirectory(value: unknown): value is BotDirectory {
 const row = object(value);
 return list(row.players, validPlayer) && Number.isInteger(row.season) && Number.isInteger(row.week)
   && Number.isInteger(row.seasonType) && typeof row.checkedAt === 'string' && list(row.warnings, (item) => typeof item === 'string');
}
const directorySnapshotKey = 'gamewire-bot-directory-v1';
export function readDirectorySnapshot(): BotDirectory | null {
 try {
  const storage = globalThis.localStorage;
  const raw = storage?.getItem(directorySnapshotKey);
  if (!raw) return null;
  const parsed: unknown = JSON.parse(raw);
  return validDirectory(parsed) ? parsed : null;
 } catch { return null; }
}
export function writeDirectorySnapshot(directory: BotDirectory) {
 try { globalThis.localStorage?.setItem(directorySnapshotKey, JSON.stringify(directory)); }
 catch { /* Private mode or quota should not block search. */ }
}
export async function loadBotDirectory(signal: AbortSignal) {
 const data = await request<unknown>({ action: 'directory' }, signal);
 if (!validDirectory(data)) throw new Error('The Bot returned an invalid NFL directory. Retry player search.');
 writeDirectorySnapshot(data);
 return data;
}
export async function loadBotReport(playerId: string, format: BotFormat, signal: AbortSignal) {
 const data = await request<unknown>({ action: 'breakdown', playerId, format }, signal);
 return readBotReport(object(data).report);
}
export async function loadBotRankings(scope: Omit<RankingList, 'playerIds' | 'publishedAt'>, signal: AbortSignal) {
 return readRankingList(await request({ action: 'rankings', ...scope }, signal));
}
export async function saveBotRankings(list: Omit<RankingList, 'publishedAt'>, signal: AbortSignal) {
 return readRankingList(await request({ action: 'save-rankings', ...list }, signal));
}
