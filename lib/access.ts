import { connection } from "next/server";
import { redirect } from "next/navigation";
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

export type GuardResult = "ok" | "/login" | "/no-access" | "/app";

export function guardDecision(profile: Profile | null, now: Date, admin: boolean): GuardResult {
  if (!profile) return "/login";
  if (accessState(profile, now) !== "ok") return "/no-access";
  if (admin && profile.role !== "admin") return "/app";
  return "ok";
}

/** Профиль текущего пользователя (серверный код). null — не вошёл или профиля нет. Ошибка БД — исключение. */
export async function getCurrentProfile(): Promise<Profile | null> {
  const { createServerClient } = await import("@/lib/supabase/server");
  const supabase = await createServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (error) throw new Error(`Не удалось загрузить профиль: ${error.message}`);
  return data;
}

/** Охранник для серверных страниц, server actions и route handlers: вызывать первым делом. */
export async function requireAccess(opts?: { admin?: boolean }): Promise<Profile> {
  await connection();
  const profile = await getCurrentProfile();
  const decision = guardDecision(profile, new Date(), opts?.admin ?? false);
  if (decision !== "ok") redirect(decision);
  return profile as Profile;
}
