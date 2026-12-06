-- Run after schema.sql and eval.sql. The existing docs RLS remains in effect.

begin;

create index if not exists docs_staffing_slot_idx
  on public.docs ((data->>'projectId'), (data->>'requestId'), (data->>'partnerId'))
  where coll = 'staffing_offers';
create index if not exists docs_staffing_partner_idx
  on public.docs ((data->>'partnerId'))
  where coll = 'staffing_offers';

create or replace function public.pp_staffing_guard() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare
  previous_path text := case when tg_op <> 'INSERT' then old.path else '' end;
  next_path text := case when tg_op <> 'DELETE' then new.path else '' end;
  managed_pattern constant text := '^(staffing_offers/|deals/[^/]+/items/s_[0-9a-f-]{36}(/|$))';
begin
  -- The workflow RPC owns the canonical record and its partner-facing copy.
  if current_user in ('anon', 'authenticated')
     and (previous_path ~ managed_pattern or next_path ~ managed_pattern) then
    raise exception '투입 제안은 전용 화면에서 처리해 주세요.' using errcode = '42501';
  end if;
  if previous_path ~ '^projects/[^/]+/requests/[^/]+$' then
    perform pg_advisory_xact_lock(31722, 1);
    if exists (
      select 1 from public.docs
      where coll = 'staffing_offers'
        and data->>'projectId' = split_part(previous_path, '/', 2)
        and data->>'requestId' = split_part(previous_path, '/', 4)
    ) then
      raise exception '제안이 연결된 요청은 수정할 수 없습니다. 일정이나 조건이 바뀌면 새 요청을 추가해 주세요.';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $$;

drop trigger if exists pp_staffing_guard on public.docs;
create trigger pp_staffing_guard before insert or update or delete on public.docs
for each row execute function public.pp_staffing_guard();

create or replace function public.pp_staffing_action(p_offer uuid, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  actor uuid := auth.uid();
  admin boolean := public.pp_is_admin();
  offer_id text := 's_' || p_offer::text;
  canonical_path text := 'staffing_offers/' || offer_id;
  partner_path text;
  message_path text;
  project_id text;
  request_id text;
  partner_id text;
  project jsonb;
  request jsonb;
  partner jsonb;
  item jsonb;
  event_kind text;
  state text;
  message text := trim(coalesce(p_data->>'text', ''));
  price bigint;
  heads integer;
  active_heads integer;
  now_ms bigint;
begin
  if actor is null or p_offer is null or length(message) > 2000 then
    raise exception '요청 내용을 확인해 주세요.';
  end if;
  if p_action not in ('send', 'accept', 'counter', 'decline', 'accept_counter', 'hold', 'confirm', 'release') or p_action is null then
    raise exception '지원하지 않는 처리입니다.';
  end if;

  -- Serializes the capacity check and state change, including request edits.
  perform pg_advisory_xact_lock(31722, 1);
  now_ms := floor(extract(epoch from clock_timestamp()) * 1000);
  select data into item from public.docs where path = canonical_path;

  if p_action = 'send' then
    if not admin then raise exception '제안을 보낼 권한이 없습니다.' using errcode = '42501'; end if;
    project_id := p_data->>'projectId';
    request_id := p_data->>'requestId';
    partner_id := p_data->>'partnerId';
    if coalesce(project_id,'') !~ '^[A-Za-z0-9_-]{1,100}$'
       or coalesce(request_id,'') !~ '^[A-Za-z0-9_-]{1,100}$'
       or coalesce(partner_id,'') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception '프로젝트, 요청 또는 파트너를 확인해 주세요.';
    end if;
    if item is not null then
      if item->>'projectId' = project_id and item->>'requestId' = request_id and item->>'partnerId' = partner_id then
        return jsonb_build_object('offerId', offer_id, 'partnerId', partner_id);
      end if;
      raise exception '이미 사용된 제안 번호입니다.';
    end if;

    select data into project from public.docs where path = 'projects/' || project_id;
    select data into request from public.docs where path = 'projects/' || project_id || '/requests/' || request_id;
    select data into partner from public.docs where path = 'partners/' || partner_id;
    if project is null or request is null or partner is null
       or project->>'status' in ('완료', '취소')
       or request->>'end' < (clock_timestamp() at time zone 'Asia/Seoul')::date::text then
      raise exception '종료되었거나 유효하지 않은 투입 요청입니다.';
    end if;
    if coalesce(request->>'updatedAt', request->>'createdAt', '') is distinct from p_data->>'requestVersion' then
      raise exception '요청이 변경되었습니다. 내용을 다시 확인해 주세요.';
    end if;
    if coalesce(partner->>'offline','false') = 'true' or not exists (
      select 1 from public.docs where path = 'approvals/' || partner_id and data->>'status' = '승인'
    ) then
      raise exception '온라인 계정으로 승인된 파트너에게 제안할 수 있습니다.';
    end if;
    if coalesce(p_data->>'heads','') !~ '^[1-9][0-9]{0,2}$'
       or coalesce(p_data->>'price','') !~ '^[1-9][0-9]{0,9}$' then
      raise exception '인원과 제안 단가를 입력해 주세요.';
    end if;
    heads := (p_data->>'heads')::integer;
    price := (p_data->>'price')::bigint;
    if heads > (request->>'heads')::integer or heads > coalesce((partner->>'teamSize')::integer,1) then
      raise exception '제안 인원이 요청 인원 또는 파트너 등록 인원을 초과합니다.';
    end if;
    if exists (
      select 1 from public.docs
      where coll = 'staffing_offers' and data->>'projectId' = project_id
        and data->>'requestId' = request_id and data->>'partnerId' = partner_id
        and data->>'staffingState' <> 'declined'
    ) then
      raise exception '이 역할에 이미 보낸 제안이 있습니다.';
    end if;
    if exists (
      select 1 from public.docs where coll = 'evcos'
        and data->>'partnerId' = partner_id and data->>'status' = '거래제한'
    ) then
      raise exception '거래제한 상태인 파트너입니다.';
    end if;
    item := jsonb_build_object(
      'projectId',project_id,'requestId',request_id,'partnerId',partner_id,'partnerName',partner->>'name',
      'projectTitle',project->>'title','customer',project->>'customer','site',project->>'site',
      'role',request->>'role','region',request->>'region','start',request->>'start','end',request->>'end',
      'period',concat(request->>'start',' ~ ',request->>'end'),'scope',project->>'scope','skills',request->'skills',
      'heads',heads,'unit',request->>'unit','adminPrice',price,'staffingState','offered','status','제안','createdAt',now_ms
    );
    event_kind := '제안';
  else
    if item is null then raise exception '제안을 찾을 수 없습니다.'; end if;
    project_id := item->>'projectId';
    request_id := item->>'requestId';
    partner_id := item->>'partnerId';
    state := item->>'staffingState';
    if p_action in ('accept', 'counter', 'decline') then
      if actor::text <> partner_id then raise exception '본인 제안에만 회신할 수 있습니다.' using errcode = '42501'; end if;
      if state <> 'offered' then raise exception '이미 회신했거나 처리된 제안입니다.'; end if;
      if p_action = 'counter' then
        if coalesce(p_data->>'price','') !~ '^[1-9][0-9]{0,9}$' then raise exception '협의할 단가를 입력해 주세요.'; end if;
        price := (p_data->>'price')::bigint;
        item := item || jsonb_build_object('staffingState','countered','status','협의중','partnerPrice',price);
        event_kind := '조건 협의';
      elsif p_action = 'accept' then
        price := (item->>'adminPrice')::bigint;
        item := item || jsonb_build_object('staffingState','accepted','status','합의','agreedPrice',price);
        event_kind := '수락';
      else
        item := item || jsonb_build_object('staffingState','declined','status','거절');
        event_kind := '참여 어려움';
      end if;
    else
      if not admin then raise exception '배정 권한이 없습니다.' using errcode = '42501'; end if;
      if p_action = 'accept_counter' then
        if state <> 'countered' then raise exception '협의 단가가 회신된 제안만 합의할 수 있습니다.'; end if;
        price := (item->>'partnerPrice')::bigint;
        item := item || jsonb_build_object('staffingState','accepted','status','합의','agreedPrice',price);
        event_kind := '회신 단가 합의';
      elsif p_action = 'release' then
        if state <> 'held' then raise exception '가예약된 제안만 해제할 수 있습니다.'; end if;
        item := (item - 'heldUntil') || jsonb_build_object('staffingState','accepted');
        event_kind := '가예약 해제';
      else
        if p_action = 'confirm' and state = 'confirmed' then
          return jsonb_build_object('offerId', offer_id, 'partnerId', partner_id);
        end if;
        if p_action = 'hold' and state = 'held' and (item->>'heldUntil')::bigint > now_ms then
          return jsonb_build_object('offerId', offer_id, 'partnerId', partner_id);
        end if;
        if p_action = 'confirm' and (state <> 'held' or (item->>'heldUntil')::bigint <= now_ms) then
          raise exception '유효한 가예약이 필요합니다. 만료된 가예약은 다시 잡아 주세요.';
        end if;
        if state not in ('accepted','held') then raise exception '파트너와 조건이 합의된 제안만 가예약할 수 있습니다.'; end if;
        select data into project from public.docs where path = 'projects/' || project_id;
        select data into request from public.docs where path = 'projects/' || project_id || '/requests/' || request_id;
        select data into partner from public.docs where path = 'partners/' || partner_id;
        if project is null or request is null or partner is null or project->>'status' in ('완료','취소')
           or item->>'end' < (clock_timestamp() at time zone 'Asia/Seoul')::date::text then
          raise exception '종료되었거나 유효하지 않은 투입 요청입니다.';
        end if;
        if not exists (select 1 from public.docs where path = 'approvals/' || partner_id and data->>'status' = '승인')
           or exists (select 1 from public.docs where coll = 'evcos' and data->>'partnerId' = partner_id and data->>'status' = '거래제한') then
          raise exception '파트너 승인·거래 상태를 다시 확인해 주세요.';
        end if;
        select coalesce(sum((data->>'heads')::integer),0) into active_heads
        from public.docs where coll = 'staffing_offers' and path <> canonical_path
          and data->>'projectId' = project_id and data->>'requestId' = request_id
          and (data->>'staffingState' = 'confirmed'
            or (data->>'staffingState' = 'held' and (data->>'heldUntil')::bigint > now_ms));
        heads := (item->>'heads')::integer;
        if heads + active_heads > (request->>'heads')::integer
           or heads > coalesce((partner->>'teamSize')::integer,1) then
          raise exception '요청의 남은 인원 또는 파트너 등록 인원을 초과합니다.';
        end if;
        if exists (
          select 1 from public.docs where coll in ('staffing_offers','contracts')
            and path <> canonical_path and data->>'partnerId' = partner_id
            and (data->>'staffingState' = 'confirmed'
              or (data->>'staffingState' = 'held' and (data->>'heldUntil')::bigint > now_ms)
              or (coll = 'contracts' and data->>'status' in ('체결','변경')))
            and coalesce(nullif(data->>'start',''),'0000-01-01') <= item->>'end'
            and coalesce(nullif(data->>'end',''),'9999-12-31') >= item->>'start'
        ) then
          raise exception '이 파트너의 다른 가예약·확정·계약과 일정이 겹칩니다.';
        end if;
        if p_action = 'hold' then
          item := item || jsonb_build_object('staffingState','held','heldUntil',now_ms+86400000);
          event_kind := '가예약';
        else
          item := (item - 'heldUntil') || jsonb_build_object('staffingState','confirmed','confirmedAt',now_ms);
          event_kind := '투입 확정';
        end if;
      end if;
    end if;
  end if;

  partner_path := 'deals/' || partner_id || '/items/' || offer_id;
  message_path := partner_path || '/msgs/m_' || gen_random_uuid()::text;
  item := item || jsonb_build_object('updatedAt',now_ms,'lastMsgAt',now_ms,
    'lastMsgBy',case when p_action in ('accept','counter','decline') then 'partner' else 'admin' end);
  insert into public.docs(path,data,updated_by)
  values (canonical_path,item,actor),(partner_path,item,actor),
    (message_path,jsonb_build_object('kind',event_kind,'from',item->>'lastMsgBy','sender',actor,
      'at',now_ms,'text',message,'price',price,'unit',item->>'unit'),actor)
  on conflict (path) do update set data=excluded.data,updated_at=now(),updated_by=actor;
  insert into public.docs(path,data,updated_by)
  values ('deals/' || partner_id,
    case when item->>'lastMsgBy' = 'partner' then
      jsonb_build_object('lastPartnerAt',now_ms,'lastPartnerOid',offer_id,'lastPartnerProject',item->>'projectTitle')
    else jsonb_build_object('lastAdminAt',now_ms) end
    || jsonb_build_object('partnerName',item->>'partnerName'),actor)
  on conflict (path) do update set data=public.docs.data || excluded.data,updated_at=now(),updated_by=actor;
  return jsonb_build_object('offerId',offer_id,'partnerId',partner_id,'messagePath',message_path);
end $$;

revoke all on function public.pp_staffing_action(uuid,text,jsonb) from public, anon;
grant execute on function public.pp_staffing_action(uuid,text,jsonb) to authenticated;

commit;
