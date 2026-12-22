begin;

alter table public.nba_push_deliveries drop constraint if exists nba_push_deliveries_kind_check;
alter table public.nba_push_deliveries add constraint nba_push_deliveries_kind_check
  check (kind in ('quarter', 'milestone', 'final-player', 'buzzer', 'pra'));

create table if not exists public.gamewire_nba_daily_triples (
  game_date date primary key,
  locked_at timestamptz not null,
  players jsonb not null check (jsonb_typeof(players) = 'array' and jsonb_array_length(players) <= 3)
);
alter table public.gamewire_nba_daily_triples enable row level security;
revoke all on public.gamewire_nba_daily_triples from public, anon, authenticated;
grant select on public.gamewire_nba_daily_triples to anon, authenticated;
drop policy if exists read_nba_daily_triples on public.gamewire_nba_daily_triples;
create policy read_nba_daily_triples on public.gamewire_nba_daily_triples for select to anon, authenticated using (true);

create or replace function public.gamewire_queue_nba_pra_reminder(observed_at timestamptz default now(), send_reminder boolean default true) returns void
language plpgsql security definer set search_path = '' as $$
declare
  local_time timestamp := timezone('America/New_York', observed_at);
  slate date := local_time::date;
  slot_hour integer := extract(hour from local_time);
  cutoff timestamptz := (slate + time '18:00') at time zone 'America/New_York';
begin
  if slot_hour not in (10, 18) then return; end if;

  if slot_hour = 18 then
    insert into public.gamewire_nba_daily_triples(game_date, locked_at, players)
    with forecasts as (
      select latest.event_id,
        case when latest.forecast_at <= cutoff then latest.payload else prior.payload end as payload
      from public.gamewire_nba_forecasts latest
      left join lateral (
        select revision.payload from public.gamewire_nba_simulation_revisions revision
        where latest.forecast_at > cutoff and revision.event_id = latest.event_id
          and revision.model_version = latest.model_version and revision.forecast_at <= cutoff
          and (revision.payload->>'kickoff')::timestamptz = latest.event_start
        order by revision.forecast_at desc limit 1
      ) prior on true
      where latest.model_version = 'nba-joint-bootstrap-v1'
        and latest.event_start >= (slate::timestamp at time zone 'America/New_York')
        and latest.event_start < ((slate + 1)::timestamp at time zone 'America/New_York')
    ), candidates as (
      select player->>'id' as id, (player #>> '{stats,pra,mean}')::numeric as pra, forecast.event_id,
        player || jsonb_build_object('eventId', forecast.event_id, 'kickoff', forecast.payload->>'kickoff',
          'team', side.team->>'abbr', 'opponent', side.opponent->>'abbr', 'forecastAt', forecast.payload->>'forecastAt') as player
      from forecasts forecast
      cross join lateral (values (forecast.payload->'away', forecast.payload->'home'),
        (forecast.payload->'home', forecast.payload->'away')) side(team, opponent)
      cross join lateral jsonb_array_elements(side.team->'players') as roster(player)
      where forecast.payload->>'status' = 'ready' and (player #>> '{stats,minutes,mean}')::numeric >= 10
        and jsonb_typeof(player #> '{stats,pra,mean}') = 'number'
    ), unique_players as (
      select distinct on (id) id, pra, player from candidates order by id, pra desc, event_id
    )
    select slate, cutoff, coalesce(jsonb_agg(player order by pra desc, id collate "C"), '[]'::jsonb)
    from (select * from unique_players order by pra desc, id collate "C" limit 3) ranked
    on conflict (game_date) do nothing;
  end if;

  if not send_reminder then return; end if;

  with queued as (
    insert into public.nba_push_states(event_id, state)
    select 'pra:' || slate || ':' || slot_hour, '{}'::jsonb
    where (slot_hour = 18 and exists (select 1 from public.gamewire_nba_daily_triples
        where game_date = slate and jsonb_array_length(players) > 0))
      or (slot_hour = 10 and exists (select 1 from public.gamewire_nba_forecasts
        where timezone('America/New_York', event_start)::date = slate and payload->>'status' = 'ready'))
    on conflict do nothing
    returning event_id
  )
  insert into public.nba_push_deliveries(event_id, alert_key, kind, user_id, endpoint, body, url)
  select queued.event_id, 'leaders', 'pra', subscription.user_id, subscription.endpoint,
    'See the top three projected NBA point, rebound and assist leaders.',
    'https://gamewire.us/#wire/nba/' || slate || '/pra'
  from queued cross join public.user_push_subscriptions subscription
  where subscription.notify_scores;
end $$;
revoke all on function public.gamewire_queue_nba_pra_reminder(timestamptz, boolean) from public, anon, authenticated;
grant execute on function public.gamewire_queue_nba_pra_reminder(timestamptz, boolean) to service_role;

select public.gamewire_queue_nba_pra_reminder((slot.local_time::date + time '18:00') at time zone 'America/New_York', false)
from (select timezone('America/New_York', now()) as local_time) slot
where slot.local_time::time >= time '18:00';

select cron.schedule('gamewire-nba-pra-reminders', '0 14,15,22,23 * * *', $job$
  select public.gamewire_queue_nba_pra_reminder();
$job$);

commit;