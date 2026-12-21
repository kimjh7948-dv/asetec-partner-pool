// 파트너 가입 (휴대폰 문자 인증. 문자 설정이 없을 때만 접속 코드) / 비밀번호 분실 시 문자로 재설정
// 2026-12-21: 문자 인증이 켜져 있으면 접속 코드를 묻지 않음. 회사 메일(@asetec.co.kr)은 가입 불가(직원은 ONE ID 로그인).
//
// 동작(action):
//   (없음)      가입. (문자 설정이 있으면) 휴대폰 인증번호 확인, 없으면 접속 코드 확인 → 계정 생성
//   send_code  인증번호 문자 발송. purpose = "signup" | "reset"
//   reset      휴대폰 인증번호 확인 → 새 비밀번호 저장
//
// 문자 발송: 솔라피(SOLAPI). 아래 3개 시크릿이 모두 있어야 휴대폰 인증이 켜집니다.
//   SOLAPI_API_KEY, SOLAPI_API_SECRET, SOLAPI_SENDER(솔라피에 등록한 발신번호, 숫자만)
// 시크릿이 없으면 예전처럼 접속 코드만으로 가입합니다(배포 순서와 무관하게 사이트가 멈추지 않게 하기 위함).
//
// 회사 나스 경유(SMS_RELAY_URL + SMS_RELAY_TOKEN): 솔라피는 문자 발송 키에 '허용 IP'를 반드시 등록하게 하는데
// Supabase Edge Function은 고정 IP가 없다. 그래서 서명(HMAC)은 여기서 만들고, 실제 요청은 회사 나스
// (고정 공인 IP)의 pp-sms 중계기가 솔라피로 그대로 전달한다. 솔라피 Secret은 나스에 두지 않는다.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 남용 방지 기준 (문자 1건 = 비용)
const CODE_TTL_MIN = 5;          // 인증번호 유효 시간
const MAX_ATTEMPTS = 5;          // 인증번호 1개당 틀릴 수 있는 횟수
const RESEND_GAP_SEC = 60;       // 같은 번호 재발송 간격
const PER_PHONE_HOUR = 5;        // 같은 번호 1시간 발송 한도
const PER_PHONE_DAY = 10;        // 같은 번호 하루 발송 한도
const PER_IP_HOUR = 20;          // 같은 접속 위치 1시간 발송 한도

const SOLAPI_KEY = Deno.env.get("SOLAPI_API_KEY") || "";
const SOLAPI_SECRET = Deno.env.get("SOLAPI_API_SECRET") || "";
const SOLAPI_SENDER = (Deno.env.get("SOLAPI_SENDER") || "").replace(/\D/g, "");
const RELAY_URL = (Deno.env.get("SMS_RELAY_URL") || "").trim();
const RELAY_TOKEN = (Deno.env.get("SMS_RELAY_TOKEN") || "").trim();
const smsReady = !!(SOLAPI_KEY && SOLAPI_SECRET && SOLAPI_SENDER);
// 설정이 빠졌을 때 어느 이름이 없는지만 알려줌 (값은 절대 노출하지 않음)
const smsMissing = [["SOLAPI_API_KEY", SOLAPI_KEY], ["SOLAPI_API_SECRET", SOLAPI_SECRET], ["SOLAPI_SENDER", SOLAPI_SENDER]]
  .filter(([, v]) => !v).map(([k]) => k);
const smsNotReady = () => {
  console.error("sms not configured, missing:", smsMissing.join(","));
  return json({ error: `문자 인증 준비 중입니다. 아세테크 담당자에게 문의해 주세요. (설정 확인: ${smsMissing.join(", ")} 없음)` }, 503);
};
const PEPPER = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** 010-1234-5678 / 01012345678 / +82 10 1234 5678 → 821012345678. 휴대폰 번호가 아니면 "" */
function normPhone(v: unknown): string {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("82")) d = "0" + d.slice(2);
  if (!/^01[016789]\d{7,8}$/.test(d)) return "";
  return "82" + d.slice(1);
}
const domestic = (p: string) => "0" + p.slice(2);

async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const codeHash = (phone: string, purpose: string, code: string) => sha256(`${phone}:${purpose}:${code}:${PEPPER}`);
function sixDigits(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000;
  return String(n).padStart(6, "0");
}

/** 솔라피 단건 발송. 성공 여부만 돌려주고 번호·내용은 로그에 남기지 않습니다. */
async function sendSms(phone: string, text: string): Promise<boolean> {
  const date = new Date().toISOString();
  const salt = crypto.randomUUID().replace(/-/g, "");
  const signature = await hmacHex(SOLAPI_SECRET, date + salt);
  const viaRelay = !!(RELAY_URL && RELAY_TOKEN);
  try {
    const r = await fetch(viaRelay ? RELAY_URL : "https://api.solapi.com/messages/v4/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `HMAC-SHA256 apiKey=${SOLAPI_KEY}, date=${date}, salt=${salt}, signature=${signature}`,
        ...(viaRelay ? { "X-Relay-Token": RELAY_TOKEN } : {}),
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ message: { to: domestic(phone), from: SOLAPI_SENDER, text } }),
    });
    const out = await r.json().catch(() => ({}));
    const status = String(out?.statusCode || "");
    if (!r.ok || (status && !status.startsWith("2"))) {
      console.error("solapi send failed", viaRelay ? "(relay)" : "", r.status, status, out?.errorCode || "", out?.statusMessage || out?.errorMessage || "");
      return false;
    }
    return true;
  } catch (e) {
    console.error("solapi send error", viaRelay ? "(relay)" : "", String(e));
    return false;
  }
}

async function accessCodeOk(code: string): Promise<boolean> {
  const { data: gate } = await admin.from("gate").select("access_code").eq("id", 1).maybeSingle();
  // 휴대폰 자동 대문자 해제·띄어쓰기 때문에 틀리는 일이 많아 대소문자·공백은 무시하고 비교
  const norm = (v: string) => String(v || "").replace(/\s+/g, "").toUpperCase();
  return !!(gate && code && norm(gate.access_code) === norm(code));
}
async function phoneOwner(phone: string): Promise<string | null> {
  const { data } = await admin.from("pp_phone_accounts").select("user_id").eq("phone", phone).maybeSingle();
  return data?.user_id || null;
}

/** 가장 최근 인증번호를 확인. 맞으면 기록 id, 아니면 오류 문구 */
async function checkCode(phone: string, purpose: string, code: string): Promise<{ id?: number; error?: string }> {
  if (!/^\d{6}$/.test(code)) return { error: "문자로 받은 인증번호 6자리를 입력해 주세요." };
  const { data: row } = await admin.from("pp_phone_codes")
    .select("id, code_hash, attempts, expires_at")
    .eq("phone", phone).eq("purpose", purpose).is("used_at", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!row || new Date(row.expires_at).getTime() < Date.now()) return { error: "인증번호가 만료됐습니다. 다시 받아 주세요." };
  if (row.attempts >= MAX_ATTEMPTS) return { error: "인증번호를 여러 번 틀렸습니다. 새 인증번호를 받아 주세요." };
  if (row.code_hash !== await codeHash(phone, purpose, code)) {
    await admin.from("pp_phone_codes").update({ attempts: row.attempts + 1 }).eq("id", row.id);
    await sleep(500);
    return { error: "인증번호가 맞지 않습니다." };
  }
  return { id: row.id };
}
const markUsed = (id: number) => admin.from("pp_phone_codes").update({ used_at: new Date().toISOString() }).eq("id", id);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: Record<string, unknown>;
  try {
    const b = await req.json();
    if (!b || typeof b !== "object" || Array.isArray(b)) throw new Error();
    body = b;
  } catch { return json({ error: "잘못된 요청입니다." }, 400); }
  const action = String(body.action || "signup");

  /* ---------- 인증번호 발송 ---------- */
  if (action === "send_code") {
    if (!smsReady) return smsNotReady();
    const purpose = body.purpose === "reset" ? "reset" : "signup";
    const phone = normPhone(body.phone);
    if (!phone) return json({ error: "휴대폰 번호를 확인해 주세요. (예: 010-1234-5678)" }, 400);

    let sendTo = true; // 재설정: 가입되지 않은 번호면 실제로 보내지 않음(가입 여부를 알려주지 않기 위해 응답은 같게)
    if (purpose === "signup") {
      // 2026-12-21 이사님 결정: 휴대폰 문자 인증이 켜져 있으면 접속 코드 없이 가입 (가입 후 관리자 승인 전에는 본인 신청서만 보임)
      if (!smsReady && !await accessCodeOk(String(body.code || "").trim())) {
        await sleep(800);
        return json({ error: "접속 코드가 맞지 않습니다. 아세테크 담당자에게 확인해 주세요." }, 403);
      }
      if (await phoneOwner(phone)) return json({ error: "이미 가입된 휴대폰 번호입니다. 로그인하거나 '비밀번호 찾기'를 이용해 주세요." }, 409);
    } else {
      sendTo = !!(await phoneOwner(phone));
    }

    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    const ipHash = ip ? await sha256(`ip:${ip}:${PEPPER}`) : null;
    const since = (sec: number) => new Date(Date.now() - sec * 1000).toISOString();
    const { data: recent } = await admin.from("pp_phone_codes").select("created_at")
      .eq("phone", phone).gte("created_at", since(86400)).order("created_at", { ascending: false });
    const rows = recent || [];
    if (rows[0] && Date.now() - new Date(rows[0].created_at).getTime() < RESEND_GAP_SEC * 1000) {
      return json({ error: "인증번호는 1분 뒤에 다시 받을 수 있습니다." }, 429);
    }
    const lastHour = rows.filter((r) => new Date(r.created_at).getTime() > Date.now() - 3600_000).length;
    if (lastHour >= PER_PHONE_HOUR || rows.length >= PER_PHONE_DAY) {
      return json({ error: "인증번호 요청이 너무 많습니다. 잠시 후 다시 시도하거나 담당자에게 문의해 주세요." }, 429);
    }
    if (ipHash) {
      const { count } = await admin.from("pp_phone_codes").select("id", { count: "exact", head: true })
        .eq("ip_hash", ipHash).gte("created_at", since(3600));
      if ((count || 0) >= PER_IP_HOUR) return json({ error: "인증번호 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요." }, 429);
    }

    const code = sixDigits();
    const { data: ins, error: ie } = await admin.from("pp_phone_codes").insert({
      phone, purpose, ip_hash: ipHash, code_hash: await codeHash(phone, purpose, code),
      expires_at: new Date(Date.now() + CODE_TTL_MIN * 60_000).toISOString(),
    }).select("id").single();
    if (ie || !ins) return json({ error: "인증번호를 준비하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 500);

    if (sendTo) {
      // 90바이트(한글 45자) 안: 단문 요금. 운영 주체(아세온)를 함께 표시 (2026-12-08 결정)
      const ok = await sendSms(phone, `[아세테크 협력파트너] 인증번호 ${code} (${CODE_TTL_MIN}분 안에 입력) 운영:아세온`);
      if (!ok) {
        await markUsed(ins.id);
        return json({ error: "문자를 보내지 못했습니다. 번호를 확인하거나 잠시 후 다시 시도해 주세요." }, 502);
      }
    }
    if (Math.random() < 0.05) admin.rpc("pp_phone_codes_prune").then(() => {}, () => {});
    return json({ ok: true, ttl: CODE_TTL_MIN * 60 });
  }

  /* ---------- 비밀번호 재설정 ---------- */
  if (action === "reset") {
    if (!smsReady) return smsNotReady();
    const phone = normPhone(body.phone);
    const password = String(body.password || "");
    if (!phone) return json({ error: "휴대폰 번호를 확인해 주세요." }, 400);
    if (password.length < 8 || new TextEncoder().encode(password).length > 72) {
      return json({ error: "새 비밀번호는 8자 이상으로 정해 주세요." }, 400);
    }
    const chk = await checkCode(phone, "reset", String(body.sms_code || "").trim());
    if (chk.error) return json({ error: chk.error }, 400);
    const userId = await phoneOwner(phone);
    if (!userId) return json({ error: "인증번호가 맞지 않습니다." }, 400);
    await markUsed(chk.id!);
    const { data: u, error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) return json({ error: "비밀번호를 저장하지 못했습니다. 담당자에게 문의해 주세요." }, 500);
    // 로그인 아이디를 잊은 경우를 위해 이메일을 돌려줌 (휴대폰 인증을 마친 본인에게만)
    return json({ ok: true, email: u.user?.email || "" });
  }

  /* ---------- 가입 ---------- */
  if (action !== "signup") return json({ error: "잘못된 요청입니다." }, 400);
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const code = String(body.code || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return json({ error: "이메일 형식을 확인해 주세요." }, 400);
  if (password.length < 8 || new TextEncoder().encode(password).length > 72) return json({ error: "비밀번호는 8자 이상으로 정해 주세요." }, 400);
  if (/@asetec\.co\.kr$/.test(email)) {
    return json({ error: "아세테크 직원은 가입하지 않고 [로그인]에서 회사 메일과 위키 비밀번호로 들어옵니다." }, 400);
  }
  if (!smsReady && !await accessCodeOk(code)) {
    await sleep(800);
    return json({ error: "접속 코드가 맞지 않습니다. 아세테크 담당자에게 확인해 주세요." }, 403);
  }

  let phone = "", codeId = 0;
  if (smsReady) {
    phone = normPhone(body.phone);
    if (!phone) return json({ error: "휴대폰 번호를 입력하고 문자 인증을 해 주세요." }, 400);
    if (await phoneOwner(phone)) return json({ error: "이미 가입된 휴대폰 번호입니다. 로그인하거나 '비밀번호 찾기'를 이용해 주세요." }, 409);
    const chk = await checkCode(phone, "signup", String(body.sms_code || "").trim());
    if (chk.error) return json({ error: chk.error }, 400);
    codeId = chk.id!;
  }

  // 접속 코드 통과 표시(5분 유효): DB 트리거가 이 표시가 있는 이메일만 가입을 허용
  const { error: pe } = await admin.from("pending_signup").upsert({ email, created_at: new Date().toISOString() });
  if (pe) return json({ error: "가입 준비 중 오류가 났습니다. 잠시 후 다시 시도해 주세요." }, 500);
  const { data: created, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true,
    app_metadata: phone ? { gate: "ok", pp_phone: phone } : { gate: "ok" },
  });
  if (error || !created.user) {
    if (error && /already|registered|exists/i.test(error.message)) return json({ error: "이미 가입된 이메일입니다. 로그인해 주세요." }, 409);
    return json({ error: "가입하지 못했습니다. 잠시 후 다시 시도해 주세요." }, 400);
  }
  if (phone) {
    await markUsed(codeId);
    const { error: le } = await admin.from("pp_phone_accounts").insert({ phone, user_id: created.user.id });
    if (le) {
      // 거의 동시에 같은 번호로 두 번 가입한 경우: 나중 계정은 지워서 번호 1개 = 계정 1개를 지킴
      await admin.auth.admin.deleteUser(created.user.id);
      return json({ error: "이미 가입된 휴대폰 번호입니다. 로그인해 주세요." }, 409);
    }
  }
  return json({ ok: true });
});
