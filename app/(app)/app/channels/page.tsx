import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { createServerClient } from "@/lib/supabase/server";
import { EMAIL_ACCOUNT_COLUMNS, type EmailAccount } from "@/lib/email-accounts";
import { EMAIL_ENABLED } from "@/lib/channels";
import { EmailAccounts } from "./email-accounts";
import { WaConnect } from "./wa-connect";

async function WhatsAppSection({ autoStart }: { autoStart: boolean }) {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data: rows, error } = await supabase
    .from("wa_accounts")
    .select("*")
    .eq("owner_id", me.id)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Не удалось загрузить номера: ${error.message}`);
  return <WaConnect ownerId={me.id} initialRows={rows ?? []} maxAccounts={me.max_wa_accounts} autoStart={autoStart} />;
}

async function EmailSection() {
  const me = await requireAccess();
  const supabase = await createServerClient();
  const { data: rows, error } = await supabase
    .from("email_accounts")
    .select(EMAIL_ACCOUNT_COLUMNS)
    .eq("owner_id", me.id)
    .order("created_at", { ascending: true });
  if (error) throw new Error(`Не удалось загрузить ящики: ${error.message}`);
  return (
    <EmailAccounts
      ownerId={me.id}
      initialRows={(rows ?? []) as unknown as EmailAccount[]}
      maxAccounts={me.max_email_accounts}
    />
  );
}

export default async function ChannelsPage({ searchParams }: { searchParams: Promise<{ connect?: string }> }) {
  const { connect } = await searchParams;
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <h1 className="text-2xl font-semibold sm:text-3xl">WhatsApp</h1>
      <p className="mt-1 mb-4 sm:mb-6 text-sm text-muted-foreground">
        Рассылка уходит с вашего номера WhatsApp.
      </p>
      <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
        <WhatsAppSection autoStart={connect === "1"} />
      </Suspense>
      {EMAIL_ENABLED && (
        <>
          <h2 className="mt-10 mb-4 text-lg font-medium">Почта</h2>
          <Suspense fallback={<p className="text-sm text-muted-foreground">Загрузка…</p>}>
            <EmailSection />
          </Suspense>
        </>
      )}
    </main>
  );
}
