begin;

create table if not exists public.angle_push_resends (
  angle_id uuid primary key references public.angles(id) on delete cascade,
  requested_at timestamptz not null
);
alter table public.angle_push_resends enable row level security;
revoke all on public.angle_push_resends from public, anon, authenticated;

create or replace function public.resend_angle_push(target_angle uuid) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  story public.angles%rowtype;
  queued integer;
begin
  if not exists (select 1 from public.livewire_roles where user_id = auth.uid() and role in ('owner', 'admin')) then
    raise exception 'Only admins can send Angle notifications' using errcode = '42501';
  end if;

  select * into story from public.angles
    where id = target_angle and status = 'published' and section = 'angle' for update;
  if not found then raise exception 'Choose an existing published Angle'; end if;

  if exists (select 1 from public.angle_push_resends
    where angle_id = target_angle and requested_at > now() - interval '5 minutes') then
    raise exception 'Wait five minutes before sending this Angle again';
  end if;

  insert into public.livewire_push_deliveries as delivery(angle_id, user_id, endpoint, subject, primary_theme)
    select story.id, user_id, endpoint, story.title, story.themes[1] from public.user_push_subscriptions
    on conflict (angle_id, endpoint) do update
      set user_id = excluded.user_id, subject = excluded.subject, primary_theme = excluded.primary_theme,
        delivered_at = null, attempts = 0, next_attempt_at = now(), last_error = null
      where delivery.delivered_at is not null;
  get diagnostics queued = row_count;

  if queued > 0 then
    insert into public.angle_push_resends values (story.id, now())
      on conflict (angle_id) do update set requested_at = excluded.requested_at;
  end if;
  return queued;
end;
$$;
revoke all on function public.resend_angle_push(uuid) from public, anon;
grant execute on function public.resend_angle_push(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
