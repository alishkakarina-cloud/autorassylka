import { Suspense } from "react";
import { requireAccess } from "@/lib/access";

async function AccessGate({ children }: { children: React.ReactNode }) {
  await requireAccess();
  return <>{children}</>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AccessGate>{children}</AccessGate>
    </Suspense>
  );
}
