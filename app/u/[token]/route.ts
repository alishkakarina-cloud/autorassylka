import { findByToken, unsubscribeByToken } from "@/lib/stoplist";
import { createAdminClient } from "@/lib/supabase/admin";

// Публичный адрес без входа. В Next.js page.tsx и route.ts на одном адресе не уживаются,
// поэтому и страница (GET), и one-click из почтовых клиентов (POST) живут здесь.
// Ничего не раскрывает: ни клиента, ни адрес.
type Ctx = { params: Promise<{ token: string }> };

const ASK = "Отписаться от рассылки?";
const DONE = "Вы отписались от рассылки. Больше писем не будет.";
const INVALID = "Ссылка недействительна";
const FAILED = "Не удалось выполнить отписку. Попробуйте ещё раз позже.";

const STYLE =
  "body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}p{font-size:1.125rem;max-width:28rem}button{font:inherit;padding:12px 24px;border-radius:8px;border:0;background:#111;color:#fff;cursor:pointer;min-height:44px}";

const page = (inner: string, status: number) =>
  new Response(
    `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Отписка</title><style>${STYLE}</style></head><body><main>${inner}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
const msg = (text: string, status: number) => page(`<p>${text}</p>`, status);

// GET ничего не меняет: почтовые сканеры открывают ссылки сами. Отписка — только POST (кнопка или RFC 8058 one-click).
export async function GET(_req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  try {
    const row = await findByToken(createAdminClient(), token);
    if (!row) return msg(INVALID, 404);
    return page(`<p>${ASK}</p><form method="post" action=""><button type="submit">Подтвердить отписку</button></form>`, 200);
  } catch (e) {
    console.error("unsubscribe lookup failed", e instanceof Error ? e.message : e);
    return msg(FAILED, 500);
  }
}

export async function POST(_req: Request, ctx: Ctx) {
  const { token } = await ctx.params;
  try {
    const ok = await unsubscribeByToken(createAdminClient(), token);
    return ok ? msg(DONE, 200) : msg(INVALID, 404);
  } catch (e) {
    console.error("unsubscribe failed", e instanceof Error ? e.message : e);
    return msg(FAILED, 500);
  }
}
