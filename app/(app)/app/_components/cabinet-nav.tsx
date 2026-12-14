"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Home,
  Search,
  MessageCircle,
  Send,
  Inbox,
  BarChart3,
  Menu,
  X,
  LogOut,
  Sparkles,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { logout } from "@/app/login/actions";

const ITEMS = [
  { href: "/app", label: "Главная", icon: Home, exact: true },
  { href: "/app/searches", label: "Найти клиентов", icon: Search },
  { href: "/app/leads", label: "Разбор компаний", icon: Sparkles },
  { href: "/app/campaigns", label: "Рассылки", icon: Send },
  { href: "/app/inbox", label: "Ответы", icon: Inbox },
  { href: "/app/stats", label: "Статистика", icon: BarChart3 },
  { href: "/app/channels", label: "WhatsApp", icon: MessageCircle },
];

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cn("flex items-center gap-2.5", compact ? "" : "mb-6 px-2 pt-1")}>
      <span className="flex size-8 items-center justify-center rounded-[10px] bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-sm">
        <Send className="size-4" aria-hidden="true" />
      </span>
      <span className="text-[17px] font-semibold tracking-tight">Авторассылка</span>
    </div>
  );
}

export function CabinetNav({ name, tariff, unread = 0 }: { name: string; tariff: string; unread?: number }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        menuBtn.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  const nav = (
    <nav aria-label="Разделы кабинета" className="flex flex-col gap-1">
      {ITEMS.map(({ href, label, icon: Icon, exact }) => {
        const active = exact ? pathname === href : pathname === href || pathname.startsWith(href + "/");
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors",
              active
                ? "bg-accent text-accent-foreground shadow-[inset_0_0_0_1px_oklch(0.9_0.05_275)]"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {label}
            {href === "/app/inbox" && unread > 0 && (
              <span
                className={cn(
                  "ml-auto min-w-5 rounded-full px-1.5 py-0.5 text-center text-xs font-semibold leading-none",
                  "bg-primary text-primary-foreground",
                )}
              >
                <span aria-hidden="true">{unread > 99 ? "99+" : unread}</span>
                <span className="sr-only">, непрочитанных переписок: {unread}</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  const account = (
    <div className="border-t pt-3">
      <p className="truncate px-3 text-sm font-medium">{name}</p>
      <p className="mb-2 truncate px-3 text-xs text-muted-foreground">Тариф: {tariff}</p>
      <form action={logout}>
        <button
          type="submit"
          className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <LogOut className="size-4 shrink-0" aria-hidden="true" />
          Выйти
        </button>
      </form>
    </div>
  );

  return (
    <>
      {/* Десктоп */}
      <aside className="hidden w-64 shrink-0 flex-col justify-between border-r bg-card/80 p-4 backdrop-blur md:flex md:sticky md:top-0 md:h-screen">
        <div>
          <Brand />
          {nav}
        </div>
        {account}
      </aside>

      {/* Мобильный */}
      <header className="sticky top-0 z-40 border-b bg-card md:hidden">
        <div className="flex h-12 items-center justify-between px-4">
          <Brand compact />
          <button
            ref={menuBtn}
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls="mobile-menu"
            aria-label={open ? "Закрыть меню" : "Открыть меню"}
            className="flex size-11 items-center justify-center rounded-md hover:bg-muted"
          >
            {open ? <X className="size-5" aria-hidden="true" /> : <Menu className="size-5" aria-hidden="true" />}
          </button>
        </div>
        {open && (
          <div id="mobile-menu" className="flex flex-col gap-3 border-t px-4 py-3">
            {nav}
            {account}
          </div>
        )}
      </header>
    </>
  );
}
