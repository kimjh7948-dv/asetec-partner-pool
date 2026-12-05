-- 아세테크 파트너 풀: 협력사 평가 기능 (2026-12-05)
-- Supabase SQL Editor에 통째로 붙여넣고 Run. 여러 번 실행해도 안전합니다.
-- 평가 데이터: docs 테이블의 evcos/ evals/ evissues/ evcfg/ 경로
-- 읽기: 관리자 + 사내 평가자·열람자(staff)만. 파트너는 어떤 경우에도 읽을 수 없습니다.

-- 1) 사내 평가자·열람자 명단
create table if not exists public.staff (
  email text primary key,
  role text not null check (role in ('eval','view')),   -- eval=평가 작성, view=조회만(구매·영업)
  name text,
  created_at timestamptz not null default now()
);
alter table public.staff enable row level security;
revoke all on public.staff from anon;
grant select, insert, update, delete on public.staff to authenticated;
drop policy if exists staff_admin on public.staff;
create policy staff_admin on public.staff for all to authenticated
  using (public.pp_is_admin()) with check (public.pp_is_admin());

create or replace function public.pp_staff_role() returns text
language sql stable security definer set search_path = public as $$
  select role from public.staff where email = lower(auth.jwt()->>'email');
$$;
create or replace function public.pp_staff_me() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('role', role, 'name', name) from public.staff where email = lower(auth.jwt()->>'email');
$$;
revoke all on function public.pp_staff_role() from anon;
revoke all on function public.pp_staff_me() from anon;

-- 2) 평가 문서 권한 (관리자는 기존 정책으로 전체 권한)
drop policy if exists docs_ev_read on public.docs;
create policy docs_ev_read on public.docs for select to authenticated using (
  split_part(path,'/',1) in ('evcos','evals','evissues','evcfg') and public.pp_staff_role() is not null
);
drop policy if exists docs_ev_insert on public.docs;
create policy docs_ev_insert on public.docs for insert to authenticated with check (
  split_part(path,'/',1) in ('evcos','evals','evissues') and public.pp_staff_role() = 'eval'
);
-- 평가자: 평가 대상 정보는 수정 가능, 평가·이슈는 본인이 쓴 것만 수정
drop policy if exists docs_ev_update on public.docs;
create policy docs_ev_update on public.docs for update to authenticated using (
  public.pp_staff_role() = 'eval' and (
    split_part(path,'/',1) = 'evcos'
    or (split_part(path,'/',1) in ('evals','evissues') and data->>'by' = auth.uid()::text))
) with check (
  public.pp_staff_role() = 'eval' and (
    split_part(path,'/',1) = 'evcos'
    or (split_part(path,'/',1) in ('evals','evissues') and data->>'by' = auth.uid()::text))
);
-- 삭제는 관리자만 (기존 docs_delete 정책)

-- 3) 상태(우수·주의·거래제한) 변경은 관리자만 + 평가·이슈 작성자 위조 방지
create or replace function public.pp_ev_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare old_data jsonb;
begin
  if split_part(new.path,'/',1) not in ('evcos','evals','evissues') or public.pp_is_admin() then
    return new;
  end if;
  if tg_op = 'UPDATE' then old_data := old.data;
  else select d.data into old_data from public.docs d where d.path = new.path; end if;
  if split_part(new.path,'/',1) = 'evcos' then
    if old_data is null then
      if coalesce(new.data->>'status','정상') <> '정상' or jsonb_array_length(coalesce(new.data->'statusLog','[]'::jsonb)) > 0 then
        raise exception 'status change requires admin' using errcode = '42501';
      end if;
    elsif (new.data->'status') is distinct from (old_data->'status')
       or (new.data->'statusLog') is distinct from (old_data->'statusLog') then
      raise exception 'status change requires admin' using errcode = '42501';
    end if;
  else
    if old_data is null then
      new.data := jsonb_set(new.data, '{by}', to_jsonb(auth.uid()::text));
    elsif (new.data->'by') is distinct from (old_data->'by') then
      raise exception 'author cannot change' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists pp_ev_guard on public.docs;
create trigger pp_ev_guard before insert or update on public.docs
  for each row execute function public.pp_ev_guard();

-- 4) 확인용: 아래 결과가 3줄(docs_ev_read/insert/update) 나오면 정상
select policyname from pg_policies where tablename = 'docs' and policyname like 'docs_ev_%' order by 1;
