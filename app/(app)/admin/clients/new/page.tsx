import Link from "next/link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ClientForm } from "../../_components/client-form";

export default function NewClientPage() {
  return (
    <main className="mx-auto max-w-xl p-4 sm:p-8">
      <Link href="/admin" className="text-sm text-muted-foreground hover:underline">
        ← К списку клиентов
      </Link>
      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-xl">Новый клиент</CardTitle>
        </CardHeader>
        <CardContent>
          <ClientForm
            mode="create"
            initial={{
              email: "",
              full_name: "",
              tariff_name: "Старт",
              max_leads_month: 1000,
              max_messages_day: 100,
              max_wa_accounts: 1,
              max_email_accounts: 1,
              access_until: null,
            }}
          />
        </CardContent>
      </Card>
    </main>
  );
}
