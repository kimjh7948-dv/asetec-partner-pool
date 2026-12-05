// 접속 코드를 확인한 뒤에만 계정을 만듭니다 (메일 발송 없이 바로 로그인 가능)
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: { email?: string; password?: string; code?: string };
  try { body = await req.json(); } catch { return json({ error: "잘못된 요청입니다." }, 400); }
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const code = String(body.code || "").trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "이메일 형식을 확인해 주세요." }, 400);
  if (password.length < 8) return json({ error: "비밀번호는 8자 이상으로 정해 주세요." }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data: gate } = await admin.from("gate").select("access_code").eq("id", 1).maybeSingle();
  if (!gate || !code || gate.access_code !== code) {
    await new Promise((r) => setTimeout(r, 800));
    return json({ error: "접속 코드가 맞지 않습니다. 아세테크 담당자에게 확인해 주세요." }, 403);
  }
  // 접속 코드 통과 표시(5분 유효): DB 트리거가 이 표시가 있는 이메일만 가입을 허용
  const { error: pe } = await admin.from("pending_signup").upsert({ email, created_at: new Date().toISOString() });
  if (pe) return json({ error: "가입 준비 중 오류: " + pe.message }, 500);
  const { error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, app_metadata: { gate: "ok" },
  });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) return json({ error: "이미 가입된 이메일입니다. 로그인해 주세요." }, 409);
    return json({ error: "가입하지 못했습니다: " + error.message }, 400);
  }
  return json({ ok: true });
});
