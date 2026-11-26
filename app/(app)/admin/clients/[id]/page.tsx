import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAccess } from "@/lib/access";
import { WaLimitForm } from "../../_components/wa-limit-form";
import { waStatusLabel } from "@/lib/wa";
import { BlockButton } from "../../_components/block-button";
import { ClientForm } from "../../_components/client-form";
import { StatusBadge } from "../../_components/status-badge";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await requireAccess({ admin: true });
  if (!UUID.test(id)) notFound();

  const { data: c, error } = await createAdminClient()
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Не удалось загрузить клиента: ${error.message}`);
  if (!c || c.role !== "client") notFound();

  const { data: wa, error: waErr } = await createAdminClient()
    .from("wa_accounts")
    .select("id, label, phone, status, daily_limit")
    .eq("owner_id", c.id)
    .order("created_at", { ascending: true });
  if (waErr) throw new Error(`Не удалось загрузить номера: ${waErr.message}`);

  return (
    <main className="mx-auto max-w-xl p-4 sm:p-8">
      <Link href="/admin" className="text-sm text-muted-foreground hover:underline">
        ← К списку клиентов
      </Link>
      <Card className="mt-4">
        <CardHeader className="flex-row items-center justify-between gap-4">
          <CardTitle className="text-xl">{c.full_name || c.email}</CardTitle>
          <StatusBadge profile={c} />
        </CardHeader>
        <CardContent className="flex flex-col gap-6">
          <ClientForm
            mode="edit"
            clientId={c.id}
            initial={{
              email: c.email,
              full_name: c.full_name ?? "",
              tariff_name: c.tariff_name,
              max_leads_month: c.max_leads_month,
              max_messages_day: c.max_messages_day,
              max_wa_accounts: c.max_wa_accounts,
              max_email_accounts: c.max_email_accounts,
              access_until: c.access_until ? c.access_until.slice(0, 10) : null,
            }}
          />
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Номера WhatsApp</h2>
            {(wa ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">Номеров нет.</p>
            ) : (
              (wa ?? []).map((w) => (
                <div key={w.id} className="rounded-lg border p-3">
                  <div className="mb-2 text-sm">
                    {w.phone ? `+${w.phone}` : "без номера"} · {waStatusLabel(w.status)}
                  </div>
                  <WaLimitForm id={w.id} label={w.label || w.phone || "номер"} limit={w.daily_limit} />
                </div>
              ))
            )}
          </section>
          {c.id !== me.id && <BlockButton clientId={c.id} blocked={c.is_blocked} />}
        </CardContent>
      </Card>
    </main>
  );
}
