import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

async function TariffCard() {
  const p = await requireAccess();
  const until = p.access_until
    ? new Date(p.access_until).toLocaleDateString("ru-RU", { timeZone: "UTC" })
    : "без ограничения";
  const rows: [string, string | number][] = [
    ["Тариф", p.tariff_name],
    ["Лидов в месяц", p.max_leads_month],
    ["Сообщений в день", p.max_messages_day],
    ["Номеров WhatsApp", p.max_wa_accounts],
    ["Почтовых ящиков", p.max_email_accounts],
    ["Доступ до", until],
  ];
  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>Ваш тариф</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="divide-y text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export default function ClientHome() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <h1 className="mb-6 text-2xl font-semibold">Главная</h1>
      <Suspense fallback={null}>
        <TariffCard />
      </Suspense>
    </main>
  );
}
