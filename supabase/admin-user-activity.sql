begin;

-- Retain the existing RPC names and result shapes for deployed clients.
create or replace function public.owner_user_activity()
returns table(user_id uuid, email text, display_name text, joined_at timestamptz, last_sign_in_at timestamptz,
  open_count bigint, last_opened_at timestamptz, notification_devices bigint, score_alert_devices bigint)
language plpgsql stable security definer set search_path = ''
as $$
#variable_conflict use_column
begin
  if coalesce(public.livewire_role(), '') not in ('owner', 'admin') then raise exception 'Admin access is required'; end if;
  return query
    select u.id, u.email::text, nullif(btrim(u.raw_user_meta_data->>'display_name'), ''), u.created_at, u.last_sign_in_at,
      coalesce(o.open_count, 0)::bigint, o.last_opened_at,
      coalesce(push.devices, 0)::bigint, coalesce(push.score_devices, 0)::bigint
    from auth.users u
    left join public.site_opens o on o.user_id = u.id
    left join (
      select user_id, count(*) as devices, count(*) filter (where notify_scores) as score_devices
      from public.user_push_subscriptions group by user_id
    ) push on push.user_id = u.id
    where u.deleted_at is null and not coalesce(u.is_anonymous, false)
    order by coalesce(o.open_count, 0) desc, u.created_at desc;
end;
$$;
revoke all on function public.owner_user_activity() from public, anon;
grant execute on function public.owner_user_activity() to authenticated;

alter table public.guest_site_opens add column if not exists browser_id uuid;
drop function if exists public.owner_guest_activity();
create or replace function public.owner_guest_activity()
returns table(sessions bigint, total_opens bigint, active_week bigint, last_opened_at timestamptz,
  browsers_today bigint, browsers_week bigint, browsers_month bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare eastern_today timestamp := date_trunc('day', now() at time zone 'America/New_York');
begin
  if coalesce(public.livewire_role(), '') not in ('owner', 'admin') then raise exception 'Admin access is required'; end if;
  return query select count(*), coalesce(sum(opens.open_count), 0)::bigint,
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
