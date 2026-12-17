import { createClient } from 'npm:@supabase/supabase-js@2';
import { object, text } from '../_shared/gamewaire.ts';
import { nhlGameDetails, nhlProjection, nhlScoreboard } from '../_shared/nhlSources.ts';
import { learnAdjustment, type LearningSample } from '../_shared/gamewireLearning.ts';

type Forecast = NonNullable<Awaited<ReturnType<typeof nhlProjection>>>;
type Actual = { total: number; assists: Record<string, number> };
type Settled = { event_id: string; starts_at: string; recorded_at: string; settled_at: string; forecast: Forecast; actual: Actual };

export function nhlCalibration(rows: Settled[], now: number) {
  const goals: LearningSample[] = [], assists: LearningSample[] = [];
  for (const row of rows) {
    const identity = { id: row.event_id, eventId: row.event_id, start: row.starts_at, recordedAt: row.recorded_at, settledAt: row.settled_at };
    goals.push({ ...identity, prediction: row.forecast.homeScore + row.forecast.awayScore, actual: row.actual.total });
    const observations = row.forecast.players.flatMap(player => player.assists > 0 && Object.hasOwn(row.actual.assists, player.id)
      ? [{ prediction: player.assists, actual: row.actual.assists[player.id] }] : []);
    if (observations.length) assists.push({ ...identity, prediction: 1, actual: 1, observations });
  }
  return { goals: learnAdjustment(goals, 'stat', now).adjustment, assists: learnAdjustment(assists, 'stat', now).adjustment };
}

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function handleNHLPreview(request: Request, env: { get(name: string): string | undefined }, fetcher = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json({ error: 'Use POST for NHL scores.' }, 405);
  const cronSecret = env.get('GAMEWIRE_CRON_SECRET');
  if (cronSecret && request.headers.get('x-gamewire-cron-secret') === cronSecret) {
    const url = env.get('SUPABASE_URL'), key = env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) return json({ error: 'NHL archive is unavailable.' }, 503);
    try {
      const archive = createClient(url, key, { auth: { persistSession: false }, global: { fetch: fetcher } }).from('nhl_game_simulations');
      const days = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
      let settled = 0, failed = 0;
      for (const date of new Set([0, 1, 2].map(offset => days.format(new Date(Date.now() - offset * 86400000))))) {
        const finals = (await nhlScoreboard(date, fetcher)).filter(game => game.status === 'Final'
          && game.sides.every(side => /^\d+$/.test(side.score)));
        if (!finals.length) continue;
        const pending = await archive.select('event_id,starts_at').in('event_id', finals.map(game => game.id)).is('settled_at', null);
        if (pending.error) throw pending.error;
        for (const game of finals.filter(game => pending.data.some(row => row.event_id === game.id && Date.parse(row.starts_at) === Date.parse(game.date)))) {
          try {
            const details = await nhlGameDetails(game.id, fetcher);
            if (!details.sides.every(side => side.length)) continue;
            const actual = { total: Number(game.away.score) + Number(game.home.score), assists: Object.fromEntries(details.sides.flat()
              .filter(player => Number.isInteger(player.assists)).map(player => [player.id, player.assists])) };
            const saved = await archive.update({ actual, settled_at: new Date().toISOString() }).eq('event_id', game.id)
              .eq('starts_at', game.date).is('settled_at', null).select('event_id');
            if (saved.error) throw saved.error;
            settled += saved.data.length;
          } catch (error) { failed++; console.error('Scheduled NHL settlement failed', game.id, error); }
        }
      }
      return json({ settled, failed }, failed ? 502 : 200);
    } catch (error) { console.error('Scheduled NHL settlement failed', error); return json({ error: 'NHL settlement failed.' }, 502); }
  }
  const token = request.headers.get('authorization');
  if (!token?.startsWith('Bearer ')) return json({ error: 'Sign in to view NHL.' }, 401);
  const url = env.get('SUPABASE_URL'), key = env.get('SUPABASE_ANON_KEY');
  if (!url || !key) return json({ error: 'Account services are unavailable.' }, 503);
  try {
    const client = createClient(url, key, { auth: { persistSession: false }, global: { headers: { Authorization: token }, fetch: fetcher } });
    const user = await client.auth.getUser();
    if (user.error || !user.data.user || user.data.user.is_anonymous) return json({ error: 'Sign in to view NHL.' }, 401);
    const role = await client.from('livewire_roles').select('role').eq('user_id', user.data.user.id).maybeSingle();
    if (role.error || (role.data?.role !== 'owner' && role.data?.role !== 'admin')) return json({ error: 'Admin access is required.' }, 403);
    const input = object(await request.json().catch(() => null));
    const date = text(input.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)
      return json({ error: 'Choose a valid NHL date.' }, 400);
    const games = await nhlScoreboard(date, fetcher);
    if (input.eventId !== undefined) {
      const game = games.find(row => row.id === input.eventId);
      if (!game) return json({ error: 'NHL game not found.' }, 404);
      const serviceKey = env.get('SUPABASE_SERVICE_ROLE_KEY');
      const archive = serviceKey ? createClient(url, serviceKey, { auth: { persistSession: false }, global: { fetch: fetcher } }).from('nhl_game_simulations') : null;
      if (input.action === 'details') {
        const details = await nhlGameDetails(game.id, fetcher);
        if (archive && game.status === 'Final' && game.sides.every(side => side.score !== '') && details.sides.every(side => side.length)) {
          const actual = { total: Number(game.away.score) + Number(game.home.score), assists: Object.fromEntries(details.sides.flat().filter(player => Number.isInteger(player.assists)).map(player => [player.id, player.assists])) };
          const settled = await archive.update({ actual, settled_at: new Date().toISOString() }).eq('event_id', game.id).eq('starts_at', game.date).is('settled_at', null);
          if (settled.error) console.error('NHL forecast settlement unavailable', settled.error.message);
        }
        return json({ details });
      }
      const now = Date.now();
      const canRefresh = game.pregame && now < Date.parse(game.date) - 30 * 60000;
      let legacyForecast: Forecast | undefined;
      if (archive) {
        const existing = await archive.select('forecast').eq('event_id', game.id).eq('starts_at', game.date).maybeSingle();
        if (existing.data) {
          if (!canRefresh || existing.data.forecast?.scorelineVersion === 2) return json({ projection: existing.data.forecast });
          legacyForecast = existing.data.forecast;
        }
      }
      const history = archive && game.pregame ? await archive.select('*').not('settled_at', 'is', null).lt('settled_at', new Date(now).toISOString()).order('starts_at', { ascending: false }).limit(160) : null;
      const projection = await nhlProjection(game, fetcher, now, nhlCalibration((history?.data ?? []) as Settled[], now));
      if (projection && archive && Date.now() < Date.parse(game.date) - 30 * 60000) {
        const saved = legacyForecast
          ? await archive.update({ forecast: projection }).eq('event_id', game.id).eq('starts_at', game.date)
            .gt('starts_at', new Date(Date.now() + 30 * 60000).toISOString()).is('settled_at', null)
          : await archive.upsert({ event_id: game.id, starts_at: game.date, forecast: projection }, { onConflict: 'event_id,starts_at', ignoreDuplicates: true });
        if (saved.error) console.error('NHL forecast archive unavailable', saved.error.message);
      }
      return json({ projection: projection ?? legacyForecast ?? null });
    }
    return json({ games });
  } catch (cause) {
    console.error('NHL scoreboard unavailable', cause);
    return json({ error: 'NHL scores are unavailable.' }, 502);
  }
}

if (import.meta.main) Deno.serve(request => handleNHLPreview(request, Deno.env));