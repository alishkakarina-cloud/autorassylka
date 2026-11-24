import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAccess } from "@/lib/access";
import { StatusBadge } from "./_components/status-badge";

export default async function AdminHome() {
  await requireAccess({ admin: true });
  const { data: clients, error } = await createAdminClient()
    .from("profiles")
    .select("*")
    .eq("role", "client")
    .order("created_at", { ascending: false });
  if (error) throw new Error(`Не удалось загрузить клиентов: ${error.message}`);

  return (
    <main className="mx-auto max-w-5xl p-4 sm:p-8">
      <div className="mb-6 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Клиенты</h1>
        <Button asChild>
          <Link href="/admin/clients/new">Новый клиент</Link>
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Имя</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Тариф</TableHead>
            <TableHead>Доступ до</TableHead>
            <TableHead>Статус</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {clients.length === 0 && (
            <TableRow>
              <TableCell colSpan={5} className="text-center text-muted-foreground">
                Клиентов пока нет
              </TableCell>
            </TableRow>
          )}
          {clients.map((c) => (
            <TableRow key={c.id}>
              <TableCell>
                <Link
                  href={`/admin/clients/${c.id}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {c.full_name || "Без имени"}
                </Link>
              </TableCell>
              <TableCell>{c.email}</TableCell>
              <TableCell>{c.tariff_name}</TableCell>
              <TableCell>
                {c.access_until
                  ? new Date(c.access_until).toLocaleDateString("ru-RU", { timeZone: "UTC" })
                  : "Без ограничения"}
              </TableCell>
              <TableCell>
                <StatusBadge profile={c} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </main>
  );
}
