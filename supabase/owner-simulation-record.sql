begin;

create or replace function public.owner_simulation_record() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.livewire_role(), '') <> 'owner' then raise exception 'Owner access is required'; end if;
  return (
    with nfl as (
      select distinct on (event_id) * from public.gamewire_game_forecasts
      where settled_at is not null and forecast_at < event_start and payload->>'status' = 'ready'
      order by event_id, forecast_at desc, model_version desc
    ), games as (
      select 'NFL' as sport,
        case when round((scenario #>> '{home,score,mean}')::numeric) <> round((scenario #>> '{away,score,mean}')::numeric)
          then round((scenario #>> '{home,score,mean}')::numeric) - round((scenario #>> '{away,score,mean}')::numeric)
          when scenario #>> '{projectedOvertime,source}' is distinct from 'archive-extension'
          then (scenario #>> '{projectedOvertime,home}')::numeric - (scenario #>> '{projectedOvertime,away}')::numeric end as projected,
        (actuals->'teams'->(scenario #>> '{home,id}')->>'points')::numeric -
          (actuals->'teams'->(scenario #>> '{away,id}')->>'points')::numeric as actual
      from nfl left join lateral (
        select scenario from jsonb_array_elements(payload->'scenarios') scenario
        where scenario->>'issue' is null and scenario->>'home' is not null and scenario->>'away' is not null
          and (payload->>'qbMatchup' is null or scenario->>'id' = payload #>> '{qbMatchup,scenarioId}') limit 1
      ) chosen on true
      union all
      select 'NBA', round((payload #>> '{home,score,mean}')::numeric) - round((payload #>> '{away,score,mean}')::numeric),
        (actuals #>> '{home,score}')::numeric - (actuals #>> '{away,score}')::numeric
      from (select distinct on (event_id) * from public.gamewire_nba_forecasts
        where settled_at is not null and forecast_at < event_start and payload->>'status' = 'ready'
        order by event_id, forecast_at desc, model_version desc) saved
    )
    select jsonb_agg(summary order by sport) from (
      select leagues.sport, count(*) filter (where sign(projected) = sign(actual) and actual <> 0) as wins,
        count(*) filter (where projected * actual < 0) as losses,
        count(*) filter (where actual = 0) as ties,
        count(*) filter (where games.sport is not null and (actual is null or (actual <> 0 and coalesce(projected, 0) = 0))) as ungraded
      from (values ('NBA'), ('NFL')) leagues(sport) left join games using (sport) group by leagues.sport
    ) summary
  );
end;
$$;
revoke all on function public.owner_simulation_record() from public, anon;
grant execute on function public.owner_simulation_record() to authenticated;
notify pgrst, 'reload schema';
commit;