import assert from 'node:assert/strict';
import { basketFixture } from '../../../scripts/fixtures/nbaFirstBasket.ts';
import { firstBasketVersion, readFirstBasketReport } from '../_shared/nbaFirstBasket.ts';
import { handleFirstBasket } from './index.ts';

const now = Date.now(), iso = (offset: number) => new Date(now + offset * 3_600_000).toISOString();
const scope = { eventId: '401234567', homeTeamId: '1', awayTeamId: '2', kickoff: iso(2) };
const current = basketFixture(scope, iso(-2));
const old = basketFixture({ ...scope, eventId: '401234568', kickoff: iso(-5) }, iso(-8));
const secret = 'fixture-only-nba-first-basket-publisher';
const url = 'https://nba-fixture.supabase.co';
const env = new Map([
  ['SUPABASE_URL', url], ['SUPABASE_ANON_KEY', 'anon-fixture'], ['SUPABASE_SERVICE_ROLE_KEY', 'service-fixture'], ['NBA_FIRST_BASKET_PUBLISH_SECRET', secret],
]);
const archive = (games = [current]) => ({ version: firstBasketVersion, games });
const request = (token?: string, method = 'POST', body: unknown = scope) => new Request(`${url}/functions/v1/nba-first-basket`, {
  method, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify(body),
});

Deno.test('Guests, invalid tokens, and anonymous users never read the private archive', async () => {
  const fetcher: typeof fetch = (path, init) => {
    assert.match(String(path), /\/auth\/v1\/user$/);
    const token = new Headers(init?.headers).get('authorization');
    return Promise.resolve(token === 'Bearer anonymous'
      ? Response.json({ id: 'guest', is_anonymous: true }) : Response.json({ msg: 'Invalid token' }, { status: 401 }));
  };
  for (const token of [undefined, 'invalid', 'anonymous']) assert.equal((await handleFirstBasket(request(token), env, fetcher)).status, 401);
});

Deno.test('A signed-in member receives both markets, not the underlying private evidence', async () => {
  const fetcher: typeof fetch = (path, init) => {
    if (String(path).endsWith('/auth/v1/user')) return Promise.resolve(Response.json({ id: 'member', is_anonymous: false }));
    assert.match(String(path), /\/object\/authenticated\/nba-first-basket\/inputs.json$/);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer service-fixture');
    return Promise.resolve(Response.json(archive()));
  };
  const response = await handleFirstBasket(request('member'), env, fetcher);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const report = readFirstBasketReport(await response.json(), scope);
  assert.equal(report?.markets.fieldGoal.players.length, 8);
  assert.equal(report?.markets.points.players.length, 8);
  assert.equal(await (await handleFirstBasket(request('member', 'POST', { ...scope, kickoff: iso(3) }), env, fetcher)).json().then(body => body.report), null);
});

Deno.test('Only the publisher can update storage, and a partial refresh preserves the last verified games', async () => {
  let written = archive([current, old]);
  let writes = 0;
  const fetcher: typeof fetch = async (path, init) => {
    assert.match(String(path), /\/storage\/v1\/object\//);
    if (init?.method !== 'POST') return Response.json(written);
    assert.equal(new Headers(init.headers).get('x-upsert'), 'true');
    written = await new Request(url, { method: 'POST', body: init.body }).json();
    writes++;
    return Response.json({ Key: 'fixture' });
  };
  const refresh = basketFixture(scope, iso(-1));
  assert.equal((await handleFirstBasket(request('member', 'PUT', archive([refresh])), env, fetcher)).status, 401);
  assert.equal((await handleFirstBasket(request(secret, 'PUT', archive([{ ...refresh, capturedAt: iso(1) }])), env, fetcher)).status, 400);
  assert.equal((await handleFirstBasket(request(secret, 'PUT', archive([{ ...refresh, capturedAt: scope.kickoff }])), env, fetcher)).status, 400);
  assert.equal(writes, 0);
  const result = await handleFirstBasket(request(secret, 'PUT', archive([refresh])), env, fetcher);
  assert.deepEqual(await result.json(), { published: 1 });
  assert.deepEqual(written.games.map(game => game.capturedAt), [refresh.capturedAt, old.capturedAt]);
  assert.deepEqual(await (await handleFirstBasket(request(secret, 'PUT', archive()), env, fetcher)).json(), { published: 0 });
  assert.equal(writes, 1);
});
