import Link from "next/link";
import { Button } from "@/components/ui/button";
import { logout } from "@/app/login/actions";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-4">
            <span className="font-semibold">Авторассылка · Админка</span>
            <Link href="/admin" className="text-sm text-muted-foreground hover:text-foreground hover:underline">
              Клиенты
            </Link>
            <Link href="/admin/summary" className="text-sm text-muted-foreground hover:text-foreground hover:underline">
              Сводка
            </Link>
            <Link href="/app" className="text-sm text-muted-foreground hover:text-foreground hover:underline">
              ← В кабинет
            </Link>
          </div>
          <form action={logout}>
            <Button type="submit" variant="outline" size="sm">
              Выйти
            </Button>
          </form>
        </div>
      </header>
      {children}
    </>
  );
}
