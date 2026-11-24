import { Suspense } from "react";
import { redirect } from "next/navigation";
import { accessState, getCurrentProfile } from "@/lib/access";

async function AccessGate({ children }: { children: React.ReactNode }) {
  const profile = await getCurrentProfile();
  if (!profile) redirect("/login");
  if (accessState(profile, new Date()) !== "ok") redirect("/no-access");
  return <>{children}</>;
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AccessGate>{children}</AccessGate>
    </Suspense>
  );
}
