import { Badge } from "@/components/ui/badge";
import { accessState, type Profile } from "@/lib/access";

export function StatusBadge({
  profile,
}: {
  profile: Pick<Profile, "role" | "is_blocked" | "access_until">;
}) {
  const state = accessState(profile, new Date());
  if (state === "blocked") return <Badge variant="destructive">Заблокирован</Badge>;
  if (state === "expired") return <Badge variant="secondary">Истёк</Badge>;
  return <Badge>Активен</Badge>;
}
