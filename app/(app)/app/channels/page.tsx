import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";
import { WaConnect } from "./wa-connect";

async function WhatsAppSection() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data: rows, error } = await supabase
    .from("wa_accounts")
    .select("*")
    .eq("owner_id", me.id)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Не удалось загрузить номера: ${error.message}`);
  return <WaConnect ownerId={me.id} initialRows={rows ?? []} maxAccounts={me.max_wa_accounts} />;
}

export default function ChannelsPage() {
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <h1 className="text-2xl font-semibold">Каналы</h1>
      <h2 className="mt-6 mb-4 text-lg font-medium">WhatsApp</h2>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <WhatsAppSection />
      </Suspense>
    </main>
  );
}
