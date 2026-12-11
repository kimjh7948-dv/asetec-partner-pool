-- 2026-12-11 보안 점검 후 보강 (이미 적용됨, 기록용)
-- 1) 보기 전용 계정은 어떤 문서도 쓰거나 지울 수 없음
drop policy if exists docs_viewer_no_write_ins on public.docs;
drop policy if exists docs_viewer_no_write_upd on public.docs;
drop policy if exists docs_viewer_no_write_del on public.docs;
create policy docs_viewer_no_write_ins on public.docs as restrictive for insert to authenticated
  with check (public.pp_is_admin() or not public.pp_is_viewer());
create policy docs_viewer_no_write_upd on public.docs as restrictive for update to authenticated
  using (public.pp_is_admin() or not public.pp_is_viewer());
create policy docs_viewer_no_write_del on public.docs as restrictive for delete to authenticated
  using (public.pp_is_admin() or not public.pp_is_viewer());

-- 2) 보기 전용: 계약·가입 심사도 메모를 뺀 사본으로만 읽음 (후보 연락 기록·메모도 제거)
drop policy if exists docs_viewer_read on public.docs;
create policy docs_viewer_read on public.docs for select to authenticated using (
  public.pp_is_viewer()
  and split_part(path,'/',1) <> all (array['private','adminNotes','partners','cands','contracts','approvals'])
  and path !~~ 'deals/%/chat/%');

create or replace function public.pp_viewer_read(p_coll text default null, p_path text default null)
returns table(path text, data jsonb) language sql stable security definer set search_path = public as $$
  select d.path,
         d.data - 'phone' - 'email' - 'contact' - 'addr' - 'address' - 'birth' - 'kakao'
                - 'memo' - 'note' - 'log' - 'healthReason' - 'recvName'
  from public.docs d
  where public.pp_is_viewer()
    and split_part(d.path,'/',1) in ('partners','cands','contracts','approvals')
    and ((p_coll is not null and d.coll = p_coll) or (p_path is not null and d.path = p_path));
$$;

-- 3) 로그인 안 한 사용자(anon)는 내부 함수 실행 불가 / 트리거 함수는 API 호출 불가
revoke execute on function public.pp_staff_me() from public, anon;
revoke execute on function public.pp_staff_role() from public, anon;
revoke execute on function public.pp_ev_guard() from public, anon, authenticated;
revoke execute on function public.pp_delivery_guard() from public, anon, authenticated;
revoke execute on function public.pp_staffing_guard() from public, anon, authenticated;
revoke execute on function public.pp_own(text) from anon;

-- 4) API 역할의 불필요한 표 권한 정리
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
