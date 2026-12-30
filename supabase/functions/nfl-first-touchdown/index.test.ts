import { handleFirstTouchdown } from './index.ts';
import { firstTDVersion } from '../_shared/nflFirstTouchdown.ts';

const scope = [{ eventId: '123', kickoff: '2025-11-09T18:00Z', home: 'CIN', away: 'BAL' }];
const env = { get: (name: string) => name === 'SUPABASE_URL' ? 'https://auth.fixture.test' : 'fixture-key' };
const request = (token?: string, body: unknown = scope) => new Request('https://function.fixture.test/nfl-first-touchdown', {
  method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : undefined, body: JSON.stringify(body),
});

Deno.test('first-touchdown endpoint verifies accounts before reading evidence or returning reports', async () => {
  const calls: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const { hostname, pathname } = new URL(input instanceof Request ? input.url : input);
    calls.push(`${hostname}${pathname}`);
    if (hostname === 'auth.fixture.test') {
      const token = new Headers(init?.headers).get('authorization');
      if (token === 'Bearer authenticated' || token === 'Bearer anonymous') return Response.json({
        id: 'auth-user-fixture', aud: 'authenticated', is_anonymous: token === 'Bearer anonymous',
      });
      return Response.json({ code: 'bad_jwt', message: 'invalid token' }, { status: 401 });
    }
    if (hostname === 'gamewire.us') return Response.json({ version: firstTDVersion, games: [] });
    throw new Error('Unexpected upstream request');
  };
  const verify = async (req: Request, status: number, expectedCalls: number) => {
    calls.length = 0;
    const response = await handleFirstTouchdown(req, env, fetcher);
    if (response.status !== status || calls.length !== expectedCalls || response.headers.get('Cache-Control') !== 'no-store')
      throw new Error(`Unexpected status or upstream activity: ${response.status} ${JSON.stringify(calls)} ${await response.text()}`);
    return response.json();
  };
  await verify(request(), 401, 0);
  await verify(request('invalid'), 401, 1);
  await verify(request('anonymous'), 401, 1);
  await verify(request('authenticated', []), 400, 1);
  const data = await verify(request('authenticated'), 200, 2);
  if (!Array.isArray(data.reports) || data.reports.length !== 0 || data.version !== firstTDVersion)
    throw new Error('Missing evidence should return no reports, never fabricated probabilities');
});
