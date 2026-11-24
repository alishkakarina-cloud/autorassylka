import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

/** service_role обходит RLS. Только на сервере. */
export function createAdminClient() {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}
