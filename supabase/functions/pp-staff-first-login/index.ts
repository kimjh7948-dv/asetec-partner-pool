import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store",
};
const clientOptions = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const passwordProblem = "새 비밀번호는 12~72바이트로 정하고 초기 비밀번호와 다르게 입력해 주세요.";
type StaffSetup = { setup_id: string; user_id: string | null };

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: cors });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: Record<string, unknown>;
  try {
    const payload = await req.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("invalid body");
    body = payload;
  } catch {
    return json({ error: "잘못된 요청입니다." }, 400);
  }

  const { action } = body;
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const starter = Deno.env.get("PP_STAFF_INITIAL_PASSWORD");
  if (!starter) return json({ error: "직원 첫 로그인 설정을 관리자에게 확인해 주세요." }, 503);
  if (email.length > 254 || !emailPattern.test(email) || (action !== "send_code" && action !== "set_password")) {
    return json({ error: "회사 이메일과 요청 내용을 확인해 주세요." }, 400);
  }
  if (body.initial_password !== starter) return json({ error: "초기 비밀번호를 확인해 주세요." }, 400);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, clientOptions);
  const authClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, clientOptions);
  const lookup = async () => {
    const { data, error } = await admin.rpc("pp_staff_setup_for_email", { p_email: email });
    return { data: data as StaffSetup | null, error };
  };
  const first = await lookup();
  if (first.error) return json({ error: "직원 첫 로그인 상태를 확인할 수 없습니다." }, 503);

  if (action === "send_code") {
    if (!first.data) return json({ ok: true });
    if (!first.data.user_id) {
      const { error } = await admin.auth.admin.createUser({
        email,
        password: crypto.randomUUID() + crypto.randomUUID(),
        app_metadata: { pp_staff_signup: true },
      });
      if (error && error.code !== "email_exists" && error.code !== "user_already_exists") {
        return json({ error: "직원 계정을 준비하지 못했습니다. 담당자에게 문의해 주세요." }, 503);
      }
    }
    const { error } = await authClient.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    if (error) {
      if (error.status === 429) return json({ error: "인증번호 요청이 많습니다. 잠시 후 다시 시도해 주세요." }, 429);
      return json({ error: "인증 메일을 보낼 수 없습니다. 담당자에게 문의해 주세요." }, 503);
    }
    return json({ ok: true });
  }

  const code = typeof body.code === "string" ? body.code.trim() : "";
  const password = typeof body.new_password === "string" ? body.new_password : "";
  const length = new TextEncoder().encode(password).length;
  if (password.length < 12 || length > 72 || password === starter) return json({ error: passwordProblem }, 400);
  if (!/^\d{6,8}$/.test(code) || !first.data?.user_id) {
    return json({ error: "회사 메일 인증번호를 확인해 주세요." }, 400);
  }
  const { data, error } = await authClient.auth.verifyOtp({ email, token: code, type: "email" });
  const session = data.session;
  if (error || !session || data.user?.id !== first.data.user_id || data.user?.email?.toLowerCase() !== email) {
    return json({ error: "회사 메일 인증번호가 맞지 않거나 만료됐습니다." }, 400);
  }
  const verified = await lookup();
  const logout = await authClient.auth.admin.signOut(session.access_token, "global");
  if (logout.error || verified.error) return json({ error: "인증을 마치지 못했습니다. 새 인증번호로 다시 시도해 주세요." }, 503);
  if (verified.data?.setup_id !== first.data.setup_id || verified.data?.user_id !== data.user.id) {
    return json({ error: "직원 등록 정보가 바뀌었습니다. 담당자에게 확인해 주세요." }, 409);
  }
  const updated = await admin.auth.admin.updateUserById(data.user.id, {
    password,
    app_metadata: { pp_staff_setup_id: first.data.setup_id },
  });
  if (updated.error) return json({ error: "비밀번호를 저장하지 못했습니다. 새 인증번호로 다시 시도해 주세요." }, 503);
  return json({ ok: true });
});
