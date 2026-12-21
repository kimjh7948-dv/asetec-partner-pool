// 회사 나스(pp-oneid 컨테이너)에서 도는 직원 ONE ID 로그인 중계기. 외부 패키지 없음 (Node 22 내장 기능만).
//
// 왜 필요한가: 직원은 위키와 같은 ONE ID 계정(회사 메일 + ONE ID 비밀번호)으로 파트너풀에 들어온다.
// ONE ID는 사내망(192.168.0.143:18100)에만 있으므로, 파트너풀 화면과 같은 주소(:18445/oneid-login/)로 받은 요청을
// 이 중계기가 ONE ID에 확인하고, 통과하면 Supabase 함수 pp-oneid-session이 파트너풀 로그인 정보를 발급한다.
//
// 경로 (pp-web nginx: location ^~ /oneid-login/ → pp-oneid:8788)
//   GET  /oneid-login/health
//   POST /oneid-login/sign-in          {email, password}
//   POST /oneid-login/change-password  {email, current, password, confirm}  (ONE ID 첫 로그인 비밀번호 변경)
//
// 보안:
//  - 회사 메일(@asetec.co.kr)만. 출처(Origin)는 RELAY_ORIGINS에 있는 주소만.
//  - 접속 위치(IP)·메일별 실패 제한(IP 15분 30회, 메일 15분 5회). ONE ID 쪽 잠금도 그대로 적용.
//  - 비밀번호·토큰은 로그에 남기지 않고, 메일은 가려서 남긴다.
//  - ONE ID 무응답이면 로그인 거부(fail-closed).
//  - 5분마다 ONE ID 이벤트를 확인해, 비활성·권한 회수된 사람의 파트너풀 계정을 잠근다(pp-oneid-session revoke).
//  - 이 파일이 GitHub에서 바뀌면 스스로 종료하고, 컨테이너 반복문이 새 파일로 다시 띄운다.
import http from "node:http";
import { statSync } from "node:fs";

const PORT = 8788;
const env = (k) => (process.env[k] || "").trim();
const ONE_ID_URL = env("ONE_ID_URL").replace(/\/+$/, "");
const ONE_ID_APP_TOKEN = env("ONE_ID_APP_TOKEN");
const SESSION_URL = env("PP_SESSION_URL"); // https://<project>.supabase.co/functions/v1/pp-oneid-session
const RELAY_TOKEN = env("RELAY_TOKEN"); // = Supabase 시크릿 PP_ONEID_RELAY_TOKEN
const ORIGINS = env("RELAY_ORIGINS").split(",").map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
const COMPANY = /^[a-z0-9._%+-]+@asetec\.co\.kr$/;
const SHARED = ["asetec@asetec.co.kr"];
const RECHECK_MS = 5 * 60_000;

for (const [k, v, min] of [["ONE_ID_URL", ONE_ID_URL, 8], ["ONE_ID_APP_TOKEN", ONE_ID_APP_TOKEN, 16], ["PP_SESSION_URL", SESSION_URL, 8], ["RELAY_TOKEN", RELAY_TOKEN, 32]]) {
  if (v.length < min) { console.error(`${k}가 비어 있거나 너무 짧습니다. compose.yaml을 확인하세요.`); process.exit(1); }
}
if (!ORIGINS.length) { console.error("RELAY_ORIGINS가 비어 있습니다."); process.exit(1); }

const log = (...a) => console.log(new Date().toISOString(), ...a);
const mask = (e) => String(e).replace(/^(.{0,2})[^@]*(@.*)?$/, (_, a, b) => `${a}***${b || ""}`);

/* ---------- 실패 제한 ---------- */
const fails = new Map(); // key → {n, until}
function blocked(keys) {
  const now = Date.now();
  return keys.some(([k, max]) => { const f = fails.get(k); return f && f.until > now && f.n >= max; });
}
function failed(keys) {
  const now = Date.now();
  for (const [k] of keys) {
    const f = fails.get(k);
    if (!f || f.until <= now) fails.set(k, { n: 1, until: now + 15 * 60_000 });
    else f.n++;
  }
}
function cleared(email) { fails.delete("m:" + email); }
setInterval(() => { const now = Date.now(); for (const [k, f] of fails) if (f.until <= now) fails.delete(k); }, 60_000).unref();

/* ---------- 공통 ---------- */
function reply(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" });
  res.end(JSON.stringify(obj));
}
function readBody(req, max = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > max) { reject(new Error("too large")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}
function clientIp(req) {
  // DSM 역방향 프록시가 실제 접속 위치를 X-Forwarded-For 끝에 붙이고, pp-web nginx는 그대로 넘긴다.
  // 앞쪽 값은 접속자가 마음대로 넣을 수 있으므로 마지막 값만 믿는다.
  const fwd = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  return fwd.at(-1) || req.socket.remoteAddress || "-";
}
async function call(url, headers, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
const oneId = (path, body) => call(ONE_ID_URL + path, { Authorization: "Bearer " + ONE_ID_APP_TOKEN }, body);
const session = (body) => call(SESSION_URL, { "X-Relay-Token": RELAY_TOKEN }, body);

/* ONE ID 확인 결과 → 브라우저 응답 */
async function finish(res, email, ip, keys, r) {
  if (r.status === 401) { failed(keys); return reply(res, 401, { error: "메일 주소 또는 비밀번호를 확인하세요." }); }
  if (r.status === 429) return reply(res, 429, { error: "로그인 시도가 많습니다. 15분 뒤에 다시 시도하세요." });
  if (r.status === 422) return reply(res, 422, { error: String(r.data?.message || "입력값을 확인하세요.").slice(0, 200) });
  if (r.status !== 200) return reply(res, 502, { error: "회사 계정 확인 서버(ONE ID)에 연결할 수 없습니다. 잠시 후 다시 시도하세요." });
  cleared(email);
  if (r.data.must_change_password === true) return reply(res, 200, { must_change_password: true });
  if (r.data.allowed !== true) {
    return reply(res, 403, { error: "회사 계정이 아직 파트너풀 사용 승인 전입니다. 관리자에게 문의해 주세요." });
  }
  const personId = String(r.data.person_id || "");
  const s = await session({ action: "session", email, person_id: personId, name: String(r.data.display_name || "") }).catch(() => undefined);
  log("sign-in", mask(email), "ip=" + ip, "session=" + (s ? s.status : "unreachable"));
  if (s?.status === 200 && s.data?.access_token && s.data?.refresh_token) {
    return reply(res, 200, { access_token: s.data.access_token, refresh_token: s.data.refresh_token });
  }
  if (s?.status === 404 || s?.status === 403) {
    return reply(res, 403, { error: "이 회사 메일로 만든 파트너풀 계정이 없습니다. 파트너풀 관리자에게 계정을 요청해 주세요." });
  }
  if (s?.status === 409) return reply(res, 409, { error: "계정 정보가 바뀌었습니다. 파트너풀 관리자에게 확인을 요청해 주세요." });
  return reply(res, 502, { error: "파트너풀 로그인을 마치지 못했습니다. 잠시 후 다시 시도하세요." });
}

/* ---------- 서버 ---------- */
const server = http.createServer(async (req, res) => {
  const path = (req.url || "").split("?")[0];
  if (req.method === "GET" && path === "/oneid-login/health") return reply(res, 200, { ok: true });
  if (req.method !== "POST" || !["/oneid-login/sign-in", "/oneid-login/change-password"].includes(path)) {
    return reply(res, 404, { error: "not found" });
  }
  const origin = String(req.headers.origin || "").replace(/\/+$/, "");
  if (!ORIGINS.includes(origin)) return reply(res, 403, { error: "허용되지 않은 접속 주소입니다." });
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) return reply(res, 415, { error: "잘못된 요청입니다." });

  let input;
  try {
    input = JSON.parse(await readBody(req));
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("bad");
  } catch {
    return reply(res, 400, { error: "잘못된 요청입니다." });
  }
  let email = String(input.email || "").trim().toLowerCase();
  if (email && !email.includes("@")) email += "@asetec.co.kr";
  if (!COMPANY.test(email) || email.length > 254 || SHARED.includes(email)) {
    return reply(res, 400, { error: "회사 메일(@asetec.co.kr)로 로그인해 주세요." });
  }
  const ip = clientIp(req);
  const keys = [["i:" + ip, 30], ["m:" + email, 5]];
  if (blocked(keys)) return reply(res, 429, { error: "로그인 시도가 많습니다. 15분 뒤에 다시 시도하세요." });

  try {
    if (path === "/oneid-login/sign-in") {
      const r = await oneId("/api/v1/authenticate", { email, password: String(input.password || "").slice(0, 256), client_ip: ip });
      log("authenticate", mask(email), "ip=" + ip, "status=" + r.status + (r.status === 200 ? ":" + r.data.reason : ""));
      return await finish(res, email, ip, keys, r);
    }
    const r = await oneId("/api/v1/change-password", {
      email,
      current: String(input.current || "").slice(0, 256),
      password: String(input.password || "").slice(0, 256),
      confirm: String(input.confirm || "").slice(0, 256),
      client_ip: ip,
    });
    log("change-password", mask(email), "ip=" + ip, "status=" + r.status);
    return await finish(res, email, ip, keys, r);
  } catch (e) {
    log("error", path, mask(email), String(e && e.name));
    return reply(res, 502, { error: "회사 계정 확인 서버(ONE ID)에 연결할 수 없습니다. 잠시 후 다시 시도하세요." });
  }
});
server.listen(PORT, () => log("oneid relay listening on", PORT));

/* ---------- 비활성·권한 회수 반영 ----------
   ONE ID /api/v1/events는 이 프로그램으로 로그인한 적 있는 사람의 변경만 알려 준다.
   변경이 생긴 사람은 /api/v1/check로 다시 확인해, 더 이상 허용되지 않으면 파트너풀 계정을 잠근다.
   (다시 허용되면 다음 ONE ID 로그인 때 잠금이 풀린다.) 재시작하면 처음부터 다시 훑지만, 결과는 같다. */
let cursor = 0;
async function recheck() {
  try {
    const people = new Set();
    for (let i = 0; i < 50; i++) {
      const r = await fetch(`${ONE_ID_URL}/api/v1/events?after=${cursor}`, {
        headers: { Authorization: "Bearer " + ONE_ID_APP_TOKEN }, signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) { log("events status", r.status); return; }
      const items = (await r.json()).items || [];
      for (const it of items) { cursor = Math.max(cursor, Number(it.id) || 0); if (it.entity_id) people.add(String(it.entity_id)); }
      if (items.length < 100) break;
    }
    for (const personId of people) {
      const v = await oneId("/api/v1/check", { person_id: personId, menu: "*", action: "connect" });
      if (v.status === 200 && v.data?.allowed === true) continue;
      if (v.status !== 200 && v.status !== 403 && v.status !== 404) continue; // ONE ID 오류는 다음 회차에 다시
      const s = await session({ action: "revoke", person_id: personId });
      log("revoke", "status=" + s.status, "locked=" + (s.data?.locked ?? "-"));
    }
  } catch (e) {
    log("recheck error", String(e && e.name));
  }
}
setTimeout(recheck, 10_000).unref();
setInterval(recheck, RECHECK_MS).unref();

// GitHub에서 이 파일이 바뀌면 종료 → 컨테이너 반복문이 새 버전으로 재시작
const SELF = new URL(import.meta.url).pathname;
const startMtime = statSync(SELF).mtimeMs;
setInterval(() => {
  try {
    if (statSync(SELF).mtimeMs !== startMtime) { log("oneid-relay.mjs 변경 감지, 재시작"); process.exit(0); }
  } catch { /* 동기화 중 잠깐 없을 수 있음 */ }
}, 30_000).unref();
