// Ruling I: живые тесты берут ключи из ../.env.local (NEXT_PUBLIC_SUPABASE_URL → SUPABASE_URL). Значения не печатаются.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

export function loadLiveEnv(): boolean {
  const file = fileURLToPath(new URL('../../.env.local', import.meta.url));
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (!m) continue;
      const v = m[2].trim().replace(/^["']|["']$/g, '');
      if (m[1] === 'NEXT_PUBLIC_SUPABASE_URL' && !process.env.SUPABASE_URL) process.env.SUPABASE_URL = v;
      if (m[1] === 'SUPABASE_SERVICE_ROLE_KEY' && !process.env.SUPABASE_SERVICE_ROLE_KEY) process.env.SUPABASE_SERVICE_ROLE_KEY = v;
    }
  }
  return !!process.env.SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
}

export function adminClient() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
