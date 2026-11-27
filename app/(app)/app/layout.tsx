import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { unreadThreadsCount } from "@/lib/inbox";
import { createServerClient } from "@/lib/supabase/server";
import { CabinetNav } from "./_components/cabinet-nav";

async function Shell({ children }: { children: React.ReactNode }) {
  const profile = await requireAccess();
  const supabase = await createServerClient();
  const { data: threads } = await supabase
    .from("inbox_threads")
    .select("unread_count")
    .eq("owner_id", profile.id)
    .gt("unread_count", 0)
    .limit(1000);
  const unread = unreadThreadsCount(threads ?? []);
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <CabinetNav name={profile.full_name || profile.email} tariff={profile.tariff_name} unread={unread} />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export default function CabinetLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}
