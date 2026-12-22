import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('Private simulation record grades NFL final team scores from the saved actuals array', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create function public.livewire_role() returns text language sql stable as $$
        select current_setting('test.livewire_role', true)
      $$;
      create table public.gamewire_game_forecasts (
        event_id text, model_version text, event_start timestamptz, forecast_at timestamptz,
        payload jsonb, actuals jsonb, settled_at timestamptz
      );
      create table public.gamewire_nba_forecasts (
        event_id text, model_version text, event_start timestamptz, forecast_at timestamptz,
        payload jsonb, actuals jsonb, settled_at timestamptz
      );
    `);
    const migration = readFileSync(new URL('../supabase/owner-simulation-record.sql', import.meta.url), 'utf8');
    await db.exec(migration);
    const games = [
      { home: 28, away: 21, actualHome: 31, actualAway: 24 },
      { home: 20, away: 27, actualHome: 30, actualAway: 24 },
      { home: 21, away: 20, actualHome: 17, actualAway: 17 },
      { home: 0, away: 0, actualHome: 21, actualAway: 17 },
    ];
    for (const [index, game] of games.entries()) {
      const eventId = String(index + 1), homeId = `home-${eventId}`, awayId = `away-${eventId}`;
      const payload = { status: 'ready', scenarios: [{ id: 'real', home: { id: homeId, score: { mean: game.home } },
        away: { id: awayId, score: { mean: game.away } } }] };
      const actuals = { teams: [{ id: awayId, points: game.actualAway }, { id: homeId, points: game.actualHome }] };
      await db.query(`insert into public.gamewire_game_forecasts values($1, 'model-v1', '2026-01-01', '2025-12-31', $2, $3, '2026-01-01')`,
        [eventId, payload, actuals]);
    }
    await db.query("select set_config('test.livewire_role', 'owner', false)");
    const result = await db.query('select public.owner_simulation_record() as record');
    assert.deepEqual(result.rows[0].record.find(row => row.sport === 'NFL'),
      { sport: 'NFL', wins: 1, losses: 1, ties: 1, ungraded: 1 });
    await db.query("select set_config('test.livewire_role', 'member', false)");
    await assert.rejects(db.query('select public.owner_simulation_record()'), /Owner access is required/);
  } finally {
    await db.close();
  }
});