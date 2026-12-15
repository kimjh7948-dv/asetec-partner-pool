-- 20261215090000_phone_verify_signup.sql 되돌리기 (휴대폰 인증 기록과 번호-계정 연결이 지워집니다. 계정 자체는 남습니다)
begin;
drop function if exists public.pp_phone_codes_prune();
drop table if exists public.pp_phone_accounts;
drop table if exists public.pp_phone_codes;
commit;
