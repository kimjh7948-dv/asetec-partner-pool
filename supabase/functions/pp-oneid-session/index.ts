// 직원 ONE ID 로그인 (회사 나스 oneid-relay 전용 입구)
//
// 흐름: 브라우저 → 나스 /oneid-login (ONE ID에서 회사 메일·비밀번호 확인) → 이 함수 → Supabase 로그인 발급
//  - 이 함수는 비밀번호를 받지 않는다. 비밀번호 확인은 ONE ID가 끝낸 뒤 나스 중계기가 호출한다.
//  - X-Relay-Token(시크릿 PP_ONEID_RELAY_TOKEN = 나스 compose RELAY_TOKEN)이 맞아야 받는다.
//  - 대상은 파트너풀에 이미 있는 직원 계정(viewers·admins 표의 @asetec.co.kr)뿐. 파트너·공용 계정은 거절.
//  - 로그인할 때 그 계정의 Supabase 비밀번호를 무작위로 바꿔, 공통 초기 비밀번호로는 더 이상 들어올 수 없게 한다
//    (관리자 계정은 예외: 나스가 멈춰도 들어올 수 있게 기존 비밀번호 유지).
//  - action "revoke": ONE ID에서 비활성·권한 회수된 사람의 파트너풀 계정을 잠가 기존 로그인 갱신을 막는다.
import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const headers = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" };
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const COMPANY = /^[a-z0-9._%+-]+@asetec\.co\.kr$/;
const SHARED = ["asetec@asetec.co.kr"];
const PERSON = /^[A-Za-z0-9_-]{1,64}$/;
const LOCK = "87600h";

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers });
}
async function tokenOk(given: string, expected: string) {
  // 길이·내용이 달라도 같은 시간이 걸리도록 해시끼리 비교
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(given)), crypto.subtle.digest("SHA-256", enc.encode(expected))]);
  const x = new Uint8Array(a), y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
function randomPassword() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/[^A-Za-z0-9]/g, "").slice(0, 40) + "!a1";
}

type AuthUser = { id: string; email?: string; app_metadata?: unknown; user_metadata?: unknown };
// 조건에 맞는 첫 계정. 없으면 null, 조회 실패면 undefined
// deno-lint-ignore no-explicit-any
async function findUser(admin: any, match: (u: AuthUser) => boolean): Promise<AuthUser | null | undefined> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) return undefined;
    const hit = (data.users as AuthUser[]).find(match);
    if (hit) return hit;
    if (data.users.length < 200) return null;
  }
  return null;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const expected = (Deno.env.get("PP_ONEID_RELAY_TOKEN") || "").trim();
  if (expected.length < 32) return json({ error: "not configured", code: "NOT_CONFIGURED" }, 503);
  if (!(await tokenOk(req.headers.get("x-relay-token") || "", expected))) return json({ error: "unauthorized" }, 401);

  let body: Record<string, unknown>;
  try {
    const payload = await req.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("invalid");
    body = payload;
  } catch {
    return json({ error: "bad request" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, clientOptions);
  const authClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, clientOptions);
  const personId = typeof body.person_id === "string" ? body.person_id : "";
  if (!PERSON.test(personId)) return json({ error: "bad person" }, 400);

  if (body.action === "revoke") {
    // ONE ID 사람 id로 연결된 계정을 찾아 잠금 (관리자 계정 포함: ONE ID에서 막으면 여기서도 막는다)
    const u = await findUser(admin, (x) => (x.app_metadata as Record<string, unknown>)?.pp_oneid_person === personId);
    if (u === undefined) return json({ error: "lookup failed" }, 503);
    if (!u) return json({ ok: true, locked: 0 });
    const r = await admin.auth.admin.updateUserById(u.id, { ban_duration: LOCK });
    if (r.error) return json({ error: "lock failed" }, 503);
    return json({ ok: true, locked: 1 });
  }

  if (body.action !== "session") return json({ error: "bad action" }, 400);
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body.name === "string" ? body.name.trim().slice(0, 40) : "";
  if (!COMPANY.test(email) || SHARED.includes(email)) return json({ error: "not staff", code: "NOT_STAFF" }, 403);

  // 파트너풀 직원 계정(보기 전용·관리자)만. 이 표에 없으면 관리자가 '직원 계정'에서 먼저 만들어야 한다.
  const [viewer, adminRow] = await Promise.all([
    admin.from("viewers").select("email").eq("email", email).maybeSingle(),
    admin.from("admins").select("email").eq("email", email).maybeSingle(),
  ]);
  if (viewer.error || adminRow.error) return json({ error: "lookup failed" }, 503);
  const isAdmin = !!adminRow.data;
  if (!viewer.data && !isAdmin) return json({ error: "no account", code: "NO_ACCOUNT" }, 404);

  // 1) 계정 찾기 (직원 계정은 수백 명 이내라 목록을 훑는다)
  const user = await findUser(admin, (u) => u.email?.toLowerCase() === email);
  if (user === undefined) return json({ error: "lookup failed" }, 503);
  if (!user) return json({ error: "no account", code: "NO_ACCOUNT" }, 404);
  const meta = (user.app_metadata || {}) as Record<string, unknown>;
  const linked = meta.pp_oneid_person;
  if (typeof linked === "string" && linked !== personId) {
    // 같은 메일이 ONE ID의 다른 사람에게 옮겨 갔다: 자동으로 넘기지 않고 관리자 확인
    return json({ error: "identity changed", code: "IDENTITY_CHANGED" }, 409);
  }

  // 2) 잠금 해제·ONE ID 표시·(관리자 외) 비밀번호 무작위화 — 로그인 정보를 만들기 전에 끝낸다
  const update: Record<string, unknown> = {
    ban_duration: "none",
    app_metadata: { ...meta, pp_oneid: true, pp_oneid_person: personId, pp_must_change: false },
  };
  if (!isAdmin) update.password = randomPassword();
  const userMeta = (user.user_metadata || {}) as Record<string, unknown>;
  if (name && !userMeta.name) update.user_metadata = { ...userMeta, name };
  const updated = await admin.auth.admin.updateUserById(user.id, update);
  if (updated.error) return json({ error: "update failed" }, 503);

  // 3) 새 일회용 링크를 서버에서 바로 써서 로그인 정보를 만든다 (메일은 보내지 않음)
  const link = await admin.auth.admin.generateLink({ type: "magiclink", email });
  const hashed = link.data?.properties?.hashed_token;
  if (link.error || !hashed || link.data.user?.id !== user.id) return json({ error: "session failed" }, 503);
  let verified = await authClient.auth.verifyOtp({ token_hash: hashed, type: "email" });
  if (verified.error) verified = await authClient.auth.verifyOtp({ token_hash: hashed, type: "magiclink" });
  const session = verified.data?.session;
  if (verified.error || !session || verified.data.user?.id !== user.id) return json({ error: "session failed" }, 503);
  return json({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
  });
});
