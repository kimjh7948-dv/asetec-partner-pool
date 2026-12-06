-- Apply after admin-attention.sql, then install staffing-alerts-cron.sql.
begin;

create schema if not exists pp_internal;
revoke all on schema pp_internal from public, anon, authenticated;

create table if not exists pp_internal.staffing_alerts (
  id bigint generated always as identity primary key,
  recipient uuid not null,
  offer_path text not null,
  kind text not null check (kind in ('reply', 'hold')),
  deadline_ms bigint not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient, offer_path, kind, deadline_ms)
);
alter table pp_internal.staffing_alerts enable row level security;

create or replace view pp_internal.staffing_alert_targets as
with active_projects as materialized (
  select path, data from public.docs
  where coll = 'projects' and coalesce(data->>'status', '준비') not in ('완료', '취소')
),
offers as (
  select d.path, d.data, p.data as project,
    case when d.data->>'staffingState' = 'held' then 'hold' else 'reply' end as kind,
    d.data->>'partnerId' as partner_id, d.data->>'partnerName' as partner_name,
    split_part(d.path, '/', 2) as offer_id, d.updated_by::text as actor
  from public.docs d join active_projects p on p.path = 'projects/' || (d.data->>'projectId')
  where d.coll = 'staffing_offers' and d.data->>'staffingState' in ('offered', 'held')
    and coalesce(nullif(d.data->>'end', ''), '9999-12-31') >= (statement_timestamp() at time zone 'Asia/Seoul')::date::text
  union all
  select d.path, d.data, p.data, 'reply', i.value->>'puid',
    coalesce(partner.data->>'name', i.value->>'name'), i.value->>'oid', null
  from active_projects p
  cross join lateral jsonb_array_elements(case when jsonb_typeof(p.data->'invites') = 'array'
    then p.data->'invites' else '[]'::jsonb end) i(value)
  join public.docs d on d.path = 'deals/' || (i.value->>'puid') || '/items/' || (i.value->>'oid')
  left join public.docs partner on partner.path = 'partners/' || (i.value->>'puid')
  where d.data->>'staffingState' is null and d.data->>'status' in ('제안', '협의중')
    and coalesce(d.data->>'lastMsgBy', case when d.data->>'status' = '제안' then 'admin' end) = 'admin'
    and coalesce(nullif(p.data->>'end', ''), '9999-12-31') >= (statement_timestamp() at time zone 'Asia/Seoul')::date::text
),
timestamps as (
  select offers.*, case when kind = 'hold' then data->>'heldUntil'
    else coalesce(nullif(data->>'lastMsgAt', ''), data->>'createdAt') end as event_ms
  from offers
),
deadlines as (
  select timestamps.*,
    case when event_ms ~ '^[1-9][0-9]{0,14}$' then event_ms::bigint
      + case when kind = 'reply' then 86400000 else 0 end end as deadline_ms
  from timestamps
),
admin_users as materialized (
  select u.id from auth.users u join public.admins a on a.email = lower(u.email)
)
select distinct on (d.path, d.kind, d.deadline_ms, owner.recipient)
  d.path as offer_path, d.kind, d.deadline_ms, owner.recipient,
  d.offer_id, d.partner_id, d.partner_name, coalesce(d.data->>'projectTitle', d.project->>'title') as title,
  d.data->>'role' as role
from deadlines d
cross join lateral (
  select a.id as recipient
  from unnest(array[d.project->>'notificationAdminId', d.project->>'by', d.actor]) with ordinality candidate(id, priority)
  join admin_users a on a.id::text = candidate.id
  order by candidate.priority limit 1
) owner
where d.deadline_ms <= floor(extract(epoch from statement_timestamp()) * 1000)::bigint
  + case when d.kind = 'hold' then 21600000 else 0 end
order by d.path, d.kind, d.deadline_ms, owner.recipient, d.project->>'title';

create or replace function pp_internal.collect_staffing_alerts() returns bigint
language sql security definer set search_path = pg_catalog as $$
  with inserted as (
    insert into pp_internal.staffing_alerts (recipient, offer_path, kind, deadline_ms)
    select recipient, offer_path, kind, deadline_ms from pp_internal.staffing_alert_targets
    on conflict (recipient, offer_path, kind, deadline_ms) do nothing
    returning id
  )
  select count(*) from inserted;
$$;
revoke all on function pp_internal.collect_staffing_alerts() from public, anon, authenticated;

create or replace function public.pp_admin_staffing_contacts() returns jsonb
language plpgsql stable security definer set search_path = pg_catalog as $$
begin
  if auth.uid() is null or not public.pp_is_admin() then
    raise exception '관리자만 담당자를 조회할 수 있습니다.' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'email', a.email) order by a.email), '[]'::jsonb)
    from auth.users u join public.admins a on a.email = lower(u.email));
end $$;

create or replace function public.pp_admin_staffing_alerts(p_offset integer default 0, p_read bigint default null) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare
  actor uuid := auth.uid();
  page_size constant integer := 20;
  result jsonb;
begin
  if actor is null or not public.pp_is_admin() then
    raise exception '관리자만 알림을 조회할 수 있습니다.' using errcode = '42501';
  end if;
  if p_read is not null then
    update pp_internal.staffing_alerts set read_at = statement_timestamp()
    where id = p_read and recipient = actor and read_at is null;
  end if;
  with active as materialized (
    select a.id, a.read_at, a.created_at, t.kind, t.deadline_ms, t.offer_id, t.partner_id, t.partner_name, t.title, t.role
    from pp_internal.staffing_alerts a
    join pp_internal.staffing_alert_targets t using (recipient, offer_path, kind, deadline_ms)
    where a.recipient = actor
  ), totals as (
    select count(*) as total, count(*) filter (where read_at is null) as unread,
      least(greatest(coalesce(p_offset, 0), 0), greatest((count(*) - 1) / page_size * page_size, 0)) as page_offset
    from active
  )
  select jsonb_build_object('total', t.total, 'unread', t.unread, 'offset', t.page_offset, 'pageSize', page_size,
    'asOf', floor(extract(epoch from statement_timestamp()) * 1000),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', a.id::text, 'kind', a.kind,
      'deadline', a.deadline_ms, 'offerId', a.offer_id, 'partnerId', a.partner_id, 'name', a.partner_name,
      'title', a.title, 'role', a.role, 'unread', a.read_at is null) order by a.created_at desc, a.id desc)
      from (select * from active order by created_at desc, id desc limit page_size offset t.page_offset) a), '[]'::jsonb))
  into result from totals t;
  return result;
end $$;

revoke all on function public.pp_admin_staffing_contacts() from public, anon;
revoke all on function public.pp_admin_staffing_alerts(integer, bigint) from public, anon;
grant execute on function public.pp_admin_staffing_contacts() to authenticated;
grant execute on function public.pp_admin_staffing_alerts(integer, bigint) to authenticated;

commit;
