create table if not exists public.nhl_game_simulations (
  event_id text not null,
  starts_at timestamptz not null,
  recorded_at timestamptz not null default now(),
  forecast jsonb not null,
  settled_at timestamptz,
  actual jsonb,
  primary key (event_id, starts_at),
  check (recorded_at < starts_at),
  check ((settled_at is null and actual is null) or (settled_at is not null and settled_at >= starts_at and actual is not null))
);

alter table public.nhl_game_simulations enable row level security;
revoke all on public.nhl_game_simulations from public, anon, authenticated;
grant select, insert, update on public.nhl_game_simulations to service_role;