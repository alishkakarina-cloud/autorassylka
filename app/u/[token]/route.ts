import { unsubscribeByToken } from "@/lib/stoplist";
import { createAdminClient } from "@/lib/supabase/admin";

// Публичный адрес без входа. В Next.js page.tsx и route.ts на одном адресе не уживаются,
// поэтому и страница (GET), и one-click из почтовых клиентов (POST) живут здесь.
// Ничего не раскрывает: ни клиента, ни адрес.
type Ctx = { params: Promise<{ token: string }> };

const DONE = "Вы отписались от рассылки. Больше писем не будет.";
const INVALID = "Ссылка недействительна";
const FAILED = "Не удалось выполнить отписку. Попробуйте ещё раз позже.";

async function run(ctx: Ctx): Promise<"ok" | "invalid" | "error"> {
  const { token } = await ctx.params;
  try {
    return (await unsubscribeByToken(createAdminClient(), token)) ? "ok" : "invalid";
  } catch (e) {
    console.error("unsubscribe failed", e instanceof Error ? e.message : e);
    return "error";
  }
}

const page = (text: string, status: number) =>
  new Response(
    `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Отписка</title><style>body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center}p{font-size:1.125rem;max-width:28rem}</style></head><body><main><p>${text}</p></main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );

export async function GET(_req: Request, ctx: Ctx) {
  const r = await run(ctx);
  return r === "ok" ? page(DONE, 200) : r === "invalid" ? page(INVALID, 404) : page(FAILED, 500);
}

export async function POST(_req: Request, ctx: Ctx) {
  const r = await run(ctx);
  return new Response(r, { status: r === "ok" ? 200 : r === "invalid" ? 404 : 500 });
}
