import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

test('Public GamewAIre performance exposes aggregate counts without granting pick-row access', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create table public.gamewaire_picks (
        result text not null,
        is_top_pick boolean not null default false,
        is_game_lean boolean not null default false,
        is_automatic boolean not null default false
      );
      insert into public.gamewaire_picks (result,is_top_pick,is_game_lean,is_automatic) values
        ('win',true,false,false), ('win',false,true,false), ('loss',false,false,true),
        ('push',true,false,false), ('void',false,true,false), ('pending',true,false,false),
        ('win',false,false,false);
    `);
    const sql = readFileSync(new URL('../supabase/gamewaire-public-performance.sql', import.meta.url), 'utf8');
    await db.exec(sql);

    await db.exec('set role anon');
    const result = await db.query('select public.gamewaire_pick_performance() as record');
    assert.deepEqual(result.rows[0].record, { wins: 2, losses: 1, pushes: 1, voids: 1 });
    await assert.rejects(db.query('select result from public.gamewaire_picks'), /permission denied/);
    await db.exec('reset role');
  } finally {
    await db.close();
  }
});