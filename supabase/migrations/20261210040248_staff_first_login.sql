begin;

-- Existing staff keep their current login. Each newly registered employee gets a setup identifier.
alter table public.staff add column if not exists first_login_id uuid;
alter table public.staff alter column first_login_id set default gen_random_uuid();

create or replace function public.pp_staff_first_login_required() returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and exists (
    select 1 from public.staff s
    where s.email = lower(auth.jwt()->>'email') and s.first_login_id is not null
    and s.first_login_id::text is distinct from (auth.jwt()->'app_metadata'->>'pp_staff_setup_id')
    and not exists (select 1 from public.admins a where a.email = s.email)
    and not exists (select 1 from public.viewers v where v.email = s.email)
  );
$$;
revoke all on function public.pp_staff_first_login_required() from public, anon;
grant execute on function public.pp_staff_first_login_required() to authenticated;

-- Legacy, authenticated paths stay behind the same RLS boundary during first login.
drop policy if exists docs_staff_first_login on public.docs;
create policy docs_staff_first_login on public.docs as restrictive for all to authenticated
  using (not (select public.pp_staff_first_login_required()))
  with check (not (select public.pp_staff_first_login_required()));

create or replace function public.pp_staff_role() returns text
language sql stable security definer set search_path = '' as $$
  select s.role from public.staff s where s.email = lower(auth.jwt()->>'email')
    and auth.uid() is not null and not public.pp_staff_first_login_required();
$$;
create or replace function public.pp_staff_me() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('role', s.role, 'name', s.name) from public.staff s
  where s.email = lower(auth.jwt()->>'email') and auth.uid() is not null
    and not public.pp_staff_first_login_required();
$$;
create or replace function public.pp_refcode(p_code text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select d.data from public.docs d where d.path = 'refcodes/' || p_code
    and auth.uid() is not null and not public.pp_staff_first_login_required();
$$;
revoke all on function public.pp_staff_role(), public.pp_staff_me(), public.pp_refcode(text) from public, anon;
grant execute on function public.pp_staff_role(), public.pp_staff_me(), public.pp_refcode(text) to authenticated;

-- Lookup for the Edge Function. The function never returns these values to the browser.
create or replace function public.pp_staff_setup_for_email(p_email text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('setup_id', s.first_login_id, 'user_id', u.id)
  from public.staff s left join auth.users u on lower(u.email) = s.email
  where s.email = lower(p_email) and s.first_login_id is not null
    and s.first_login_id::text is distinct from (u.raw_app_meta_data->>'pp_staff_setup_id')
    and not exists (select 1 from public.admins a where a.email = s.email)
    and not exists (select 1 from public.viewers v where v.email = s.email)
  limit 1;
$$;
revoke all on function public.pp_staff_setup_for_email(text) from public, anon, authenticated;
grant execute on function public.pp_staff_setup_for_email(text) to service_role;

-- The shared partner signup code cannot create an employee identity.
create or replace function public.pp_block_open_signup() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.staff s where s.email = lower(new.email)) then
    if coalesce(new.raw_app_meta_data->>'pp_staff_signup', '') <> 'true'
      or not exists (select 1 from public.staff s where s.email = lower(new.email) and s.first_login_id is not null)
      or exists (select 1 from public.admins a where a.email = lower(new.email))
      or exists (select 1 from public.viewers v where v.email = lower(new.email)) then
      raise exception 'staff signup requires company email verification';
    end if;
    return new;
  end if;
  delete from public.pending_signup p where p.email = lower(new.email)
    and p.created_at > now() - interval '5 minutes';
  if not found then
    raise exception 'signup requires access code';
  end if;
  return new;
end;
$$;

-- The partner offer RPC is a security-definer entry point. Apply the same first-login lock
-- before forwarding to the existing offer implementation, which keeps its authorization rules.
create schema if not exists partner_pool_internal;
revoke all on schema partner_pool_internal from public, anon, authenticated;
do $$
begin
  if to_regprocedure('partner_pool_internal.pp_staffing_action(uuid,text,jsonb)') is null then
    alter function public.pp_staffing_action(uuid, text, jsonb) set schema partner_pool_internal;
  end if;
end $$;
revoke all on function partner_pool_internal.pp_staffing_action(uuid, text, jsonb) from public, anon, authenticated;

create or replace function public.pp_staffing_action(p_offer uuid, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or public.pp_staff_first_login_required() then
    raise exception '회사 이메일 확인 후 개인 비밀번호를 설정해 주세요.' using errcode = '42501';
  end if;
  return partner_pool_internal.pp_staffing_action(p_offer, p_action, p_data);
end;
$$;
revoke all on function public.pp_staffing_action(uuid, text, jsonb) from public, anon;
grant execute on function public.pp_staffing_action(uuid, text, jsonb) to authenticated;

commit;
