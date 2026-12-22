import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('Guests and members can read only aggregate simulation results', async () => {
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
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      const result = await db.query('select public.simulation_record_by_sport() as record');
      assert.deepEqual(result.rows[0].record, [
        { sport: 'NBA', wins: 0, losses: 0, ties: 0 },
        { sport: 'NFL', wins: 1, losses: 1, ties: 1 },
      ]);
      await assert.rejects(db.query('select * from public.gamewire_game_forecasts'), /permission denied/);
      await db.exec('reset role');
    }
  } finally {
    await db.close();
  }
});