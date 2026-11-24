import type { Database } from "@/lib/supabase/types";

export type Profile = Database["public"]["Tables"]["profiles"]["Row"];
export type AccessState = "ok" | "blocked" | "expired";

export function accessState(
  p: Pick<Profile, "role" | "is_blocked" | "access_until">,
  now: Date,
): AccessState {
  if (p.is_blocked) return "blocked";
  if (p.role === "admin") return "ok";
  if (p.access_until && new Date(p.access_until).getTime() < now.getTime()) return "expired";
  return "ok";
}

/** Профиль текущего пользователя (серверный код). null — не вошёл. */
export async function getCurrentProfile(): Promise<Profile | null> {
  const { createServerClient } = await import("@/lib/supabase/server");
  const supabase = await createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  return data ?? null;
}
