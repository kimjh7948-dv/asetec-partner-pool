# 아세테크 협력 파트너 풀 (GitHub Pages 시범 운영판)

- 화면: `index.html` (claude.ai 아티팩트 v10과 같은 화면)
- 데이터: Supabase(서울 리전) `docs` 테이블. `sb-shim.js`가 아티팩트 DB 방식을 Supabase로 연결합니다.
- 연결 정보: `config.js` (공개용 publishable 키만 들어 있습니다. 실제 권한은 DB의 RLS 정책이 지킵니다.)
- 가입: 접속 코드를 아는 사람만 계정을 만들 수 있습니다(`supabase/functions/pp-signup`).
- 권한: 관리자 이메일(admins 표)만 전체 열람. 파트너는 본인 정보·본인 계약·정산만 열람. 건강·계좌 정보(private)는 관리자와 본인만.
- 이 저장소에는 파트너 개인정보가 들어 있지 않습니다.
