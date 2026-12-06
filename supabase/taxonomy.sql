-- 카테고리 관리(settings/taxonomy): 로그인한 모든 사용자(파트너 포함)가 목록을 읽을 수 있게 합니다.
-- 쓰기는 기존 정책 그대로 관리자만 가능합니다. 이 SQL을 실행하지 않아도 화면은 기본 목록으로 동작합니다.
drop policy if exists docs_taxonomy_read on public.docs;
create policy docs_taxonomy_read on public.docs for select to authenticated using (path = 'settings/taxonomy');
