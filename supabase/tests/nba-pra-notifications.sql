begin;

insert into auth.users(id,email) values ('c9503333-3333-4333-8333-333333333341','daily-triple@example.test');
insert into public.user_push_subscriptions(user_id,endpoint,subscription,notify_scores)
values ('c9503333-3333-4333-8333-333333333341','https://example.invalid/daily-triple','{}',true);

do $$
declare
  before_cutoff jsonb := '{"status":"ready","kickoff":"2001-07-15T00:00:00Z","forecastAt":"2001-07-14T21:59:00Z",
    "away":{"abbr":"AWY","players":[{"id":"2","stats":{"minutes":{"mean":30},"pra":{"mean":46}}},
      {"id":"1","stats":{"minutes":{"mean":30},"pra":{"mean":46}}},
      {"id":"9","stats":{"minutes":{"mean":9},"pra":{"mean":99}}}]},
    "home":{"abbr":"HME","players":[{"id":"1","stats":{"minutes":{"mean":15},"pra":{"mean":19}}},
      {"id":"3","stats":{"minutes":{"mean":25},"pra":{"mean":32}}},
      {"id":"4","stats":{"minutes":{"mean":20},"pra":{"mean":22}}}]}}';
  after_cutoff jsonb := jsonb_set(before_cutoff,'{home,players,2,stats,pra,mean}','90');
  frozen jsonb;
begin
  insert into public.gamewire_nba_forecasts(event_id,model_version,event_start,forecast_at,payload)
  values ('999000000341','nba-joint-bootstrap-v1','2001-07-15 00:00Z','2001-07-14 22:01Z',after_cutoff);
  insert into public.gamewire_nba_simulation_revisions(event_id,model_version,forecast_at,payload)
  values ('999000000341','nba-joint-bootstrap-v1','2001-07-14 21:59Z',before_cutoff);

  perform public.gamewire_queue_nba_pra_reminder('2001-07-14 14:00Z');
  assert not exists(select 1 from public.gamewire_nba_daily_triples where game_date='2001-07-14'), 'Morning reminder does not lock the slate';

  perform public.gamewire_queue_nba_pra_reminder('2001-07-14 22:02Z', false);
  select players into strict frozen from public.gamewire_nba_daily_triples where game_date='2001-07-14';
  assert (select locked_at='2001-07-14 22:00Z' from public.gamewire_nba_daily_triples where game_date='2001-07-14'), 'Use 6 p.m. EDT, not a fixed UTC hour';
  assert array[frozen #>> '{0,id}', frozen #>> '{1,id}', frozen #>> '{2,id}'] = array['1','2','3'], 'Deduplicate, order ties, and exclude low-minute and late projections';
  assert frozen #>> '{0,team}' = 'AWY' and frozen #>> '{0,opponent}' = 'HME', 'Preserve team labels';
  assert not exists(select 1 from public.nba_push_deliveries where event_id='pra:2001-07-14:18'), 'Deployment backfill does not send an alert';
  perform public.gamewire_queue_nba_pra_reminder('2001-07-14 22:02Z');
  assert (select count(*)=1 from public.nba_push_deliveries where event_id='pra:2001-07-14:18'
    and user_id='c9503333-3333-4333-8333-333333333341' and url='https://gamewire.us/#wire/nba/2001-07-14/pra'), 'Evening alert points to the locked slate';

  insert into public.gamewire_nba_forecasts(event_id,model_version,event_start,forecast_at,payload)
  values ('999000000342','nba-joint-bootstrap-v1','2001-07-15 00:00Z','2001-07-14 21:50Z',after_cutoff);
  perform public.gamewire_queue_nba_pra_reminder('2001-07-14 22:10Z');
  assert (select players=frozen from public.gamewire_nba_daily_triples where game_date='2001-07-14'), 'A repeat reminder never rewrites the daily picks';
  assert (select count(*)=1 from public.nba_push_deliveries where event_id='pra:2001-07-14:18'
    and user_id='c9503333-3333-4333-8333-333333333341'), 'The evening alert is deduplicated';
end $$;

set local role authenticated;
do $$ begin
  assert (select jsonb_array_length(players)=3 from public.gamewire_nba_daily_triples where game_date='2001-07-14'), 'Members can read the published picks';
  begin update public.gamewire_nba_daily_triples set players='[]' where game_date='2001-07-14';
    raise exception 'Member changed the snapshot'; exception when insufficient_privilege then null; end;
  begin perform public.gamewire_queue_nba_pra_reminder('2001-07-14 22:10Z');
    raise exception 'Member invoked the notification scheduler'; exception when insufficient_privilege then null; end;
end $$;

rollback;