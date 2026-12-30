import { timingSafeEqual } from 'node:crypto';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { firstBasketReport, firstBasketVersion, readFirstBasketInputs, readFirstBasketScope } from '../_shared/nbaFirstBasket.ts';
import type { FirstBasketInput } from '../_shared/nbaFirstBasket.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
const feedPath = '/storage/v1/object';
const file = 'nba-first-basket/inputs.json';
const limit = 8_000_000;
const day = 86_400_000;
const encoder = new TextEncoder();
let cached: { games: FirstBasketInput[]; expiresAt: number } | undefined;
let pending: Promise<FirstBasketInput[]> | undefined;

async function boundedJSON(message: Request | Response, maxBytes: number): Promise<unknown> {
  const reader = message.body?.getReader();
  if (!reader) throw new Error('Empty JSON body.');
  const decoder = new TextDecoder();
  let bytes = 0, text = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) return JSON.parse(text + decoder.decode());
    bytes += chunk.value.length;
    if (bytes > maxBytes) { await reader.cancel(); throw new Error('JSON payload exceeded its size limit.'); }
    text += decoder.decode(chunk.value, { stream: true });
  }
}

function storage(url: string, key: string, fetcher: typeof fetch) {
  const endpoint = `${url.replace(/\/$/, '')}${feedPath}`;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  return {
    async read() {
      const response = await fetcher(`${endpoint}/authenticated/${file}`, { headers, signal: AbortSignal.timeout(6000), cache: 'no-store' });
      if (response.ok) return readFirstBasketInputs(await boundedJSON(response, limit));
      if ([400, 404].includes(response.status)) {
        const detail = await boundedJSON(response, 4096);
        if (detail && typeof detail === 'object' && 'message' in detail && /^object not found\.?$/i.test(String(detail.message))) return [];
      }
      throw new Error(`NBA first-basket storage read returned HTTP ${response.status}.`);
    },
    async write(games: FirstBasketInput[]) {
      const body = encoder.encode(JSON.stringify({ version: firstBasketVersion, games }));
      if (body.length > limit) throw new Error('NBA first-basket archive exceeded its size limit.');
      const response = await fetcher(`${endpoint}/${file}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', 'x-upsert': 'true' },
        signal: AbortSignal.timeout(8000), body });
      if (!response.ok) throw new Error(`NBA first-basket storage write returned HTTP ${response.status}.`);
    },
  };
}

async function readGames(source: ReturnType<typeof storage>, cache: boolean) {
  if (!cache) return source.read();
  if (cached && cached.expiresAt > Date.now()) return cached.games;
  pending ??= source.read().then(games => {
    cached = { games, expiresAt: Date.now() + 180_000 };
    return games;
  }).finally(() => { pending = undefined; });
  return pending;
}

function matchesSecret(token: string | undefined, secret: string) {
  if (!token) return false;
  const given = encoder.encode(token), expected = encoder.encode(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function handleFirstBasket(request: Request, env: { get: (name: string) => string | undefined }, fetcher: typeof fetch = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST' && request.method !== 'PUT') return json({ error: 'Use POST for NBA first-basket projections.' }, 405);
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  const publishing = request.method === 'PUT';
  const signIn = 'Sign in to view NBA first-basket projections.';
  if (!token) return json({ error: publishing ? 'First-basket publication requires authorization.' : signIn }, 401);
  if (publishing) {
    const secret = env.get('NBA_FIRST_BASKET_PUBLISH_SECRET');
    if (!secret || secret.length < 32 || !matchesSecret(token, secret)) return json({ error: 'First-basket publication requires authorization.' }, 401);
  }
  const url = env.get('SUPABASE_URL'), anon = env.get('SUPABASE_ANON_KEY'), key = env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key || !anon) return json({ error: 'NBA first-basket services are not configured.' }, 503);
  const source = storage(url, key, fetcher);
  try {
    if (publishing) {
      let updates;
      try { updates = readFirstBasketInputs(await boundedJSON(request, 2_000_000)); }
      catch { return json({ error: 'Invalid NBA first-basket archive.' }, 400); }
      const now = Date.now();
      if (updates.some(game => Date.parse(game.capturedAt) > now || Date.parse(game.kickoff) > now + 4 * day))
        return json({ error: 'NBA first-basket archive is outside the publication window.' }, 400);
      const active = updates.filter(game => Date.parse(game.kickoff) > now);
      if (!active.length) return json({ published: 0 });
      const games = new Map((await source.read()).filter(game => Date.parse(game.kickoff) >= now - 14 * day).map(game => [game.eventId, game]));
      let published = 0;
      for (const game of active) {
        const previous = games.get(game.eventId);
        if (previous && Date.parse(previous.capturedAt) >= Date.parse(game.capturedAt)) continue;
        games.set(game.eventId, game);
        published++;
      }
      if (published) {
        const next = [...games.values()];
        readFirstBasketInputs({ version: firstBasketVersion, games: next });
        await source.write(next);
        cached = undefined;
      }
      return json({ published });
    }

    const client = createClient(url, anon, { auth: { persistSession: false }, global: {
      fetch: (input, init) => fetcher(input, { ...init,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(4000), ...(init?.signal ? [init.signal] : [])]) }),
    } });
    const account = await client.auth.getUser(token);
    if (account.error && (!account.error.status || account.error.status >= 500)) throw account.error;
    if (account.error || !account.data.user || account.data.user.is_anonymous) return json({ error: signIn }, 401);
    let scope;
    try { scope = readFirstBasketScope(await boundedJSON(request, 4096)); }
    catch { return json({ error: 'Choose a valid NBA matchup.' }, 400); }
    return json({ version: firstBasketVersion, report: firstBasketReport(scope, await readGames(source, fetcher === fetch)) });
  } catch (error) {
    console.error('NBA first-basket request failed', error);
    return json({ error: 'NBA first-basket projections could not refresh. Try again shortly.' }, 503);
  }
}

if (import.meta.main) Deno.serve(request => handleFirstBasket(request, Deno.env));
