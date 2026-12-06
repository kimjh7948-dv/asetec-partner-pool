import { timingSafeEqual } from "node:crypto";

type Delivery = {
  id: string;
  link: string;
  claim: string;
  email: string;
  kind: "reply" | "hold";
  deadline: number;
};
type ProviderResult =
  | { status: "sent"; providerId: string }
  | { status: "retry" | "failed"; error: string };
type Settings = {
  database: string;
  serviceKey: string;
  apiKey: string;
  from: string;
};

const siteUrl = "https://kimjh7948-dv.github.io/asetec-partner-pool/";
const seoulTime = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Seoul",
});
const encoder = new TextEncoder();
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isAuthorized(request: Request, secret: string) {
  if (secret.length < 32) return false;
  const expected = encoder.encode("Bearer " + secret);
  const received = encoder.encode(request.headers.get("Authorization") || "");
  return received.length === expected.length &&
    timingSafeEqual(received, expected);
}

async function rpc<T>(
  settings: Settings,
  fetcher: typeof fetch,
  name: string,
  args: object,
) {
  const response = await fetcher(
    new URL("/rest/v1/rpc/" + name, settings.database),
    {
      method: "POST",
      headers: {
        "apikey": settings.serviceKey,
        "Authorization": "Bearer " + settings.serviceKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(5_000),
    },
  );
  if (!response.ok) throw new Error("Database operation failed");
  return await response.json() as T;
}

function emailBody(delivery: Delivery, from: string) {
  const link = new URL(siteUrl);
  link.hash = "staffing-email=" + delivery.link;
  const reply = delivery.kind === "reply";
  const title = reply ? "회신 기한이 지났습니다" : "가예약 만료가 임박했습니다";
  const deadline = seoulTime.format(delivery.deadline) + " (한국 시간)";
  return {
    from,
    to: [delivery.email],
    subject: "[아세테크 파트너 풀] " + title,
    text: title + "\n" + (reply ? "회신 기한 " : "가예약 만료 ") + deadline +
      "\n처리 화면 열기\n" + link.href +
      "\n담당 관리자 계정으로 로그인하면 해당 건이 열립니다.",
    html: `<div lang="ko"><h1>${title}</h1><p>${
      reply ? "회신 기한" : "가예약 만료"
    } ${deadline}</p>
      <p><a href="${link.href}">처리 화면 열기</a></p><p>담당 관리자 계정으로 로그인하면 해당 건이 열립니다.</p></div>`,
  };
}

async function send(
  settings: Settings,
  fetcher: typeof fetch,
  delivery: Delivery,
): Promise<ProviderResult> {
  if (
    !uuidPattern.test(delivery.link) || !Number.isSafeInteger(delivery.deadline)
  ) {
    return { status: "failed", error: "invalid_delivery" };
  }
  try {
    const response = await fetcher("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + settings.apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "staffing-alert/" + delivery.link,
      },
      body: JSON.stringify(emailBody(delivery, settings.from)),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      const retryable = response.status >= 500 ||
        [408, 409, 429].includes(response.status);
      return {
        status: retryable ? "retry" : "failed",
        error: "http_" + response.status,
      };
    }
    const data = await response.json();
    if (typeof data.id !== "string" || !uuidPattern.test(data.id)) {
      return { status: "retry", error: "invalid_provider_response" };
    }
    return { status: "sent", providerId: data.id };
  } catch {
    return { status: "retry", error: "provider_unreachable" };
  }
}

export function createHandler(
  readEnv: (key: string) => string | undefined,
  fetcher: typeof fetch = fetch,
) {
  return async (request: Request) => {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    if (
      !isAuthorized(request, readEnv("PP_STAFFING_EMAIL_WORKER_TOKEN") || "")
    ) {
      return new Response(null, { status: 401 });
    }
    const settings = {
      database: readEnv("SUPABASE_URL") || "",
      serviceKey: readEnv("SUPABASE_SERVICE_ROLE_KEY") || "",
      apiKey: readEnv("RESEND_API_KEY") || "",
      from: readEnv("PP_STAFFING_EMAIL_FROM") || "",
    };
    if (Object.values(settings).some((value) => !value)) {
      return Response.json({
        error: "Email worker configuration is incomplete",
      }, { status: 503 });
    }
    const startedAt = performance.now();
    const counts = { sent: 0, retry: 0, failed: 0 };
    try {
      for (
        let index = 0;
        index < 10 && performance.now() - startedAt < 60_000;
        index++
      ) {
        const delivery = await rpc<Delivery | null>(
          settings,
          fetcher,
          "pp_staffing_email_claim",
          {},
        );
        if (!delivery) break;
        const result = await send(settings, fetcher, delivery);
        const saved = await rpc<boolean>(
          settings,
          fetcher,
          "pp_staffing_email_finish",
          {
            p_alert: delivery.id,
            p_claim: delivery.claim,
            p_result: result.status,
            p_provider_id: result.status === "sent" ? result.providerId : null,
            p_error: result.status === "sent" ? null : result.error,
          },
        );
        if (!saved) throw new Error("Delivery lease was lost");
        counts[result.status]++;
        if (result.status === "retry") break;
      }
      return Response.json(counts, {
        status: counts.retry || counts.failed ? 502 : 200,
      });
    } catch {
      // The lease can be reclaimed. Keep address, token and provider response out of logs.
      return Response.json({
        ...counts,
        error: "Unable to persist email delivery",
      }, { status: 503 });
    }
  };
}
