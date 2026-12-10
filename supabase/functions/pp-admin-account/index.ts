// 관리자 전용: 직원 계정 만들기·권한 변경·비밀번호 재설정·삭제 (접속 코드/메일 인증 없이)
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const ROLES = ["admin", "viewer", "eval", "view", "partner"] as const;
type Role = typeof ROLES[number];
const toEmail = (id: string) => { const v = id.trim().toLowerCase(); return v.includes("@") ? v : v + "@asetec.co.kr"; };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const auth = req.headers.get("Authorization") || "";
  const caller = createClient(url, anonKey, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: me } = await caller.auth.getUser();
  if (!me?.user) return json({ error: "다시 로그인해 주세요." }, 401);
  let b: Record<string, any>;
  try { b = await req.json(); } catch { return json({ error: "잘못된 요청입니다." }, 400); }
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  // 본인: 첫 로그인 비밀번호 변경 (관리자가 아니어도 가능)
  if (b.action === "self_set_password") {
    if ((me.user.app_metadata as any)?.pp_must_change !== true) return json({ error: "비밀번호 변경은 '내 계정 설정'에서 해 주세요." }, 400);
    const pw = String(b.password || "");
    if (pw.length < 8) return json({ error: "비밀번호는 8자 이상으로 정해 주세요." }, 400);
    if (pw === "asetec0000") return json({ error: "초기 비밀번호와 다른 비밀번호로 정해 주세요." }, 400);
    const meta = { ...(me.user.app_metadata || {}), pp_must_change: false };
    const { error } = await admin.auth.admin.updateUserById(me.user.id, { password: pw, app_metadata: meta });
    return error ? json({ error: error.message }, 400) : json({ ok: true });
  }

  const { data: isAdmin } = await caller.rpc("pp_is_admin");
  if (isAdmin !== true) return json({ error: "관리자만 사용할 수 있습니다." }, 403);
  const myEmail = (me.user.email || "").toLowerCase();

  async function setRole(email: string, role: Role, name = "") {
    await admin.from("admins").delete().eq("email", email);
    await admin.from("viewers").delete().eq("email", email);
    await admin.from("staff").delete().eq("email", email);
    if (role === "admin") await admin.from("admins").insert({ email });
    if (role === "viewer") await admin.from("viewers").insert({ email, note: name || "관리자가 만든 계정" });
    if (role === "eval" || role === "view") await admin.from("staff").insert({ email, role, name: name || email.split("@")[0], first_login_id: null });
  }

  async function createOne(id: string, role: Role, pw: string, name: string, mustChange: boolean) {
    const email = toEmail(id);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { email, ok: false, error: "아이디(또는 이메일) 형식 오류" };
    await admin.from("pending_signup").upsert({ email, created_at: new Date().toISOString() });
    const { error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true, app_metadata: { pp_created_by: myEmail, pp_must_change: mustChange },
      user_metadata: name ? { name, display_name: name, full_name: name } : {} });
    if (error) return { email, ok: false, error: /already|registered|exists/i.test(error.message) ? "이미 있는 아이디" : error.message };
    await setRole(email, role, name);
    return { email, ok: true };
  }

  const action = String(b.action || "");
  if (action === "bulk_create") {
    const role = String(b.role || "") as Role; const pw = String(b.password || "");
    if (!ROLES.includes(role)) return json({ error: "권한을 골라 주세요." }, 400);
    if (pw.length < 8) return json({ error: "비밀번호는 8자 이상으로 정해 주세요." }, 400);
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 200) : [];
    if (!rows.length) return json({ error: "만들 계정을 한 줄에 하나씩 넣어 주세요." }, 400);
    const results = [];
    for (const r of rows) results.push(await createOne(String(r.id || ""), role, pw, String(r.name || ""), b.must_change !== false));
    return json({ ok: true, results });
  }
  if (action === "list") {
    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (error) return json({ error: error.message }, 500);
    const [a, v, s] = await Promise.all([admin.from("admins").select("email"), admin.from("viewers").select("email,note"), admin.from("staff").select("email,role,name")]);
    const A = new Set((a.data || []).map((x) => x.email)), V = new Map((v.data || []).map((x) => [x.email, x.note])), S = new Map((s.data || []).map((x) => [x.email, x]));
    const users = data.users.map((u) => {
      const must = !!(u.app_metadata as any)?.pp_must_change;
      const e = (u.email || "").toLowerCase(); const st = S.get(e);
      const role = A.has(e) ? "admin" : V.has(e) ? "viewer" : st ? (st.role === "eval" ? "eval" : "view") : "partner";
      return { email: e, role, name: (u.user_metadata as any)?.name || st?.name || V.get(e) || "", created: u.created_at, last: u.last_sign_in_at, must };
    });
    return json({ users, me: myEmail });
  }

  const email = toEmail(String(b.id || b.email || ""));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "아이디(또는 이메일)를 확인해 주세요." }, 400);
  const role = String(b.role || "") as Role;
  const pw = String(b.password || "");

  if (action === "create") {
    if (!ROLES.includes(role)) return json({ error: "권한을 골라 주세요." }, 400);
    if (pw.length < 8) return json({ error: "비밀번호는 8자 이상으로 정해 주세요." }, 400);
    const r = await createOne(email, role, pw, String(b.name || ""), b.must_change !== false);
    return r.ok ? json({ ok: true, email }) : json({ error: "만들지 못했습니다: " + r.error }, 400);
  }
  if (action === "set_role") {
    if (!ROLES.includes(role)) return json({ error: "권한을 골라 주세요." }, 400);
    if (email === myEmail && role !== "admin") return json({ error: "본인 관리자 권한은 여기서 내릴 수 없습니다." }, 400);
    await setRole(email, role, String(b.name || ""));
    return json({ ok: true });
  }
  if (action === "reset_password" || action === "delete") {
    const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const u = data?.users.find((x) => (x.email || "").toLowerCase() === email);
    if (!u) return json({ error: "없는 계정입니다." }, 404);
    if (action === "reset_password") {
      if (pw.length < 8) return json({ error: "비밀번호는 8자 이상으로 정해 주세요." }, 400);
      const { error } = await admin.auth.admin.updateUserById(u.id, { password: pw, app_metadata: { ...(u.app_metadata || {}), pp_must_change: b.must_change !== false } });
      return error ? json({ error: error.message }, 400) : json({ ok: true });
    }
    if (email === myEmail) return json({ error: "본인 계정은 삭제할 수 없습니다." }, 400);
    await setRole(email, "partner");
    const { error } = await admin.auth.admin.deleteUser(u.id);
    return error ? json({ error: error.message }, 400) : json({ ok: true });
  }
  return json({ error: "알 수 없는 요청입니다." }, 400);
});
