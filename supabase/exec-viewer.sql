-- 임원 보기 전용 계정 (2026-12-07). 관리자 화면 읽기만, private/*(건강·계좌) 제외, 쓰기 불가.
create table if not exists public.viewers (email text primary key, note text, created_at timestamptz not null default now());
alter table public.viewers enable row level security;
revoke select, insert, update, delete on public.viewers from anon, authenticated;
create or replace function public.pp_is_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.viewers v where v.email = lower(auth.jwt()->>'email'));
$$;
revoke execute on function public.pp_is_viewer() from anon, public;
grant execute on function public.pp_is_viewer() to authenticated;
create policy docs_viewer_read on public.docs for select to authenticated using (
  public.pp_is_viewer() and split_part(path,'/',1) <> 'private'
);
-- pp_admin_attention 권한 검사를 (pp_is_admin() or pp_is_viewer())로 교체 (pg_get_functiondef 치환)
insert into public.viewers(email, note) values ('asetec@asetec.co.kr', '임원 피드백용') on conflict do nothing;
-- 피드백 후 해제: delete from public.viewers where email = 'asetec@asetec.co.kr';
