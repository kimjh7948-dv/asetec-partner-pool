-- Apply after staffing-settlement.sql. Dashboard reads only.
begin;

create or replace function public.pp_admin_attention(p_month text,p_offsets jsonb default '{}'::jsonb)
returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare
  report jsonb;
  report_at bigint := floor(extract(epoch from statement_timestamp())*1000);
  seoul_day date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  month_start date;
  month_end date;
  page_size constant integer := 4;
begin
  if auth.uid() is null or not public.pp_is_admin() then
    raise exception '관리자 현황판을 조회할 권한이 없습니다.' using errcode='42501';
  end if;
  if coalesce(p_month,'') !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then
    raise exception '정산월을 확인해 주세요.';
  end if;
  month_start := (p_month||'-01')::date;
  month_end := (month_start+interval '1 month -1 day')::date;

  with open_projects as materialized (
    select path,data from public.docs
    where coll='projects' and coalesce(data->>'status','준비') not in ('완료','취소')
  ),
  role_offers as materialized (
    select o.path,o.data
    from public.docs o join open_projects p on p.path='projects/'||(o.data->>'projectId')
    where o.coll='staffing_offers' and o.data->>'staffingState' in ('offered','held')
      and coalesce(nullif(o.data->>'end',''),'9999-12-31')>=seoul_day::text
  ),
  reply_items as (
    select 'reply'::text as queue,o.path as ordering_id,
      coalesce((o.data->>'lastMsgAt')::bigint,(o.data->>'createdAt')::bigint,report_at) as priority,
      jsonb_build_object('offerId',split_part(o.path,'/',2),'partnerId',o.data->>'partnerId',
        'title',o.data->>'projectTitle','role',o.data->>'role','name',o.data->>'partnerName',
        'at',coalesce(o.data->'lastMsgAt',o.data->'createdAt')) as item
    from role_offers o where o.data->>'staffingState'='offered'
    union all
    select distinct 'reply',o.path,
      coalesce(case when o.data->>'lastMsgAt' ~ '^[0-9]{1,16}$' then (o.data->>'lastMsgAt')::bigint end,
        floor(extract(epoch from o.updated_at)*1000)::bigint),
      jsonb_build_object('offerId',a.value->>'oid','partnerId',a.value->>'puid',
        'title',o.data->>'projectTitle','role',o.data->>'role',
        'name',coalesce(partner.data->>'name',a.value->>'name'),
        'at',case when o.data->>'lastMsgAt' ~ '^[0-9]{1,16}$' then (o.data->>'lastMsgAt')::bigint end)
    from open_projects p
    cross join lateral jsonb_array_elements(case when jsonb_typeof(p.data->'invites')='array' then p.data->'invites' else '[]'::jsonb end) a(value)
    join public.docs o on o.path='deals/'||(a.value->>'puid')||'/items/'||(a.value->>'oid')
    left join public.docs partner on partner.path='partners/'||(a.value->>'puid')
    where o.data->>'staffingState' is null and o.data->>'status' in ('제안','협의중')
      and coalesce(o.data->>'lastMsgBy',case when o.data->>'status'='제안' then 'admin' end)='admin'
      and coalesce(nullif(p.data->>'end',''),'9999-12-31')>=seoul_day::text
  ),
  hold_items as (
    select 'hold'::text as queue,path as ordering_id,(data->>'heldUntil')::bigint as priority,
      jsonb_build_object('offerId',split_part(path,'/',2),'partnerId',data->>'partnerId',
        'title',data->>'projectTitle','role',data->>'role','name',data->>'partnerName',
        'until',(data->>'heldUntil')::bigint) as item
    from role_offers
    where data->>'staffingState'='held' and (data->>'heldUntil')::bigint<=report_at+21600000
  ),
  working_contracts as materialized (
    select split_part(path,'/',2) as id,data
    from public.docs where coll='contracts' and data->>'status' in ('체결','변경','종료')
  ),
  inspection_items as (
    select 'inspection'::text as queue,w.path as ordering_id,
      coalesce(case when w.data->>'at' ~ '^[0-9]{1,16}$' then (w.data->>'at')::bigint end,
        floor(extract(epoch from w.updated_at)*1000)::bigint) as priority,
      jsonb_build_object('contractId',c.id,'recordId',split_part(w.path,'/',4),
        'title',c.data->>'projectTitle','name',c.data->>'partnerName',
        'recordTitle',w.data->>'title','date',w.data->>'date',
        'reapproval',w.data->>'status'='승인') as item
    from working_contracts c join public.docs w
      on w.coll='work/'||(c.data->>'partnerId')||'/dlv' and w.data->>'contractId'=c.id
    where coalesce(w.data->>'status','제출')='제출'
      or (w.data->>'status'='승인' and w.data->>'approvalVersion' is distinct from '1')
  ),
  existing_settlements as materialized (
    select distinct on (data->>'contractId') data->>'contractId' as contract_id,data
    from public.docs
    where coll='settlements' and data->>'month'=p_month
    order by data->>'contractId',(data->>'status'='지급완료') desc nulls last,path
  ),
  settlement_quotes as materialized (
    select c.id,c.data,ex.data as existing,public.pp_monthly_statement(c.id,p_month) as quote
    from working_contracts c left join existing_settlements ex on ex.contract_id=c.id
    where month_start<=seoul_day
      and coalesce(nullif(c.data->>'start',''),'0001-01-01')<=least(month_end,seoul_day)::text
      and coalesce(nullif(c.data->>'end',''),'9999-12-31')>=month_start::text
      and ex.data->>'status' is distinct from '지급완료'
  ),
  settlement_items as (
    select 'settlement'::text as queue,id as ordering_id,
      case when existing->>'status'='확정' then 0 else 1 end::bigint as priority,
      jsonb_build_object('contractId',id,'month',p_month,'title',data->>'projectTitle',
        'name',data->>'partnerName','role',data->>'role',
        'reasons',case when jsonb_array_length(quote->'blocked')>0 then quote->'blocked'
          else '["정산 근거 변경 · 재확정 필요"]'::jsonb end) as item
    from settlement_quotes
    where jsonb_array_length(quote->'blocked')>0
      or (existing->>'status'='확정' and existing->>'basisVersion' is distinct from quote->>'basisVersion')
  ),
  ranked as (
    select queue,item,row_number() over(partition by queue order by priority,ordering_id) as rownum
    from (
      select * from reply_items union all select * from hold_items
      union all select * from inspection_items union all select * from settlement_items
    ) combined
  ),
  offsets as (
    select q.queue,case when (p_offsets->>q.queue) ~ '^[0-9]{1,8}$' then (p_offsets->>q.queue)::integer else 0 end as requested
    from (values ('reply'),('hold'),('inspection'),('settlement')) q(queue)
  ),
  effective_page as (
    select o.queue,count(r.rownum) as amount,
      least(o.requested,greatest(0,(count(r.rownum)-1)/page_size*page_size)) as offset_value
    from offsets o left join ranked r using(queue)
    group by o.queue,o.requested
  )
  select jsonb_object_agg(e.queue,jsonb_build_object('count',e.amount,'offset',e.offset_value,'rows',
    coalesce((select jsonb_agg(r.item order by r.rownum) from ranked r
      where r.queue=e.queue and r.rownum>e.offset_value and r.rownum<=e.offset_value+page_size),'[]'::jsonb)))
  into report from effective_page e;

  return jsonb_build_object('asOf',report_at,'month',p_month,'pageSize',page_size,'queues',report);
end $$;

revoke all on function public.pp_admin_attention(text,jsonb) from public,anon;
grant execute on function public.pp_admin_attention(text,jsonb) to authenticated;

commit;