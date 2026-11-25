import { config } from "dotenv";
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

config({ path: ".env.local" });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export function adminClient(): SupabaseClient {
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let last: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await Promise.race([
        fn(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${label} timeout`)), 8000)),
      ]);
    } catch (e) {
      last = e;
      console.warn(`[retry] ${label} attempt ${attempt} failed`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  throw last;
}

export async function createTestUser(
  role: "admin" | "client",
): Promise<{ id: string; client: SupabaseClient }> {
  const admin = adminClient();
  const email = `test-${randomUUID()}@example.com`;
  const password = `Pw-${randomUUID()}`;
  const id = await withRetry("createUser", async () => {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw error ?? new Error("createUser failed");
    return data.user.id;
  });

  // новые профили создаются закрытыми (is_blocked = true) — открываем тестового пользователя
  const { error: e } = await admin
    .from("profiles")
    .update(role === "admin" ? { role: "admin", is_blocked: false } : { is_blocked: false })
    .eq("id", id);
  if (e) throw e;

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  await withRetry("signIn", async () => {
    const { error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
  });
  return { id, client };
}

export async function deleteTestUser(id: string): Promise<void> {
  await adminClient().auth.admin.deleteUser(id);
}
