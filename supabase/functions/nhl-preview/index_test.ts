import { handleNHLPreview } from './index.ts';

Deno.test('NHL preview checks the exact owner role before loading NHL data', async () => {
  for (const [role, status] of [['guest', 401], ['anonymous', 401], ['member', 403], ['admin', 403], ['owner', 200]] as const) {
    let upstream = 0;
    const fetcher: typeof fetch = async input => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      if (url.pathname === '/auth/v1/user') return Response.json({ id: 'preview-user', is_anonymous: role === 'anonymous' });
      if (url.pathname === '/rest/v1/livewire_roles') return Response.json([{ role }]);
      if (url.hostname === 'api-web.nhle.com') { upstream++; return Response.json({ games: [] }); }
      throw new Error(`Unexpected request: ${url}`);
    };
    const request = new Request('https://preview.example', {
      method: 'POST', headers: role === 'guest' ? {} : { Authorization: 'Bearer test-token' },
      body: JSON.stringify({ date: '2026-12-13' }),
    });
    const response = await handleNHLPreview(request, { get: name => name === 'SUPABASE_URL' ? 'https://test.supabase.co' : 'test-key' }, fetcher);
    if (response.status !== status || upstream !== Number(role === 'owner')) throw new Error(`${role}: received ${response.status} with ${upstream} upstream calls`);
  }
});