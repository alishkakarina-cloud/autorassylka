import { Suspense } from "react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";

async function Summary() {
  await requireAccess({ admin: true });
  const supabase = await createServerClient();
  const { data, error } = await supabase.rpc("admin_summary");
  if (error) throw new Error(`Не удалось загрузить сводку: ${error.message}`);
  const rows = data ?? [];
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Клиент</TableHead>
          <TableHead className="text-right">Номера WA</TableHead>
          <TableHead className="text-right">Ящики</TableHead>
          <TableHead className="text-right">Активные кампании</TableHead>
          <TableHead className="text-right">Сегодня</TableHead>
          <TableHead className="text-right">Отправлено за 30 дн.</TableHead>
          <TableHead className="text-right">Ответов за 30 дн.</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 && (
          <TableRow>
            <TableCell colSpan={7} className="text-center text-muted-foreground">
              Клиентов пока нет
            </TableCell>
          </TableRow>
        )}
        {rows.map((r) => (
          <TableRow key={r.owner_id}>
            <TableCell>
              <div className="font-medium">{r.full_name || "Без имени"}</div>
              <div className="text-xs text-muted-foreground">{r.email}</div>
            </TableCell>
            <TableCell className="text-right">{r.wa_numbers}</TableCell>
            <TableCell className="text-right">{r.email_accounts}</TableCell>
            <TableCell className="text-right">{r.active_campaigns}</TableCell>
            <TableCell className="text-right">{r.sent_today}</TableCell>
            <TableCell className="text-right">{r.sent_30d}</TableCell>
            <TableCell className="text-right">{r.replies_30d}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default function Page() {
  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <h1 className="mb-6 text-2xl font-semibold">Сводка</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Summary />
      </Suspense>
    </main>
  );
}
