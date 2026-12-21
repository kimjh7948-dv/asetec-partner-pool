-- 직원 ONE ID 로그인 전환 (2026-12-21, ONEID-017)
-- 실행 시점: 나스 pp-oneid 중계기 + pp-oneid-session 함수가 동작하고, 직원 1명이 ONE ID로 로그인되는 것을 확인한 뒤.
-- 하는 일: 보기 전용 직원 계정(관리자·공용 계정 제외)의 Supabase 비밀번호를 각자 다른 무작위 값으로 바꾼다.
--          → 공통 초기 비밀번호(asetec0000)나 예전 비밀번호로는 더 이상 로그인할 수 없고, 회사 계정(ONE ID)으로만 들어온다.
--          '첫 로그인 때 변경' 표시도 내린다(ONE ID 로그인에서는 필요 없음).
-- 되돌리기: 아래 맨 끝 주석의 SQL (비밀번호를 다시 정해 개별 전달해야 함. 예전 비밀번호는 복구되지 않음).
begin;

with target as (
  select u.id
  from auth.users u
  join public.viewers v on v.email = lower(u.email)
  where lower(u.email) like '%@asetec.co.kr'
    and lower(u.email) <> 'asetec@asetec.co.kr'                 -- 공용 임원 열람 계정은 그대로
    and not exists (select 1 from public.admins a where a.email = lower(u.email))
)
update auth.users u
set encrypted_password = extensions.crypt(encode(extensions.gen_random_bytes(24), 'base64'), extensions.gen_salt('bf')),
    raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"pp_must_change": false, "pp_oneid_cutover": "2026-12-21"}'::jsonb,
    updated_at = now()
from target t
where u.id = t.id;

-- 확인: 공통 초기 비밀번호로 열리는 직원 계정 수 (0이어야 함, 공용 계정 제외)
select count(*) as still_default
from auth.users u join public.viewers v on v.email = lower(u.email)
where lower(u.email) <> 'asetec@asetec.co.kr'
  and u.encrypted_password = extensions.crypt('asetec0000', u.encrypted_password);

commit;

-- 되돌리기(필요할 때만): 특정 직원에게 다시 비밀번호 로그인을 열어 줄 때는 관리자 화면 '직원 계정 → 비밀번호 재설정'을 쓴다.
-- 일괄로 되돌려야 하면 관리자 화면에서 새 무작위 값을 정해 개별 전달한다. 공통 비밀번호로 되돌리지 않는다.
