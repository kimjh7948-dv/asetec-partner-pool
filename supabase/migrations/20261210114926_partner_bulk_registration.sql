create or replace function public.pp_register_partner_batch(p_batch uuid, p_rows jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  receipt_path text := 'partner_registration_batches/' || p_batch::text;
  prior jsonb;
  conflicts jsonb;
  total integer;
  saved_at bigint := floor(extract(epoch from statement_timestamp()) * 1000)::bigint;
begin
  if actor is null or not public.pp_is_admin() then
    raise exception 'Partner batch registration requires an administrator' using errcode = '42501';
  end if;
  if p_batch is null or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'Invalid partner batch' using errcode = '22023';
  end if;
  total := jsonb_array_length(p_rows);
  if total not between 1 and 100 or pg_column_size(p_rows) > 4194304 then
    raise exception 'Invalid partner batch size' using errcode = '22023';
  end if;

  -- Serialize batch submissions while checking current contact numbers and writing entries.
  perform pg_advisory_xact_lock(115410, 1);
  select data into prior from public.docs where path = receipt_path;
  if found then
    if prior->>'by' is distinct from actor::text then
      raise exception 'Batch belongs to another administrator' using errcode = '42501';
    end if;
    return jsonb_build_object('count', prior->'count');
  end if;

  if exists (
    select from jsonb_to_recordset(p_rows) as r("row" integer, profile jsonb)
    where "row" is null or "row" not between 4 and 103
      or jsonb_typeof(profile) is distinct from 'object'
      or nullif(btrim(profile->>'name'), '') is null
      or coalesce(profile->>'phone', '') !~ '^[+0-9().[:space:]-]+$'
      or regexp_replace(regexp_replace(profile->>'phone', '[^+0-9]', '', 'g'), '^\+82(?=1)', '0')
        !~ '^(01[016789][0-9]{7,8}|\+[1-9][0-9]{6,14})$'
      or jsonb_typeof(profile->'types') is distinct from 'array'
      or profile->'types' = '[]'::jsonb
  ) or (select count(distinct "row") from jsonb_to_recordset(p_rows) as r("row" integer)) <> total then
    raise exception 'Invalid partner row' using errcode = '22023';
  end if;

  -- Keep supplied referral codes stable while validating and saving the batch.
  perform 1 from public.docs
    where path in (
      select 'refcodes/' || (profile->>'refCode') from jsonb_to_recordset(p_rows) as r(profile jsonb)
      where nullif(profile->>'refCode', '') is not null
    ) for share;

  with submitted as (
    select "row", profile->>'refCode' as code,
      regexp_replace(regexp_replace(profile->>'phone', '[^+0-9]', '', 'g'), '^\+82(?=1)', '0') as phone
    from jsonb_to_recordset(p_rows) as r("row" integer, profile jsonb)
  ), existing_phones as (
    select regexp_replace(regexp_replace(data->>'phone', '[^+0-9]', '', 'g'), '^\+82(?=1)', '0') as phone
    from public.docs where coll = 'partners'
  ), issues as (
    select s."row", 'phone' as reason from submitted s
    where exists (select 1 from existing_phones e where e.phone = s.phone)
      or exists (select 1 from submitted other where other."row" <> s."row" and other.phone = s.phone)
    union all
    select s."row", 'ref' as reason from submitted s
    where nullif(s.code, '') is not null and not exists (
      select 1 from public.docs d
      where d.path = 'refcodes/' || s.code and d.data->'active' is distinct from 'false'::jsonb
    )
  )
  select jsonb_agg(jsonb_build_object('row', "row", 'reason', reason) order by "row", reason) into conflicts from issues;
  if conflicts is not null then
    return jsonb_build_object('conflicts', conflicts);
  end if;

  with prepared as (
    select 'off_' || p_batch::text || '_' || r."row"::text as id, r.profile, d.data as referral
    from jsonb_to_recordset(p_rows) as r("row" integer, profile jsonb)
    left join public.docs d on d.path = 'refcodes/' || nullif(r.profile->>'refCode', '')
  )
  insert into public.docs(path, data)
  select 'partners/' || id, profile || jsonb_build_object(
    'offline', true, 'createdAt', saved_at, 'updatedAt', saved_at, 'statusAt', saved_at,
    'eduDone', false, 'cAseon', false, 'refName', coalesce(referral->>'name', profile->>'refName', ''),
    'refKind', coalesce(referral->>'kind', ''), 'refUid', coalesce(referral->>'uid', '')
  ) from prepared
  union all
  select 'private/' || id, jsonb_build_object(
    'cPrivacy', false, 'cOptional', false, 'cAseon', false, 'signName', '', 'updatedAt', saved_at
  ) from prepared
  union all
  select 'approvals/' || id, jsonb_build_object(
    'status', '승인', 'grade', '', 'note', '', 'referrerVerified', referral is not null,
    'refCode', coalesce(profile->>'refCode', ''), 'by', actor, 'at', saved_at, 'offline', true
  ) from prepared
  union all
  select receipt_path, jsonb_build_object('count', total, 'by', actor, 'at', saved_at);

  return jsonb_build_object('count', total);
end;
$$;

revoke execute on function public.pp_register_partner_batch(uuid, jsonb) from public, anon;
grant execute on function public.pp_register_partner_batch(uuid, jsonb) to authenticated;
