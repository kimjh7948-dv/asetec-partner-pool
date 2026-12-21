/* Supabase 연결 정보 (공개용 키 — 실제 권한은 DB 정책이 관리) */
window.PP_CONFIG = {
  staffFirstLogin: false,
  oneIdLogin: "/oneid-login", // 직원(회사 메일)은 ONE ID 비밀번호로 로그인. 회사 나스 pp-oneid 중계기가 없는 주소에서는 기존 로그인으로 동작
  phoneVerify: true,  // 솔라피 시크릿 등록 후 true로 바꾸면 가입·비밀번호 찾기에 휴대폰 문자 인증이 켜짐
  url: "https://qpftynciwbzydthseyys.supabase.co",
  key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFwZnR5bmNpd2J6eWR0aHNleXlzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTY0NDM4MjQsImV4cCI6MjExMjAxOTgyNH0.ciF3kxkEcrWD4kiJFL8PZfYcWA8pSxq4NDRsgDp8Mpw"
};
