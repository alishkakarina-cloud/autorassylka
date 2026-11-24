import { Suspense } from "react";
import { requireAccess } from "@/lib/access";
import { CabinetNav } from "./_components/cabinet-nav";

async function Shell({ children }: { children: React.ReactNode }) {
  const profile = await requireAccess();
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <CabinetNav name={profile.full_name || profile.email} tariff={profile.tariff_name} />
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
