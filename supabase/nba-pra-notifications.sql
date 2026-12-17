begin;

alter table public.nba_push_deliveries drop constraint if exists nba_push_deliveries_kind_check;
alter table public.nba_push_deliveries add constraint nba_push_deliveries_kind_check
  check (kind in ('quarter', 'milestone', 'final-player', 'buzzer', 'pra'));

select cron.schedule('gamewire-nba-pra-reminders', '0 14,15,22,23 * * *', $job$
  with slot as (
    select timezone('America/New_York', now()) as local_time
  ), queued as (
    insert into public.nba_push_states(event_id, state)
    select 'pra:' || local_time::date || ':' || extract(hour from local_time), '{}'::jsonb
    from slot
    where extract(hour from local_time) in (10, 18)
      and exists (select 1 from public.gamewire_nba_forecasts
        where timezone('America/New_York', event_start)::date = local_time::date
          and payload->>'status' = 'ready')
    on conflict do nothing
    returning event_id
  )
  insert into public.nba_push_deliveries(event_id, alert_key, kind, user_id, endpoint, body, url)
  select queued.event_id, 'leaders', 'pra', subscription.user_id, subscription.endpoint,
    'See the top three projected NBA point, rebound and assist leaders.',
    'https://gamewire.us/#wire/nba/' || slot.local_time::date || '/pra'
  from queued cross join slot cross join public.user_push_subscriptions subscription
  where subscription.notify_scores;
$job$);

commit;