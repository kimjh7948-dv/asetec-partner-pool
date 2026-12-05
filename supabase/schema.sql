-- 아세테크 파트너 풀: 문서형 저장소 + 권한(RLS)
create table if not exists public.docs (
  path text primary key,
  coll text generated always as (case when position('/' in path) > 0 then regexp_replace(path, '/[^/]+$', '') else '' end) stored,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);
create index if not exists docs_coll_idx on public.docs (coll);
create index if not exists docs_partner_idx on public.docs ((data->>'partnerId'));
alter table public.docs replica identity full;

create table if not exists public.admins (email text primary key);
create table if not exists public.gate (id int primary key default 1, access_code text not null, check (id = 1));
alter table public.admins enable row level security;  -- 정책 없음: 클라이언트 접근 불가
alter table public.gate enable row level security;

create or replace function public.pp_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins a where a.email = lower(auth.jwt()->>'email'));
$$;

-- 파트너 본인 문서 여부: partners/deals/work/private/approvals 의 두 번째 경로가 본인 uid
create or replace function public.pp_own(p text) returns boolean
language sql stable as $$
  select auth.uid() is not null and split_part(p, '/', 2) = auth.uid()::text
$$;

alter table public.docs enable row level security;

drop policy if exists docs_read on public.docs;
create policy docs_read on public.docs for select to authenticated using (
  public.pp_is_admin()
  or (split_part(path,'/',1) in ('partners','deals','work','private','approvals') and public.pp_own(path))
  or (split_part(path,'/',1) in ('contracts','settlements') and data->>'partnerId' = auth.uid()::text)
  or path = 'settings/entities'
);
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert to authenticated with check (
  public.pp_is_admin()
  or (split_part(path,'/',1) in ('partners','deals','work','private') and public.pp_own(path))
);
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update to authenticated using (
  public.pp_is_admin()
  or (split_part(path,'/',1) in ('partners','deals','work','private') and public.pp_own(path))
) with check (
  public.pp_is_admin()
  or (split_part(path,'/',1) in ('partners','deals','work','private') and public.pp_own(path))
);
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete to authenticated using (
  public.pp_is_admin()
  or (split_part(path,'/',1) in ('partners','deals','work','private') and public.pp_own(path))
);

-- set (merge 선택) / update(없으면 false) — 호출자 권한(RLS) 그대로 적용
create or replace function public.pp_set(p_path text, p_data jsonb, p_merge boolean default false) returns void
language plpgsql security invoker set search_path = public as $$
begin
  insert into public.docs(path, data) values (p_path, coalesce(p_data,'{}'::jsonb))
  on conflict (path) do update set
    data = case when p_merge then public.docs.data || excluded.data else excluded.data end,
    updated_at = now(), updated_by = auth.uid();
end $$;

create or replace function public.pp_update(p_path text, p_patch jsonb) returns boolean
language plpgsql security invoker set search_path = public as $$
begin
  update public.docs set data = data || coalesce(p_patch,'{}'::jsonb), updated_at = now(), updated_by = auth.uid()
  where path = p_path;
  return found;
end $$;

-- 가입 시 추천코드 한 건만 확인(목록 전체는 노출하지 않음)
create or replace function public.pp_refcode(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select data from public.docs where path = 'refcodes/' || p_code and auth.uid() is not null;
$$;

revoke all on function public.pp_refcode(text) from anon;
revoke all on function public.pp_is_admin() from anon;
revoke all on function public.pp_set(text, jsonb, boolean) from anon;
revoke all on function public.pp_update(text, jsonb) from anon;
revoke all on public.docs from anon;

-- 접속 코드를 거친 가입(관리자 API, app_metadata.gate='ok')만 허용: 공개 signUp 우회 차단
create or replace function public.pp_block_open_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.raw_app_meta_data->>'gate','') <> 'ok' then
    raise exception 'signup requires access code';
  end if;
  return new;
end $$;
drop trigger if exists pp_block_open_signup on auth.users;
create trigger pp_block_open_signup before insert on auth.users
  for each row execute function public.pp_block_open_signup();

-- 실시간 변경 알림
do $$ begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null; end $$;

-- (2026-12-05 수정) 가입 허용 방식: Edge Function이 pending_signup에 이메일을 남기면 5분 안에 한 번 가입 허용
create table if not exists public.pending_signup (email text primary key, created_at timestamptz not null default now());
alter table public.pending_signup enable row level security;
revoke select, insert, update, delete on public.pending_signup from anon, authenticated;
create or replace function public.pp_block_open_signup() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.pending_signup p
                 where p.email = lower(new.email) and p.created_at > now() - interval '5 minutes') then
    raise exception 'signup requires access code';
  end if;
  delete from public.pending_signup where email = lower(new.email);
  return new;
end $$;
