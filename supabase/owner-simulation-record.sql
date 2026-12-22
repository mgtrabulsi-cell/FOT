begin;

create or replace function public.nba_saved_overtime_margin(forecast jsonb) returns integer
language plpgsql immutable strict set search_path = '' as $$
declare
  seed text := 'nba-overtime:' || (forecast->>'eventId') || ':' || (forecast->>'kickoff');
  state bigint := 2166136261;
  mixed bigint;
  draw double precision;
  total double precision;
  expected double precision;
  scores integer[] := array[0, 0];
  means double precision[] := array[(forecast #>> '{home,score,mean}')::double precision, (forecast #>> '{away,score,mean}')::double precision];
begin
  if seed is null or means[1] is null or means[2] is null then return null; end if;
  for idx in 1..length(seed) loop
    state := ((state # ascii(substr(seed, idx, 1))) * 16777619) & 4294967295;
  end loop;
  for period in 1..10 loop
    for side in 1..2 loop
      total := 0;
      for sample in 1..4 loop
        state := (state + 1831565813) & 4294967295;
        mixed := ((state # (state >> 15)) * (state | 1)::numeric % 4294967296)::bigint;
        mixed := mixed # ((mixed + (((mixed # (mixed >> 7)) * (mixed | 61)::numeric % 4294967296)::bigint)) & 4294967295);
        draw := (mixed # (mixed >> 14))::double precision / 4294967296;
        total := total + draw;
      end loop;
      expected := means[side] * 5 / 48;
      scores[side] := scores[side] + greatest(0, floor(expected + (total - 2) * sqrt(3 * expected) + 0.5)::integer);
    end loop;
    if scores[1] <> scores[2] then return scores[1] - scores[2]; end if;
  end loop;
  state := (state + 1831565813) & 4294967295;
  mixed := ((state # (state >> 15)) * (state | 1)::numeric % 4294967296)::bigint;
  mixed := mixed # ((mixed + (((mixed # (mixed >> 7)) * (mixed | 61)::numeric % 4294967296)::bigint)) & 4294967295);
  draw := (mixed # (mixed >> 14))::double precision / 4294967296;
  return case when draw < (forecast #>> '{home,winProbability}')::double precision then 1 else -1 end;
end;
$$;
revoke all on function public.nba_saved_overtime_margin(jsonb) from public, anon, authenticated;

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
        (select (team->>'points')::numeric from jsonb_array_elements(coalesce(actuals->'teams','[]'::jsonb)) as teams(team)
          where team->>'id' = scenario #>> '{home,id}' limit 1) -
        (select (team->>'points')::numeric from jsonb_array_elements(coalesce(actuals->'teams','[]'::jsonb)) as teams(team)
          where team->>'id' = scenario #>> '{away,id}' limit 1) as actual
      from nfl left join lateral (
        select scenario from jsonb_array_elements(payload->'scenarios') scenario
        where scenario->>'issue' is null and scenario->>'home' is not null and scenario->>'away' is not null
          and (payload->>'qbMatchup' is null or scenario->>'id' = payload #>> '{qbMatchup,scenarioId}') limit 1
      ) chosen on true
      union all
      select 'NBA', coalesce(nullif(round((payload #>> '{home,score,mean}')::numeric) - round((payload #>> '{away,score,mean}')::numeric), 0), public.nba_saved_overtime_margin(payload)),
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