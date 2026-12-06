-- Applies after staffing-workflow.sql. All existing document read policies stay in place.
begin;

create or replace function public.pp_delivery_guard() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare
  before_path text := case when tg_op <> 'INSERT' then old.path else '' end;
  after_path text := case when tg_op <> 'DELETE' then new.path else '' end;
  target text := coalesce(nullif(after_path,''), before_path);
  browser_role boolean := current_user in ('authenticated','anon');
  actor uuid := auth.uid();
  admin boolean := public.pp_is_admin();
  agreement jsonb;
  assignment jsonb;
  link text;
  kind text;
  signed_status text;
begin
  if (before_path ~ '^settlements/' or after_path ~ '^settlements/') then
    if browser_role then raise exception '정산 메뉴에서 확정·지급·정정을 처리해 주세요.' using errcode='42501'; end if;
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;

  if before_path ~ '^contracts/[^/]+$' or after_path ~ '^contracts/[^/]+$' then
    perform pg_advisory_xact_lock(31722, 2);
    if tg_op='UPDATE' and before_path<>after_path then
      raise exception '계약 번호를 변경할 수 없습니다.';
    end if;
    if tg_op='DELETE' then
      if exists(select 1 from public.docs where coll='settlements' and data->>'contractId'=split_part(before_path,'/',2)) then
        raise exception '정산 기록이 연결된 계약은 삭제할 수 없습니다.';
      end if;
      return old;
    end if;
    link := new.data->>'dealOid';
    if tg_op='UPDATE' and coalesce(old.data->>'dealOid','') ~ '^s_' and (
      (new.data->>'dealOid',new.data->>'partnerId',new.data->>'projectId') is distinct from
      (old.data->>'dealOid',old.data->>'partnerId',old.data->>'projectId')
    ) then raise exception '확정 배정에 연결된 계약의 파트너·프로젝트는 변경할 수 없습니다.'; end if;
    if link ~ '^s_' then
      select data into assignment from public.docs where path='staffing_offers/'||link;
      if assignment is null or assignment->>'staffingState'<>'confirmed'
        or (new.data->>'partnerId',new.data->>'projectId') is distinct from
        (assignment->>'partnerId',assignment->>'projectId') then
        raise exception '확정 배정과 계약의 파트너·프로젝트가 일치해야 합니다.';
      end if;
      if coalesce(new.data->>'start','')='' or coalesce(new.data->>'end','')=''
        or new.data->>'start'<assignment->>'start' or new.data->>'end'>assignment->>'end'
        or new.data->>'start'>new.data->>'end' then
        raise exception '계약 기간은 확정 투입 기간 안에서 입력해 주세요.';
      end if;
      if tg_op='INSERT' and exists(select 1 from public.docs where coll='contracts' and path<>new.path and data->>'dealOid'=link) then
        raise exception '이미 이 배정의 계약이 있습니다. 기존 계약을 열어 주세요.';
      end if;
      if tg_op='UPDATE' and old.data->>'dealOid' is distinct from link
        and exists(select 1 from public.docs where coll='contracts' and path<>old.path and data->>'dealOid'=link) then
        raise exception '이미 이 배정의 계약이 있습니다.';
      end if;
    end if;
    return new;
  end if;

  if before_path !~ '^work/[^/]+/(att|logs|dlv)/[^/]+$' and after_path !~ '^work/[^/]+/(att|logs|dlv)/[^/]+$' then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;

  perform pg_advisory_xact_lock(31722, 2);
  if not browser_role and actor is null then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;

  if tg_op<>'INSERT' and old.data->>'status'='승인' and old.data->>'approvalVersion'='1' then
    raise exception '승인된 실적·검수 기록은 원본을 보존합니다.';
  end if;
  if tg_op='DELETE' then return old; end if;
  if tg_op='UPDATE' and (old.path<>new.path or old.data->>'contractId' is distinct from new.data->>'contractId') then
    raise exception '기록을 다른 계약으로 옮길 수 없습니다.';
  end if;
  select data into agreement from public.docs where path='contracts/'||(new.data->>'contractId');
  if agreement is null or agreement->>'partnerId' is distinct from split_part(target,'/',2)
    or agreement->>'status' not in ('체결','변경','종료') then
    raise exception '기록을 등록할 수 있는 계약을 확인해 주세요.';
  end if;
  if coalesce(new.data->>'date','') !~ '^\d{4}-\d{2}-\d{2}$'
     or (agreement->>'start'<>'' and new.data->>'date'<agreement->>'start')
     or (agreement->>'end'<>'' and new.data->>'date'>agreement->>'end') then
    raise exception '계약 기간 안의 기록 일자를 입력해 주세요.';
  end if;
  perform (new.data->>'date')::date;
  kind := split_part(target,'/',3);
  if (kind='att' and case when coalesce(new.data->>'manDays','') ~ '^\d{1,5}(\.\d{1,2})?$' then (new.data->>'manDays')::numeric<=0 else true end)
    or (kind='logs' and case when coalesce(new.data->>'days','') ~ '^\d{1,5}(\.\d{1,2})?$' then (new.data->>'days')::numeric<=0 else true end)
    or (kind='dlv' and nullif(trim(new.data->>'title'),'') is null)
    or (kind='dlv' and nullif(new.data->>'amount','') is not null and new.data->>'amount' !~ '^\d{1,12}$') then
    raise exception '출역·업무일지·검수의 필수 내역을 확인해 주세요.';
  end if;
  signed_status := new.data->>'status';
  if signed_status in ('승인','반려') and not admin then
    raise exception '출역·업무일지·검수는 승인 담당자가 처리합니다.' using errcode='42501';
  end if;
  new.data := (new.data - 'reviewedBy' - 'reviewedAt' - 'approvalVersion') || jsonb_build_object('projectId',agreement->>'projectId');
  if signed_status in ('승인','반려') then
    if tg_op<>'UPDATE' then raise exception '먼저 실적 또는 산출물을 제출해 주세요.'; end if;
    if signed_status='반려' and nullif(trim(new.data->>'reason'),'') is null then
      raise exception '반려 사유를 입력해 주세요.';
    end if;
    new.data := new.data || jsonb_build_object('reviewedBy',actor,'reviewedAt',floor(extract(epoch from clock_timestamp())*1000),'approvalVersion',1);
  elsif signed_status='제출' then
    new.data := new.data - 'reason';
  else
    raise exception '지원하지 않는 실적 상태입니다.';
  end if;
  return new;
end $$;

drop trigger if exists pp_delivery_guard on public.docs;
create trigger pp_delivery_guard before insert or update or delete on public.docs
for each row execute function public.pp_delivery_guard();

create or replace function public.pp_monthly_statement(p_contract text,p_month text)
returns jsonb language plpgsql set search_path = pg_catalog, public as $$
declare
  c jsonb;
  record_row record;
  result jsonb;
  first_day date;
  last_day date;
  work_kind text;
  need_work boolean;
  need_inspection boolean;
  proof jsonb := '[]';
  blockers text[] := array[]::text[];
  pending_work integer := 0;
  pending_inspection integer := 0;
  approved_work integer := 0;
  approved_inspection integer := 0;
  qty numeric := 0;
  inspected_amount numeric := 0;
  unit_price numeric;
  gross numeric := 0;
  income_tax numeric := 0;
  local_tax numeric := 0;
  vat numeric := 0;
  tax_note text;
  basis text;
begin
  if coalesce(p_month,'') !~ '^\d{4}-(0[1-9]|1[0-2])$' or coalesce(p_contract,'') !~ '^[A-Za-z0-9_-]{1,100}$' then
    raise exception '정산월과 계약을 확인해 주세요.';
  end if;
  first_day := (p_month||'-01')::date;
  last_day := (first_day+interval '1 month -1 day')::date;
  select data into c from public.docs where path='contracts/'||p_contract;
  if c is null or c->>'status' not in ('체결','변경','종료')
    or (nullif(c->>'start','') is not null and c->>'start'>last_day::text)
    or (nullif(c->>'end','') is not null and c->>'end'<first_day::text) then
    return jsonb_build_object('blocked',jsonb_build_array('해당 월에 정산할 수 있는 계약이 없습니다.'));
  end if;
  work_kind := case when c->>'type'='free' then 'logs' else 'att' end;
  need_work := c->>'unit' in ('일','월') or c->>'type'='daily';
  need_inspection := c->>'unit' in ('기성','마일스톤') or coalesce(c->>'dealOid','') ~ '^s_';
  unit_price := case when coalesce(c->>'unitPrice','') ~ '^\d{1,12}(\.\d{1,2})?$' then (c->>'unitPrice')::numeric else 0 end;
  for record_row in
    select path, data, coll='work/'||(c->>'partnerId')||'/'||work_kind as is_work
    from public.docs
    where coll in ('work/'||(c->>'partnerId')||'/'||work_kind,'work/'||(c->>'partnerId')||'/dlv')
      and data->>'contractId'=p_contract
      and (data->>'date' between first_day::text and last_day::text or nullif(data->>'date','') is null)
    order by path
  loop
    if (nullif(c->>'start','') is not null and record_row.data->>'date'<c->>'start')
      or (nullif(c->>'end','') is not null and record_row.data->>'date'>c->>'end') then
      if not ('계약 기간 밖의 기록이 있습니다.'=any(blockers)) then
        blockers := array_append(blockers,'계약 기간 밖의 기록이 있습니다.');
      end if;
      continue;
    end if;
    if record_row.data->>'status' is distinct from '승인'
       or record_row.data->>'approvalVersion' is distinct from '1'
       or nullif(record_row.data->>'date','') is null then
      if record_row.is_work then pending_work := pending_work+1;
      else pending_inspection := pending_inspection+1; end if;
      continue;
    end if;
    if record_row.is_work then
      approved_work := approved_work+1;
      qty := qty+(record_row.data->>case when work_kind='logs' then 'days' else 'manDays' end)::numeric;
    else
      approved_inspection := approved_inspection+1;
      inspected_amount := inspected_amount+coalesce((record_row.data->>'amount')::numeric,0);
    end if;
    proof := proof || jsonb_build_array(jsonb_build_object(
      'path',record_row.path,'date',record_row.data->>'date','reviewedAt',record_row.data->'reviewedAt',
      'reviewedBy',record_row.data->>'reviewedBy','days',coalesce(record_row.data->'days',record_row.data->'manDays'),
      'amount',record_row.data->'amount'));
  end loop;
  if need_work and (approved_work=0 or qty<=0) then blockers := array_append(blockers,'승인된 출역·업무일지가 없습니다.'); end if;
  if pending_work>0 then blockers := array_append(blockers,format('승인하지 않은 출역·업무일지 %s건',pending_work)); end if;
  if need_inspection and approved_inspection=0 then blockers := array_append(blockers,'승인된 검수 기록이 없습니다.'); end if;
  if pending_inspection>0 then blockers := array_append(blockers,format('승인하지 않은 검수 기록 %s건',pending_inspection)); end if;
  if need_work and unit_price<=0 then blockers := array_append(blockers,'계약 단가가 없습니다.'); end if;
  if c->>'unit' in ('마일스톤','기성') and approved_inspection>0 and inspected_amount<=0 then
    blockers := array_append(blockers,'승인된 검수에 지급 근거 금액이 없습니다.');
  end if;

  case c->>'unit'
    when '일' then gross:=round(unit_price*qty); basis:=format('%s × %s일',unit_price,qty);
    when '월' then gross:=unit_price; basis:='월 고정';
    when '마일스톤' then gross:=round(inspected_amount); basis:='승인된 마일스톤 검수 금액 합계';
    when '기성' then gross:=round(inspected_amount); basis:='승인된 기성 검수 금액 합계';
    else blockers:=array_append(blockers,'지원하지 않는 계약 정산 단위입니다.');
  end case;

  -- Match the existing estimate rules. Corrections can record reviewed amounts separately.
  case c->>'type'
    when 'daily' then
      income_tax:=round(floor(greatest(0,(case when c->>'unit'='일' then unit_price when qty>0 then gross/qty else 0 end)-150000)*0.06*0.45/10)*10*qty);
      if income_tax<1000 then income_tax:=0; end if;
      local_tax:=floor(income_tax/100)*10;
      tax_note:='일용근로 원천세 예상액 · 회계 담당자 확인';
    when 'free' then
      income_tax:=floor(gross*0.03/10)*10;
      local_tax:=floor(income_tax/100)*10;
      tax_note:='사업소득 원천징수 예상액 · 회계 담당자 확인';
    when 'sub' then vat:=round(gross*0.1); tax_note:='부가세 예상액 · 회계 담당자 확인';
    else blockers:=array_append(blockers,'지원하지 않는 계약 유형입니다.');
  end case;
  result := jsonb_build_object('entity',coalesce(c->>'entity','아세테크'),'month',p_month,'contractId',p_contract,
    'partnerId',c->>'partnerId','partnerName',c->>'partnerName','projectId',c->>'projectId','projectTitle',c->>'projectTitle',
    'dealOid',c->>'dealOid','type',c->>'type','unit',c->>'unit','qty',qty,'unitPrice',unit_price,'basis',basis,
    'gross',gross,'incomeTax',income_tax,'localTax',local_tax,'vat',vat,'net',gross-income_tax-local_tax,
    'payable',gross-income_tax-local_tax+vat,'taxNote',tax_note,'approvalProof',proof,
    'approvedWork',approved_work,'approvedInspection',approved_inspection,'blocked',to_jsonb(blockers));
  return result || jsonb_build_object('basisVersion',md5(result::text));
end $$;
revoke all on function public.pp_monthly_statement(text,text) from public,anon,authenticated;

create or replace function public.pp_settlement_action(p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  actor uuid := auth.uid();
  now_ms bigint;
  request jsonb;
  current_statement jsonb;
  calculated jsonb;
  latest jsonb;
  changes jsonb;
  result jsonb := '[]';
  target text := 'settlements/'||(p_data->>'id');
  existing_path text;
  correction_path text;
  amount_key text;
  revision integer;
  reason text;
begin
  if actor is null or not public.pp_is_admin() then
    raise exception '정산 담당자 권한이 필요합니다.' using errcode='42501';
  end if;
  if p_action not in ('preview','confirm','paid','correct') or p_action is null then
    raise exception '지원하지 않는 정산 작업입니다.';
  end if;
  if p_action<>'preview' then perform pg_advisory_xact_lock(31722,2); end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000);
  if p_action in ('preview','confirm') then
    if jsonb_typeof(p_data->'rows') is distinct from 'array' then raise exception '대상 계약을 선택해 주세요.'; end if;
    if jsonb_array_length(p_data->'rows') not between 1 and 200 then raise exception '한 번에 계약 200건까지 처리할 수 있습니다.'; end if;
    for request in select value from jsonb_array_elements(p_data->'rows') loop
      calculated := public.pp_monthly_statement(request->>'contractId',p_data->>'month');
      target := 'settlements/'||(p_data->>'month')||'_'||(request->>'contractId');
      select path,data into existing_path,current_statement from public.docs
        where path=target or (coll='settlements' and data->>'month'=p_data->>'month' and data->>'contractId'=request->>'contractId')
        order by (data->>'status'='지급완료') desc nulls last,(path=target) desc,path limit 1;
      target := coalesce(existing_path,target);
      if current_statement->>'status'='지급완료' then
        if p_action='confirm' then raise exception '지급 완료된 정산은 정정 이력에서 처리해 주세요.'; end if;
        calculated := calculated || jsonb_build_object('blocked',jsonb_build_array('지급 완료 · 정정 이력에서 처리'));
      end if;
      if p_action='confirm' then
        if jsonb_array_length(calculated->'blocked')>0 then
          raise exception '승인 또는 검수 근거가 부족합니다. 정산 미리보기에서 사유를 확인해 주세요.';
        end if;
        if calculated->>'basisVersion' is distinct from request->>'version' then
          raise exception '승인 근거 또는 계약 조건이 변경되었습니다. 다시 계산해 주세요.';
        end if;
        if current_statement->>'basisVersion' is distinct from calculated->>'basisVersion' then
          insert into public.docs(path,data,updated_by) values (target,(calculated-'blocked')||
            jsonb_build_object('status','확정','at',now_ms,'by',actor),actor)
          on conflict(path) do update set data=excluded.data,updated_at=now(),updated_by=actor;
        end if;
      end if;
      result := result || jsonb_build_array(calculated || jsonb_build_object('contractId',request->>'contractId','id',split_part(target,'/',2)));
    end loop;
    return result;
  end if;

  if coalesce(p_data->>'id','') !~ '^[A-Za-z0-9_-]{1,150}$' then raise exception '정산 번호를 확인해 주세요.'; end if;
  select data into current_statement from public.docs where path=target;
  if current_statement is null then raise exception '정산서를 찾을 수 없습니다.'; end if;
  if p_action='paid' then
    if current_statement->>'status'='지급완료' then return jsonb_build_object('path',target); end if;
    if current_statement->>'status' is distinct from '확정' or nullif(current_statement->>'basisVersion','') is null then
      raise exception '승인 근거를 확인한 정산서를 먼저 확정해 주세요.';
    end if;
    calculated := public.pp_monthly_statement(current_statement->>'contractId',current_statement->>'month');
    if jsonb_array_length(calculated->'blocked')>0 or calculated->>'basisVersion' is distinct from current_statement->>'basisVersion' then
      raise exception '정산 근거가 바뀌었습니다. 정산서를 다시 확정해 주세요.';
    end if;
    update public.docs set data=data || jsonb_build_object('status','지급완료','paidAt',now_ms,'paidBy',actor),
      updated_at=now(),updated_by=actor where path=target;
    return jsonb_build_object('path',target);
  end if;

  if current_statement->>'status' is distinct from '지급완료' then raise exception '지급 완료된 정산만 정정할 수 있습니다.'; end if;
  reason := trim(coalesce(p_data->>'reason',''));
  if length(reason) not between 1 and 500 then raise exception '정정 사유를 입력해 주세요. 최대 500자입니다.'; end if;
  if coalesce(p_data->>'token','') !~ '^[0-9a-f-]{36}$' then raise exception '정정 번호를 확인해 주세요.'; end if;
  correction_path := target||'/corrections/'||(p_data->>'token');
  if exists(select 1 from public.docs where path=correction_path) then return jsonb_build_object('path',correction_path); end if;
  select data into latest from public.docs where coll=target||'/corrections' order by (data->>'revision')::integer desc limit 1;
  revision:=coalesce((latest->>'revision')::integer,0)+1;
  if (revision-1)::text is distinct from p_data->>'revision' then raise exception '정정 이력이 변경되었습니다. 다시 열어 주세요.'; end if;
  calculated := coalesce(latest->'after',jsonb_build_object('gross',coalesce((current_statement->>'gross')::numeric,0),
    'incomeTax',coalesce((current_statement->>'incomeTax')::numeric,0),'localTax',coalesce((current_statement->>'localTax')::numeric,0),
    'vat',coalesce((current_statement->>'vat')::numeric,0),'payable',coalesce((current_statement->>'payable')::numeric,0)));
  changes := '{}'::jsonb;
  foreach amount_key in array array['gross','incomeTax','localTax','vat'] loop
    if coalesce(p_data->>amount_key,'') !~ '^[0-9]{1,12}$' then raise exception '정정 금액은 0 이상의 원 단위로 입력해 주세요.'; end if;
    changes := changes || jsonb_build_object(amount_key,(p_data->>amount_key)::bigint);
  end loop;
  changes := changes || jsonb_build_object('payable',(changes->>'gross')::bigint-(changes->>'incomeTax')::bigint-
    (changes->>'localTax')::bigint+(changes->>'vat')::bigint);
  if (changes->>'payable')::bigint<0 or changes=calculated then raise exception '수정된 금액과 공제 내역을 확인해 주세요.'; end if;
  insert into public.docs(path,data,updated_by) values (correction_path,jsonb_build_object(
    'partnerId',current_statement->>'partnerId','revision',revision,'before',calculated,'after',changes,
    'delta',(changes->>'payable')::numeric-(calculated->>'payable')::numeric,
    'reason',reason,'reference',left(trim(coalesce(p_data->>'reference','')),500),'at',now_ms,'by',actor),actor);
  return jsonb_build_object('path',correction_path);
end $$;

revoke all on function public.pp_settlement_action(text,jsonb) from public,anon;
grant execute on function public.pp_settlement_action(text,jsonb) to authenticated;

commit;
