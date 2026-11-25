// Удаляет тестовых пользователей (@example.com) из боевой базы. Печатает только числа.
import { config } from "dotenv";
import { createClient } from "@supabase/supabase-js";

config({ path: ".env.local" });
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

let found = 0;
let deleted = 0;
let failed = 0;
for (let page = 1; ; page++) {
  const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
  if (error) {
    console.error("Не удалось получить список пользователей");
    process.exit(1);
  }
  for (const u of data.users) {
    if (!u.email?.toLowerCase().endsWith("@example.com")) continue;
    found++;
    const { error: e } = await admin.auth.admin.deleteUser(u.id);
    if (e) failed++;
    else deleted++;
  }
  if (data.users.length < 200) break;
}
console.log(`Найдено: ${found}, удалено: ${deleted}, ошибок: ${failed}`);
process.exit(failed ? 1 : 0);
