-- 파트너 가입 휴대폰 문자 인증 (2026-12-15, 이사 결정: 가입 때 1회 인증 + 비밀번호 분실 시 문자 재설정)
-- 두 표 모두 Edge Function(pp-signup, service_role)만 읽고 씁니다. 브라우저(anon/authenticated)는 접근 불가.
-- 되돌리기: supabase/rollback/20261215090000_phone_verify_signup_down.sql
begin;

-- 발송한 인증번호 기록. 번호 원문 대신 해시만 저장하고, 발송 횟수 제한(남용 방지)에도 씁니다.
create table if not exists public.pp_phone_codes (
  id bigserial primary key,
  phone text not null,                 -- 국가번호 형식 숫자 (예: 821012345678)
  purpose text not null check (purpose in ('signup', 'reset')),
  code_hash text not null,
  ip_hash text,
  attempts int not null default 0,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);
create index if not exists pp_phone_codes_phone_idx on public.pp_phone_codes (phone, purpose, created_at desc);
create index if not exists pp_phone_codes_ip_idx on public.pp_phone_codes (ip_hash, created_at desc);
alter table public.pp_phone_codes enable row level security;
revoke all on public.pp_phone_codes from anon, authenticated;

-- 인증된 휴대폰 번호와 계정 연결. 번호 1개 = 계정 1개 (같은 번호 재가입 차단).
-- auth.users.phone 대신 별도 표를 쓰는 이유: Supabase 휴대폰 로그인 설정과 무관하게 동작하고, 로그인 방식(이메일·비밀번호)을 바꾸지 않기 위해서입니다.
create table if not exists public.pp_phone_accounts (
  phone text primary key,
  user_id uuid not null unique references auth.users (id) on delete cascade,
  verified_at timestamptz not null default now()
);
alter table public.pp_phone_accounts enable row level security;
revoke all on public.pp_phone_accounts from anon, authenticated;

-- 오래된 인증번호 기록 정리 (30일 지난 것). Edge Function이 발송 때 가끔 호출합니다.
create or replace function public.pp_phone_codes_prune() returns void
language sql security definer set search_path = '' as $$
  delete from public.pp_phone_codes where created_at < now() - interval '30 days';
$$;
revoke all on function public.pp_phone_codes_prune() from public, anon, authenticated;
grant execute on function public.pp_phone_codes_prune() to service_role;

commit;
