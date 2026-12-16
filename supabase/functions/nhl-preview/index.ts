import { createClient } from 'npm:@supabase/supabase-js@2';
import { object, text } from '../_shared/gamewaire.ts';
import { nhlGameDetails, nhlProjection, nhlScoreboard } from '../_shared/nhlSources.ts';

const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

export async function handleNHLPreview(request: Request, env: { get(name: string): string | undefined }, fetcher = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return json({ error: 'Use POST for NHL scores.' }, 405);
  const token = request.headers.get('authorization');
  if (!token?.startsWith('Bearer ')) return json({ error: 'Sign in to view NHL.' }, 401);
  const url = env.get('SUPABASE_URL'), key = env.get('SUPABASE_ANON_KEY');
  if (!url || !key) return json({ error: 'Account services are unavailable.' }, 503);
  try {
    const client = createClient(url, key, { auth: { persistSession: false }, global: { headers: { Authorization: token }, fetch: fetcher } });
    const user = await client.auth.getUser();
    if (user.error || !user.data.user || user.data.user.is_anonymous) return json({ error: 'Sign in to view NHL.' }, 401);
    const role = await client.from('livewire_roles').select('role').eq('user_id', user.data.user.id).maybeSingle();
    if (role.error || role.data?.role !== 'owner') return json({ error: 'Owner access is required.' }, 403);
    const input = object(await request.json().catch(() => null));
    const date = text(input.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)
      return json({ error: 'Choose a valid NHL date.' }, 400);
    const games = await nhlScoreboard(date, fetcher);
    if (input.eventId !== undefined) {
      const game = games.find(row => row.id === input.eventId);
      if (!game) return json({ error: 'NHL game not found.' }, 404);
      if (input.action === 'details') return json({ details: await nhlGameDetails(game.id, fetcher) });
      return json({ projection: await nhlProjection(game, fetcher) });
    }
    return json({ games });
  } catch (cause) {
    console.error('NHL scoreboard unavailable', cause);
    return json({ error: 'NHL scores are unavailable.' }, 502);
  }
}

if (import.meta.main) Deno.serve(request => handleNHLPreview(request, Deno.env));