begin;

create table if not exists public.guest_page_activity (
  session_id uuid not null,
  page text not null check (page in ('Wire', 'Players', 'Analyst', 'Gamewaire', 'Den', 'Profile')),
  views bigint not null default 0,
  foreground_ms bigint not null default 0,
  primary key (session_id, page)
);
alter table public.guest_page_activity enable row level security;
revoke all on public.guest_page_activity from public, anon, authenticated;

create or replace function public.record_guest_page_activity(guest_session uuid, page_name text, visible_ms integer, page_view boolean)
returns void language sql security definer set search_path = '' as $$
  insert into public.guest_page_activity as activity(session_id, page, views, foreground_ms)
  select guest_session, page_name, case when page_view then 1 else 0 end, visible_ms
  where guest_session is not null and visible_ms between 0 and 30000
  on conflict (session_id, page) do update set
    views = activity.views + excluded.views,
    foreground_ms = activity.foreground_ms + excluded.foreground_ms;
$$;
revoke all on function public.record_guest_page_activity(uuid, text, integer, boolean) from public, authenticated;
grant execute on function public.record_guest_page_activity(uuid, text, integer, boolean) to anon;

create or replace function public.owner_guest_page_activity()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.livewire_role(), '') not in ('owner', 'admin') then raise exception 'Admin access is required'; end if;
  return jsonb_build_object(
    'average_seconds', (select sum(foreground_ms) / nullif(count(distinct session_id), 0) / 1000
      from public.guest_page_activity),
    'pages', (select coalesce(jsonb_agg(ranked order by views desc, page), '[]'::jsonb)
      from (select page, sum(views) as views from public.guest_page_activity group by page having sum(views) > 0) ranked)
  );
end;
$$;
revoke all on function public.owner_guest_page_activity() from public, anon;
grant execute on function public.owner_guest_page_activity() to authenticated;
notify pgrst, 'reload schema';
commit;