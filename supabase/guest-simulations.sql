begin;

create table if not exists public.gamewire_guest_simulations (
  guest_id uuid not null,
  sport text not null check (sport in ('NFL', 'NBA')),
  claim_day date not null,
  event_id text not null check (event_id ~ '^[0-9]{1,12}$'),
  claimed_at timestamptz not null default now(),
  primary key (guest_id, sport, claim_day)
);

alter table public.gamewire_guest_simulations enable row level security;
revoke all on public.gamewire_guest_simulations from public, anon, authenticated;

create or replace function public.gamewire_claim_guest_simulation(target_guest uuid, target_sport text, target_event text, reserve boolean default true)
returns boolean language plpgsql security definer set search_path = '' as $$
declare eastern_day date := timezone('America/New_York', now())::date;
begin
  if reserve then
    insert into public.gamewire_guest_simulations(guest_id, sport, claim_day, event_id)
    values (target_guest, target_sport, eastern_day, target_event)
    on conflict (guest_id, sport, claim_day) do nothing;
  end if;

  return not exists (
    select 1 from public.gamewire_guest_simulations
    where guest_id = target_guest and sport = target_sport and claim_day = eastern_day and event_id <> target_event
  );
end;
$$;

revoke all on function public.gamewire_claim_guest_simulation(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.gamewire_claim_guest_simulation(uuid, text, text, boolean) to service_role;

commit;