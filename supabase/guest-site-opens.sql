begin;

create table if not exists public.guest_site_opens (
  session_id uuid primary key,
  open_count bigint not null default 1 check (open_count > 0),
  first_opened_at timestamptz not null default now(),
  last_opened_at timestamptz not null default now()
);
alter table public.guest_site_opens add column if not exists browser_id uuid;
alter table public.guest_site_opens enable row level security;
revoke all on public.guest_site_opens from public, anon, authenticated;

drop function if exists public.record_guest_site_open(uuid);
create or replace function public.record_guest_site_open(guest_session uuid, guest_browser uuid default null) returns void
language plpgsql security definer set search_path = ''
as $$
declare deduplicate_since timestamptz := now() - interval '30 seconds';
begin
  if auth.uid() is not null then return; end if;
  if guest_session is null then raise exception 'Guest session is required'; end if;
  insert into public.guest_site_opens as opens(session_id, browser_id) values (guest_session, guest_browser)
  on conflict (session_id) do update
    set browser_id = coalesce(opens.browser_id, excluded.browser_id),
      open_count = opens.open_count + (opens.last_opened_at < deduplicate_since)::integer,
      last_opened_at = case when opens.last_opened_at < deduplicate_since then now() else opens.last_opened_at end
    where opens.last_opened_at < deduplicate_since or (opens.browser_id is null and excluded.browser_id is not null);
end;
$$;
revoke all on function public.record_guest_site_open(uuid, uuid) from public, authenticated;
grant execute on function public.record_guest_site_open(uuid, uuid) to anon;

drop function if exists public.owner_guest_activity();
create or replace function public.owner_guest_activity()
returns table(sessions bigint, total_opens bigint, active_week bigint, last_opened_at timestamptz,
  browsers_today bigint, browsers_week bigint, browsers_month bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare eastern_today timestamp := date_trunc('day', now() at time zone 'America/New_York');
begin
  if coalesce(public.livewire_role(), '') not in ('owner', 'admin') then raise exception 'Admin access is required'; end if;
  return query select count(*), coalesce(sum(opens.open_count),0)::bigint,
    count(*) filter (where opens.last_opened_at > now() - interval '7 days'), max(opens.last_opened_at),
    count(distinct opens.browser_id) filter (where opens.last_opened_at >= (eastern_today at time zone 'America/New_York')),
    count(distinct opens.browser_id) filter (where opens.last_opened_at >= ((eastern_today - interval '6 days') at time zone 'America/New_York')),
    count(distinct opens.browser_id) filter (where opens.last_opened_at >= ((eastern_today - interval '29 days') at time zone 'America/New_York'))
  from public.guest_site_opens opens;
end;
$$;
revoke all on function public.owner_guest_activity() from public, anon;
grant execute on function public.owner_guest_activity() to authenticated;
notify pgrst, 'reload schema';
commit;
