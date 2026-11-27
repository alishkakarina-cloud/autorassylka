import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { parseThreadKey } from "@/lib/inbox";
import { createServerClient } from "@/lib/supabase/server";
import { InboxView } from "./inbox-view";

type SP = Promise<{ thread?: string | string[] }>;

/**
 * Список переписок слева, переписка справа. Выбранная переписка — в адресе: /app/inbox?thread=<канал>:<адрес>.
 * На телефоне это два отдельных экрана: без ?thread — список, с ?thread — переписка с кнопкой «Назад».
 */
async function Inbox({ searchParams }: { searchParams: SP }) {
  const me = await requireAccess();
  const raw = (await searchParams).thread;
  const selected = parseThreadKey(Array.isArray(raw) ? raw[0] : raw);
  const supabase = await createServerClient();
  const { data, error } = await supabase
    .from("inbox_threads")
    .select("*")
    .eq("owner_id", me.id)
    .order("last_at", { ascending: false })
    .limit(300);
  if (error) throw new Error(`Не удалось загрузить переписки: ${error.message}`);
  const threads = (data ?? []).filter((t) => t.channel && t.counterpart);
  return <InboxView ownerId={me.id} threads={threads} selected={selected} />;
}

export default function Page({ searchParams }: { searchParams: SP }) {
  return (
    <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Загрузка…</p>}>
      <Inbox searchParams={searchParams} />
    </Suspense>
  );
}
