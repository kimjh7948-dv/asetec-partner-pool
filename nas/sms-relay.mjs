// 회사 나스(pp-sms 컨테이너)에서 도는 솔라피 문자 중계기. 외부 패키지 없음 (Node 22 내장 기능만).
//
// 왜 필요한가: 솔라피는 '문자 발송' 권한을 허용 IP가 등록된 키에만 준다. Supabase Edge Function은
// 고정 IP가 없어서, 고정 공인 IP가 있는 회사 나스가 요청을 대신 솔라피로 보낸다.
//
// 보안:
//  - 솔라피 API Secret은 나스에 없다. Edge Function이 만든 서명(Authorization)을 그대로 전달만 한다.
//  - X-Relay-Token(나스 compose의 RELAY_TOKEN = Supabase 시크릿 SMS_RELAY_TOKEN)이 맞아야 받는다.
//  - 받는 번호는 국내 휴대폰, 내용은 '[아세테크 협력파트너]'로 시작하는 짧은 문자만 허용한다.
//  - 시간당·일일 총량 제한. 번호·내용·토큰은 로그에 남기지 않는다.
//  - 이 파일이 GitHub에서 바뀌면 스스로 종료하고, 컨테이너 반복문이 새 파일로 다시 띄운다.
import http from "node:http";
import { timingSafeEqual } from "node:crypto";
import { statSync } from "node:fs";

const PORT = 8787;
const TOKEN = (process.env.RELAY_TOKEN || "").trim();
const SOLAPI_URL = "https://api.solapi.com/messages/v4/send";
const PREFIX = "[아세테크 협력파트너]";
const LIMIT_HOUR = 60;
const LIMIT_DAY = 300;

if (TOKEN.length < 24) {
  console.error("RELAY_TOKEN이 비어 있거나 너무 짧습니다. compose.yaml을 확인하세요.");
  process.exit(1);
}

const sent = []; // 발송 시각(ms) 목록 — 총량 제한용
function underLimit(now) {
  while (sent.length && now - sent[0] > 86_400_000) sent.shift();
  const lastHour = sent.filter((t) => now - t < 3_600_000).length;
  return lastHour < LIMIT_HOUR && sent.length < LIMIT_DAY;
}
function tokenOk(v) {
  const a = Buffer.from(String(v || ""));
  const b = Buffer.from(TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}
function reply(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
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

const server = http.createServer(async (req, res) => {
  const path = (req.url || "").split("?")[0];
  if (req.method === "GET" && path === "/sms-relay/health") return reply(res, 200, { ok: true });
  if (req.method !== "POST" || path !== "/sms-relay/send") return reply(res, 404, { errorCode: "NotFound" });
  if (!tokenOk(req.headers["x-relay-token"])) return reply(res, 401, { errorCode: "RelayUnauthorized" });

  const auth = String(req.headers["authorization"] || "");
  if (!/^HMAC-SHA256 apiKey=[^,\s]+, date=[^,\s]+, salt=[^,\s]+, signature=[0-9a-f]{64}$/.test(auth)) {
    return reply(res, 400, { errorCode: "RelayBadAuthHeader" });
  }
  let msg;
  try {
    msg = JSON.parse(await readBody(req))?.message;
  } catch {
    return reply(res, 400, { errorCode: "RelayBadBody" });
  }
  const to = String(msg?.to || "");
  const from = String(msg?.from || "");
  const text = String(msg?.text || "");
  if (!/^01[016789]\d{7,8}$/.test(to) || !/^\d{8,12}$/.test(from) || !text.startsWith(PREFIX) || text.length > 80) {
    return reply(res, 400, { errorCode: "RelayRejected" });
  }
  const now = Date.now();
  if (!underLimit(now)) {
    console.error(new Date().toISOString(), "limit reached");
    return reply(res, 429, { errorCode: "RelayLimit" });
  }
  sent.push(now);

  try {
    const r = await fetch(SOLAPI_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: auth },
      body: JSON.stringify({ message: { to, from, text } }),
      signal: AbortSignal.timeout(12000),
    });
    const out = await r.text();
    console.log(new Date().toISOString(), "solapi", r.status);
    res.writeHead(r.status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    res.end(out);
  } catch (e) {
    console.error(new Date().toISOString(), "solapi error", String(e));
    reply(res, 502, { errorCode: "RelayUpstream" });
  }
});
server.listen(PORT, () => console.log(new Date().toISOString(), "sms relay listening on", PORT));

// GitHub에서 이 파일이 바뀌면 종료 → 컨테이너 반복문이 새 버전으로 재시작
const SELF = new URL(import.meta.url).pathname;
const startMtime = statSync(SELF).mtimeMs;
setInterval(() => {
  try {
    if (statSync(SELF).mtimeMs !== startMtime) {
      console.log("sms-relay.mjs 변경 감지, 재시작");
      process.exit(0);
    }
  } catch { /* 동기화 중 잠깐 없을 수 있음 */ }
}, 30_000).unref();
