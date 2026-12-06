-- Apply after staffing-alerts.sql. Only newly created alerts enqueue email.
begin;

create table if not exists pp_internal.staffing_email (
  alert_id bigint primary key references pp_internal.staffing_alerts(id) on delete cascade,
  link_token uuid not null unique default gen_random_uuid(),
  state text not null default 'pending' check (state in ('pending', 'sent', 'failed', 'skipped')),
  recipient_email text,
  claim_token uuid,
  lease_until timestamptz,
  next_attempt_at timestamptz not null default now(),
  first_attempt_at timestamptz,
  attempts integer not null default 0,
  sent_at timestamptz,
  provider_id text,
  last_error text
);
alter table pp_internal.staffing_email enable row level security;
create index if not exists staffing_email_pending_idx
  on pp_internal.staffing_email (next_attempt_at, alert_id) where state = 'pending';

create or replace function pp_internal.enqueue_staffing_email() returns trigger
language plpgsql security definer set search_path = pg_catalog as $$
begin
  insert into pp_internal.staffing_email (alert_id) values (new.id) on conflict do nothing;
  return new;
end $$;
revoke all on function pp_internal.enqueue_staffing_email() from public, anon, authenticated;
drop trigger if exists enqueue_staffing_email on pp_internal.staffing_alerts;
create trigger enqueue_staffing_email after insert on pp_internal.staffing_alerts
for each row execute function pp_internal.enqueue_staffing_email();

create or replace function public.pp_staffing_email_claim() returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  current_time_at timestamptz := statement_timestamp();
  now_ms bigint := floor(extract(epoch from current_time_at)*1000);
  delivery jsonb;
begin
  -- Resend stores idempotency keys for 24 hours. Stop before that boundary,
  -- even if a crash prevented us from saving the previous response.
  update pp_internal.staffing_email
  set state = 'failed', claim_token = null, lease_until = null, last_error = 'retry_window_closed'
  where state = 'pending' and coalesce(lease_until, '-infinity') <= current_time_at
    and (attempts >= 5 or first_attempt_at <= current_time_at - interval '20 hours');

  with eligible as materialized (
    select m.alert_id, lower(u.email) as email, a.kind, a.deadline_ms
    from pp_internal.staffing_email m
    join pp_internal.staffing_alerts a on a.id = m.alert_id
    join pp_internal.staffing_alert_targets t using (recipient, offer_path, kind, deadline_ms)
    join auth.users u on u.id = a.recipient
    where m.state = 'pending' and u.email_confirmed_at is not null
      and (m.recipient_email is null or m.recipient_email = lower(u.email))
      and (a.kind = 'reply' or a.deadline_ms > now_ms)
  ), skip_inactive as (
    update pp_internal.staffing_email m set state = 'skipped', claim_token = null, lease_until = null
    where m.state = 'pending' and coalesce(m.lease_until, '-infinity') <= current_time_at
      and not exists (select 1 from eligible e where e.alert_id = m.alert_id)
    returning m.alert_id
  ), candidate as (
    select m.alert_id, e.email, e.kind, e.deadline_ms
    from pp_internal.staffing_email m join eligible e on e.alert_id = m.alert_id
    where m.state = 'pending' and m.next_attempt_at <= current_time_at
      and coalesce(m.lease_until, '-infinity') <= current_time_at
    order by case when e.kind = 'hold' then 0 else 1 end, e.deadline_ms, m.alert_id
    for update of m skip locked limit 1
  ), claimed as (
    update pp_internal.staffing_email m
    set recipient_email = c.email, claim_token = gen_random_uuid(), lease_until = current_time_at + interval '4 minutes',
      first_attempt_at = coalesce(m.first_attempt_at, current_time_at), attempts = m.attempts + 1
    from candidate c where c.alert_id = m.alert_id
    returning m.alert_id, m.link_token, m.claim_token, m.recipient_email, c.kind, c.deadline_ms
  )
  select jsonb_build_object('id', alert_id::text, 'link', link_token, 'claim', claim_token,
    'email', recipient_email, 'kind', kind, 'deadline', deadline_ms)
  into delivery from claimed;
  return delivery;
end $$;

create or replace function public.pp_staffing_email_finish(
  p_alert bigint, p_claim uuid, p_result text, p_provider_id text default null, p_error text default null
) returns boolean
language plpgsql security definer set search_path = pg_catalog as $$
begin
  if p_result is null or p_result not in ('sent', 'retry', 'failed')
    or (p_result = 'sent' and coalesce(p_provider_id, '') !~ '^[0-9A-Fa-f-]{36}$') then
    raise exception 'Invalid email delivery result';
  end if;
  update pp_internal.staffing_email
  set state = case when p_result = 'retry' then
        case when attempts >= 5 then 'failed' else 'pending' end else p_result end,
    sent_at = case when p_result = 'sent' then statement_timestamp() end,
    provider_id = case when p_result = 'sent' then p_provider_id end,
    last_error = case when p_error ~ '^[a-z_0-9]{1,40}$' then p_error end,
    next_attempt_at = statement_timestamp() + (interval '5 minutes' * attempts),
    claim_token = null, lease_until = null
  where alert_id = p_alert and claim_token = p_claim and state = 'pending';
  return found;
end $$;

create or replace function public.pp_admin_staffing_email_link(p_link uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid := auth.uid();
  matched_id bigint;
  destination jsonb;
begin
  if actor is null or not public.pp_is_admin() then
    raise exception '관리자만 알림을 열 수 있습니다.' using errcode = '42501';
  end if;
  select a.id, jsonb_build_object('id', a.id::text, 'offerId', t.offer_id, 'partnerId', t.partner_id)
  into matched_id, destination
  from pp_internal.staffing_email m
  join pp_internal.staffing_alerts a on a.id = m.alert_id
  join pp_internal.staffing_alert_targets t using (recipient, offer_path, kind, deadline_ms)
  where m.link_token = p_link and a.recipient = actor
    and m.first_attempt_at is not null;
  if matched_id is not null then
    update pp_internal.staffing_alerts set read_at = statement_timestamp()
    where id = matched_id and recipient = actor and read_at is null;
  end if;
  return destination;
end $$;

revoke all on function public.pp_staffing_email_claim() from public, anon, authenticated;
revoke all on function public.pp_staffing_email_finish(bigint,uuid,text,text,text) from public, anon, authenticated;
revoke all on function public.pp_admin_staffing_email_link(uuid) from public, anon;
grant execute on function public.pp_staffing_email_claim() to service_role;
grant execute on function public.pp_staffing_email_finish(bigint,uuid,text,text,text) to service_role;
grant execute on function public.pp_admin_staffing_email_link(uuid) to authenticated;

commit;
