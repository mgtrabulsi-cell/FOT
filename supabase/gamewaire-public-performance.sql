begin;

create or replace function public.gamewaire_pick_performance()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'wins', pg_catalog.count(*) filter (where pick.result = 'win'),
    'losses', pg_catalog.count(*) filter (where pick.result = 'loss'),
    'pushes', pg_catalog.count(*) filter (where pick.result = 'push'),
    'voids', pg_catalog.count(*) filter (where pick.result = 'void')
  )
  from public.gamewaire_picks as pick
  where pick.is_top_pick is true or pick.is_game_lean is true or pick.is_automatic is true;
$$;

revoke all on function public.gamewaire_pick_performance() from public, anon, authenticated;
grant execute on function public.gamewaire_pick_performance() to anon, authenticated;

notify pgrst, 'reload schema';
commit;