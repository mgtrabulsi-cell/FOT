import { createClient } from 'npm:@supabase/supabase-js@2';
import { firstTDReports, firstTDVersion, readFirstTDInputs, readFirstTDScopes } from '../_shared/nflFirstTouchdown.ts';
import type { FirstTDInput } from '../_shared/nflFirstTouchdown.ts';

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });
const feed = 'https://gamewire.us/nfl-first-td-inputs.json';
let saved: { inputs: FirstTDInput[]; expiresAt: number } | undefined;
let pending: Promise<FirstTDInput[]> | undefined;

async function fetchInputs(fetcher: typeof fetch) {
  const response = await fetcher(feed, { signal: AbortSignal.timeout(6000), cache: 'no-store' });
  if (!response.ok) throw new Error(`First-touchdown evidence feed returned HTTP ${response.status}.`);
  const input = await response.text();
  if (input.length > 4_000_000) throw new Error('First-touchdown evidence feed exceeded its size limit.');
  return readFirstTDInputs(JSON.parse(input));
}
async function readInputs(fetcher: typeof fetch) {
  if (fetcher !== fetch) return fetchInputs(fetcher);
  if (saved && saved.expiresAt > Date.now()) return saved.inputs;
  pending ??= fetchInputs(fetcher).then(inputs => {
    saved = { inputs, expiresAt: Date.now() + 5 * 60000 };
    return inputs;
  }).finally(() => { pending = undefined; });
  return pending;
}

export async function handleFirstTouchdown(request: Request, env: { get: (name: string) => string | undefined }, fetcher: typeof fetch = fetch) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ error: 'Use POST for NFL first-touchdown projections.' }, 405);
  const authorization = request.headers.get('authorization');
  const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return json({ error: 'Sign in to view first-touchdown projections.' }, 401);
  const url = env.get('SUPABASE_URL'), key = env.get('SUPABASE_ANON_KEY');
  if (!url || !key) return json({ error: 'First-touchdown account services are not configured.' }, 503);
  try {
    const client = createClient(url, key, { auth: { persistSession: false }, global: {
      fetch: (input, init) => fetcher(input, { ...init,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(4_000), ...(init?.signal ? [init.signal] : [])]) }),
    } });
    const account = await client.auth.getUser(token);
    if (account.error && (!account.error.status || account.error.status >= 500)) throw account.error;
    if (account.error || !account.data.user || account.data.user.is_anonymous) return json({ error: 'Sign in to view first-touchdown projections.' }, 401);
    let scopes;
    try { scopes = readFirstTDScopes(await request.json()); }
    catch { return json({ error: 'Choose a valid NFL matchup or slate.' }, 400); }
    return json({ version: firstTDVersion, reports: firstTDReports(scopes, await readInputs(fetcher)) });
  } catch (error) {
    console.error('First-touchdown projections could not refresh', error);
    return json({ error: 'First-touchdown projections could not refresh. Try again shortly.' }, 503);
  }
}

if (import.meta.main) Deno.serve(request => handleFirstTouchdown(request, Deno.env));
