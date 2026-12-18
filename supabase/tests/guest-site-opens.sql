begin;
insert into auth.users(id,email,created_at) values
 ('f9503333-3333-4333-8333-333333333331','guest-owner@example.test',now()),
 ('f9503333-3333-4333-8333-333333333332','guest-member@example.test',now()),
 ('f9503333-3333-4333-8333-333333333333','guest-admin@example.test',now());
insert into public.livewire_roles(user_id,role,display_name) values
 ('f9503333-3333-4333-8333-333333333331','owner','Guest test owner'),
 ('f9503333-3333-4333-8333-333333333333','admin','Guest test admin');
select set_config('request.jwt.claim.sub','f9503333-3333-4333-8333-333333333331',true);
create temp table guest_browser_baseline on commit drop as select * from public.owner_guest_activity();
select set_config('request.jwt.claim.sub','',true);
set local role anon;
select public.record_guest_site_open('f9503333-3333-4333-8333-333333333339');
select public.record_guest_site_open('f9503333-3333-4333-8333-333333333339','f9503333-3333-4333-8333-333333333341');
select public.record_guest_site_open('f9503333-3333-4333-8333-333333333338','f9503333-3333-4333-8333-333333333341');
do $$ begin
  begin perform 1 from public.guest_site_opens; raise exception 'Guest read private table';
  exception when insufficient_privilege then null; end;
  begin perform public.owner_guest_activity(); raise exception 'Guest read aggregates';
  exception when insufficient_privilege then null; end;
end; $$;
reset role;
do $$ begin
  assert (select open_count=1 and browser_id='f9503333-3333-4333-8333-333333333341' from public.guest_site_opens where session_id='f9503333-3333-4333-8333-333333333339'), 'Rapid repeats link the browser without double-counting';
end; $$;
insert into public.guest_site_opens (session_id, browser_id, last_opened_at)
select session_id::uuid, browser_id::uuid,
  ((date_trunc('day', now() at time zone 'America/New_York') - age) at time zone 'America/New_York')
from (values
  ('f9503333-3333-4333-8333-333333333342','f9503333-3333-4333-8333-333333333342',interval '6 days'),
  ('f9503333-3333-4333-8333-333333333343','f9503333-3333-4333-8333-333333333343',interval '29 days'),
  ('f9503333-3333-4333-8333-333333333344','f9503333-3333-4333-8333-333333333344',interval '30 days'),
  ('f9503333-3333-4333-8333-333333333345',null,interval '0 days')
) as sample(session_id, browser_id, age);
update public.guest_site_opens set last_opened_at=now()-interval '31 minutes'
where session_id='f9503333-3333-4333-8333-333333333339';
set local role anon;
select public.record_guest_site_open('f9503333-3333-4333-8333-333333333339');
reset role;
do $$ begin
  assert (select open_count=2 from public.guest_site_opens where session_id='f9503333-3333-4333-8333-333333333339'), 'Later return counts';
end; $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','f9503333-3333-4333-8333-333333333332',true);
do $$ begin
  begin perform public.owner_guest_activity(); raise exception 'Member read aggregates';
  exception when raise_exception then if sqlerrm <> 'Admin access is required' then raise; end if; end;
end; $$;
select set_config('request.jwt.claim.sub','f9503333-3333-4333-8333-333333333333',true);
do $$ begin
  assert (select sessions>=1 and total_opens>=2 and active_week>=1 from public.owner_guest_activity()), 'Admin sees guest totals';
  begin perform 1 from public.guest_site_opens; raise exception 'Admin read private guest table';
  exception when insufficient_privilege then null; end;
end; $$;
select set_config('request.jwt.claim.sub','f9503333-3333-4333-8333-333333333331',true);
do $$ begin
  assert (select sessions>=1 and total_opens>=2 and active_week>=1 from public.owner_guest_activity()), 'Owner sees guest totals';
end; $$;
reset role;
do $$ begin
  assert (select activity.browsers_today=baseline.browsers_today+1 and activity.browsers_week=baseline.browsers_week+2
    and activity.browsers_month=baseline.browsers_month+3
    from public.owner_guest_activity() activity cross join guest_browser_baseline baseline), 'Browser counts deduplicate sessions, exclude legacy rows and respect Eastern date boundaries';
end; $$;
rollback;
