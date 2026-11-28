"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { ArrowLeft, Paperclip } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createBrowserClient } from "@/lib/supabase/browser";
import { channelLabel, formatTime, threadTitle } from "@/lib/inbox";
import { cn } from "@/lib/utils";
import { markThreadRead, sendReply } from "./actions";
import type { ThreadRow } from "./inbox-view";

const POLL_MS = 10000;

type Bubble = {
  id: string;
  out: boolean;
  at: string;
  body: string;
  subject: string | null;
  attachments: string[];
  kind: string;
  /** статус нашего ответа: queued/sending/sent/failed */
  status: string | null;
  /** отметки нашего WhatsApp-сообщения кампании */
  delivered: boolean;
  read: boolean;
  campaign: boolean;
};

const STATUS_LABELS: Record<string, string> = {
  queued: "В очереди",
  sending: "Отправляется",
  sent: "Отправлено",
  failed: "Ошибка отправки",
};

const values = (c: string) => [...new Set([c, c.toLowerCase()])];

export function ThreadView({
  ownerId,
  selected: selectedProp,
  thread,
}: {
  ownerId: string;
  selected: { channel: "whatsapp" | "email"; counterpart: string };
  thread: ThreadRow | null;
}) {
  const router = useRouter();
  const { channel, counterpart } = selectedProp;
  const selected = useMemo(() => ({ channel, counterpart }), [channel, counterpart]);
  const supabase = useMemo(() => createBrowserClient(), []);
  const [bubbles, setBubbles] = useState<Bubble[] | null>(null);
  const [fromAddress, setFromAddress] = useState<string | null>(null);
  const [now, setNow] = useState<Date | null>(null);
  const [text, setText] = useState("");
  const [pending, startTransition] = useTransition();
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    const { data: msgs, error } = await supabase
      .from("inbox_messages")
      .select(
        "id, direction, status, kind, subject, body, attachment_names, has_attachments, created_at, sent_at, read_at, campaign_message_id, email_account_id",
      )
      .eq("owner_id", ownerId)
      .eq("channel", selected.channel)
      .in("counterpart", values(selected.counterpart))
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .limit(300);
    if (error || !msgs) return;
    const cmIds = [...new Set(msgs.map((m) => m.campaign_message_id).filter((v): v is string => !!v))];
    const cms =
      cmIds.length > 0
        ? ((
            await supabase
              .from("campaign_messages")
              .select("id, body, subject, channel, created_at, sent_at, delivered_at, read_at")
              .eq("owner_id", ownerId)
              .in("id", cmIds)
          ).data ?? [])
        : [];
    const out: Bubble[] = [];
    for (const c of cms) {
      out.push({
        id: `cm-${c.id}`,
        out: true,
        at: c.sent_at ?? c.created_at,
        body: c.body,
        subject: c.subject,
        attachments: [],
        kind: "message",
        status: null,
        delivered: !!c.delivered_at || !!c.read_at,
        read: !!c.read_at,
        campaign: true,
      });
    }
    for (const m of msgs) {
      out.push({
        id: m.id,
        out: m.direction === "out",
        at: m.direction === "out" ? (m.sent_at ?? m.created_at) : m.created_at,
        body: m.body,
        subject: m.subject,
        attachments: m.attachment_names?.length ? m.attachment_names : m.has_attachments ? ["вложение"] : [],
        kind: m.kind,
        status: m.direction === "out" ? m.status : null,
        delivered: false,
        read: false,
        campaign: false,
      });
    }
    out.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
    setBubbles(out);
    if (selected.channel === "email") {
      const accId = [...msgs].reverse().find((m) => m.email_account_id)?.email_account_id;
      if (accId) {
        const { data } = await supabase.from("email_accounts").select("from_email").eq("id", accId).maybeSingle();
        setFromAddress(data?.from_email ?? null);
      }
    }
    if (msgs.some((m) => m.direction === "in" && !m.read_at)) {
      const res = await markThreadRead(selected);
      if (res.ok) router.refresh();
    }
  }, [supabase, ownerId, selected, router]);

  useEffect(() => {
    const first = setTimeout(() => {
      setNow(new Date());
      void load();
    }, 0);
    const t = setInterval(() => {
      setNow(new Date());
      void load();
    }, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [load]);

  useEffect(() => {
    const el = scroller.current;
    if (!el || !bubbles) return;
    if (stick.current || bubbles.length !== lastCount.current) {
      el.scrollTop = el.scrollHeight;
      lastCount.current = bubbles.length;
    }
  }, [bubbles]);

  const submit = () => {
    if (pending || !text.trim()) return;
    startTransition(async () => {
      const res = await sendReply(selected, text);
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      setText("");
      stick.current = true;
      await load();
      router.refresh();
    });
  };

  const title = thread ? threadTitle(thread) : selected.counterpart;

  return (
    <>
      <header className="flex items-start gap-2 border-b px-4 py-3">
        <Link
          href="/app/inbox"
          aria-label="Назад к списку переписок"
          className="-ml-2 flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-muted md:hidden"
        >
          <ArrowLeft className="size-5" aria-hidden="true" />
        </Link>
        <div className="min-w-0">
          <h2 className="truncate text-base font-semibold">{title}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {channelLabel(selected.channel)} · {selected.counterpart}
          </p>
          <p className="mt-1 flex flex-wrap gap-x-3 text-xs">
            {thread?.lead_id && (
              <Link href="/app/leads" className="underline underline-offset-2">
                Клиент{thread.lead_name ? `: ${thread.lead_name}` : ""}
              </Link>
            )}
            {thread?.campaign_id && (
              <Link href={`/app/campaigns/${thread.campaign_id}`} className="underline underline-offset-2">
                Рассылка
              </Link>
            )}
          </p>
        </div>
      </header>

      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-muted/30 p-4"
      >
        {bubbles === null && <p className="text-sm text-muted-foreground">Загрузка…</p>}
        {bubbles?.length === 0 && <p className="text-sm text-muted-foreground">Сообщений пока нет.</p>}
        {bubbles?.map((b) => (
          <div key={b.id} className={cn("flex", b.out ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[85%] rounded-2xl px-3 py-2 text-sm",
                b.out ? "bg-primary text-primary-foreground" : "border bg-card",
                b.status === "failed" && "ring-2 ring-destructive",
              )}
            >
              {(b.kind === "auto_reply" || b.kind === "bounce") && (
                <p className="mb-1 text-xs font-semibold opacity-80">{b.kind === "bounce" ? "Недоставка" : "Автоответ"}</p>
              )}
              {b.subject && <p className="mb-1 break-words text-xs font-semibold opacity-90">Тема: {b.subject}</p>}
              <div className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words">{b.body}</div>
              {b.attachments.length > 0 && (
                <p className="mt-1 flex items-start gap-1 break-all text-xs opacity-80">
                  <Paperclip className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                  <span>Вложение: {b.attachments.join(", ")}</span>
                </p>
              )}
              <p className="mt-1 text-right text-xs opacity-75">
                {now ? formatTime(b.at, now) : ""}
                {b.campaign && b.read && " · ✓✓ прочитано"}
                {b.campaign && !b.read && b.delivered && " · ✓ доставлено"}
                {b.status && b.status !== "sent" && ` · ${STATUS_LABELS[b.status] ?? b.status}`}
                {b.status === "sent" && ` · ${STATUS_LABELS.sent}`}
              </p>
            </div>
          </div>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="space-y-2 border-t p-3"
      >
        {selected.channel === "email" && fromAddress && (
          <p className="break-all text-xs text-muted-foreground">Уйдёт с ящика {fromAddress}</p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            rows={2}
            maxLength={4000}
            placeholder="Ответ… (Enter — отправить, Shift+Enter — новая строка)"
            aria-label="Текст ответа"
            className="min-h-11 flex-1 resize-none rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-offset-2"
          />
          <Button type="submit" disabled={pending || !text.trim()} className="min-h-11">
            Отправить
          </Button>
        </div>
      </form>
    </>
  );
}
