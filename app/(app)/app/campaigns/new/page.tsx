import Link from "next/link";
import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { CampaignWizard } from "../campaign-wizard";
import { loadWizardData } from "../wizard-data";

async function Form() {
  const me = await requireAccess();
  const { searches, numbers } = await loadWizardData(me.id);
  return <CampaignWizard searches={searches} numbers={numbers} tariffCap={me.max_messages_day} />;
}

export default function Page() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <Link href="/app/campaigns" className="text-sm text-muted-foreground hover:underline">
        ← Все рассылки
      </Link>
      <h1 className="mt-2 mb-4 sm:mb-6 text-2xl font-semibold sm:text-3xl">Создать рассылку</h1>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <Form />
      </Suspense>
    </main>
  );
}
