-- Новый прогрев WhatsApp: дни 1-2 -> 20, 3-4 -> 35, дальше daily_limit (зеркалит scraper/src/send/limits.ts).
create or replace function public.account_stats(p_owner uuid)
returns table (
  kind text, account_id uuid, label text, phone text, email text,
  status text, sent_today int, limit_today int
)
language sql
stable
security definer
set search_path = public
as $$
  with t as (select (now() at time zone 'Asia/Bishkek')::date as today),
  ok as (
    select (auth.role() is distinct from 'authenticated' or p_owner = auth.uid() or public.is_admin()) as v
  ),
  wa as (
    select a.*, greatest(1, t.today - (coalesce(a.warmup_started_at, now()) at time zone 'Asia/Bishkek')::date + 1) as wday, t.today
    from public.wa_accounts a, t, ok
    where a.owner_id = p_owner and ok.v
  )
  select 'wa'::text, wa.id, wa.label, wa.phone, null::text, wa.status,
    coalesce((select sum(u.sent) from public.usage_daily u
              where u.account_kind = 'wa' and u.account_id = wa.id and u.day = wa.today), 0)::int,
    least(case when wa.wday <= 2 then 20 when wa.wday <= 4 then 35 else wa.daily_limit end,
          wa.daily_limit)::int
  from wa
  union all
  select 'email'::text, e.id, e.label, null::text, e.from_email, e.status,
    coalesce((select sum(u.sent) from public.usage_daily u
              where u.account_kind = 'email' and u.account_id = e.id and u.day = t.today), 0)::int,
    e.daily_limit::int
  from public.email_accounts e, t, ok
  where e.owner_id = p_owner and ok.v;
$$;
revoke execute on function public.account_stats(uuid) from public, anon;
grant execute on function public.account_stats(uuid) to authenticated, service_role;
