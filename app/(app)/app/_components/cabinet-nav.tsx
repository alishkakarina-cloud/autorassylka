"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  Home,
  Search,
  Users,
  MessageCircle,
  Send,
  Inbox,
  BarChart3,
  Menu,
  X,
  LogOut,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { logout } from "@/app/login/actions";

const ITEMS = [
  { href: "/app", label: "Главная", icon: Home, exact: true },
  { href: "/app/searches", label: "Найти клиентов", icon: Search },
  { href: "/app/leads", label: "Мои клиенты", icon: Users },
  { href: "/app/campaigns", label: "Рассылки", icon: Send },
  { href: "/app/inbox", label: "Ответы", icon: Inbox },
  { href: "/app/stats", label: "Статистика", icon: BarChart3 },
  { href: "/app/channels", label: "WhatsApp", icon: MessageCircle },
];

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
              "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors",
              active
                ? "bg-primary text-primary-foreground"
                : "text-foreground hover:bg-muted",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            {label}
            {href === "/app/inbox" && unread > 0 && (
              <span
                className={cn(
                  "ml-auto min-w-5 rounded-full px-1.5 py-0.5 text-center text-xs font-semibold leading-none",
                  active ? "bg-primary-foreground text-primary" : "bg-primary text-primary-foreground",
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
    <div className="border-t pt-4">
      <p className="truncate text-sm font-medium">{name}</p>
      <p className="mb-3 truncate text-xs text-muted-foreground">Тариф: {tariff}</p>
      <form action={logout}>
        <button
          type="submit"
          className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-sm font-medium text-foreground hover:bg-muted"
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
      <aside className="hidden w-60 shrink-0 flex-col justify-between border-r bg-card p-4 md:flex md:sticky md:top-0 md:h-screen">
        <div>
          <p className="mb-4 px-3 text-lg font-semibold">Авторассылка</p>
          {nav}
        </div>
        {account}
      </aside>

      {/* Мобильный */}
      <header className="sticky top-0 z-40 border-b bg-card md:hidden">
        <div className="flex items-center justify-between px-4 py-2">
          <p className="text-base font-semibold">Авторассылка</p>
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
          <div id="mobile-menu" className="flex flex-col gap-4 border-t px-4 py-4">
            {nav}
            {account}
          </div>
        )}
      </header>
    </>
  );
}
