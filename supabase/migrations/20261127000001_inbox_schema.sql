-- Часть 4: входящие (IMAP/WhatsApp), ответы клиента, статистика

-- ===== email_accounts: настройки IMAP (логин и пароль те же, что у SMTP) =====
alter table public.email_accounts
  add column imap_host text,
  add column imap_port int default 993,
  add column imap_secure boolean default true,
  add column imap_enabled boolean not null default true,
  add column imap_uidvalidity bigint,
  add column imap_last_uid bigint,
  add column imap_status text check (imap_status in ('ok','error')),
  add column imap_error text,
  add column imap_checked_at timestamptz;

grant select (imap_host, imap_port, imap_secure, imap_enabled, imap_status, imap_error, imap_checked_at)
  on public.email_accounts to authenticated;
grant insert (imap_host, imap_port, imap_secure, imap_enabled)
  on public.email_accounts to authenticated;

-- ===== campaign_messages: id в канале, доставка, прочтение =====
alter table public.campaign_messages
  add column provider_id text,
  add column delivered_at timestamptz,
  add column read_at timestamptz;
create index campaign_messages_provider_idx on public.campaign_messages (provider_id) where provider_id is not null;

-- ===== inbox_messages =====
create table public.inbox_messages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  channel text not null check (channel in ('whatsapp','email')),
  wa_account_id uuid references public.wa_accounts on delete set null,
  email_account_id uuid references public.email_accounts on delete set null,
  direction text not null check (direction in ('in','out')),
  counterpart text not null,
  lead_id uuid references public.leads on delete set null,
  campaign_id uuid references public.campaigns on delete set null,
  campaign_message_id uuid references public.campaign_messages on delete set null,
  subject text,
  body text not null check (char_length(body) <= 20000),
  has_attachments boolean not null default false,
  attachment_names text[],
  kind text not null default 'message' check (kind in ('message','auto_reply','bounce')),
  status text not null default 'received' check (status in ('received','queued','sending','sent','failed')),
  error text,
  provider_id text,
  in_reply_to text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create unique index inbox_messages_provider_uidx
  on public.inbox_messages (owner_id, channel, provider_id) where provider_id is not null;
create index inbox_messages_thread_idx on public.inbox_messages (owner_id, counterpart, created_at desc);
create index inbox_messages_unread_idx on public.inbox_messages (owner_id, read_at)
  where direction = 'in' and read_at is null;
alter table public.inbox_messages enable row level security;

create policy "inbox_select_own_or_admin" on public.inbox_messages
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

create policy "inbox_insert_own_out" on public.inbox_messages
  for insert to authenticated
  with check (owner_id = auth.uid() and public.has_access() and direction = 'out');

create policy "inbox_update_own_in" on public.inbox_messages
  for update to authenticated
  using (owner_id = auth.uid() and direction = 'in')
  with check (owner_id = auth.uid() and direction = 'in');

revoke all on public.inbox_messages from anon, authenticated;
grant select on public.inbox_messages to authenticated;
grant insert (owner_id, channel, wa_account_id, email_account_id, direction, counterpart, lead_id, subject, body)
  on public.inbox_messages to authenticated;
grant update (read_at) on public.inbox_messages to authenticated;
grant all on public.inbox_messages to service_role;

-- Исходящий ответ от клиента: статус всегда queued, провайдерские поля сбрасываются,
-- аккаунт и лид должны принадлежать владельцу, канал совпадает с аккаунтом.
create or replace function public.inbox_messages_before_insert()
returns trigger
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'authenticated' then
    return new;
  end if;
  if new.direction <> 'out' then
    raise exception 'inbox_messages: only outgoing' using errcode = '42501';
  end if;
  if new.channel = 'whatsapp' then
    if new.wa_account_id is null or new.email_account_id is not null
       or not exists (select 1 from public.wa_accounts where id = new.wa_account_id and owner_id = new.owner_id) then
      raise exception 'inbox_messages: bad whatsapp account' using errcode = '42501';
    end if;
  else
    if new.email_account_id is null or new.wa_account_id is not null
       or not exists (select 1 from public.email_accounts where id = new.email_account_id and owner_id = new.owner_id) then
      raise exception 'inbox_messages: bad email account' using errcode = '42501';
    end if;
  end if;
  if new.lead_id is not null
     and not exists (select 1 from public.leads where id = new.lead_id and owner_id = new.owner_id) then
    raise exception 'inbox_messages: bad lead' using errcode = '42501';
  end if;
  new.status := 'queued';
  new.kind := 'message';
  new.provider_id := null;
  new.sent_at := null;
  new.read_at := null;
  new.error := null;
  return new;
end;
$$;
revoke execute on function public.inbox_messages_before_insert() from public, anon, authenticated;

create trigger inbox_messages_before_insert
  before insert on public.inbox_messages
  for each row execute function public.inbox_messages_before_insert();

-- ===== Переписки =====
create or replace view public.inbox_threads with (security_invoker = true) as
with w as (
  select m.*,
    row_number() over (partition by m.owner_id, m.channel, m.counterpart order by m.created_at desc, m.id desc) as rn,
    count(*) filter (where m.direction = 'in' and m.read_at is null)
      over (partition by m.owner_id, m.channel, m.counterpart) as unread,
    (array_agg(m.lead_id) filter (where m.lead_id is not null)
      over (partition by m.owner_id, m.channel, m.counterpart order by m.created_at desc, m.id desc
            rows between unbounded preceding and unbounded following))[1] as t_lead_id,
    (array_agg(m.campaign_id) filter (where m.campaign_id is not null)
      over (partition by m.owner_id, m.channel, m.counterpart order by m.created_at desc, m.id desc
            rows between unbounded preceding and unbounded following))[1] as t_campaign_id
  from public.inbox_messages m
)
select
  w.owner_id, w.channel, w.counterpart,
  w.created_at as last_at,
  left(w.body, 200) as last_body,
  w.direction as last_direction,
  w.unread as unread_count,
  w.t_lead_id as lead_id,
  l.name as lead_name,
  w.t_campaign_id as campaign_id,
  coalesce(w.wa_account_id, w.email_account_id) as account_id
from w
left join public.my_leads l on l.lead_id = w.t_lead_id
where w.rn = 1;

revoke all on public.inbox_threads from anon, authenticated;
grant select on public.inbox_threads to authenticated;
grant all on public.inbox_threads to service_role;

-- ===== Статистика кампаний =====
create or replace function public.campaign_stats(p_owner uuid)
returns table (
  campaign_id uuid, name text, status text,
  total int, pending int, sent int, failed int, skipped int,
  delivered int, "read" int, replied int, unsubscribed int, reply_rate numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select cp.id, cp.name, cp.status, cp.owner_id, cp.created_at
    from public.campaigns cp
    where cp.owner_id = p_owner
      and (auth.role() is distinct from 'authenticated' or p_owner = auth.uid() or public.is_admin())
  ),
  m as (
    select cm.campaign_id,
      count(*)::int as total,
      (count(*) filter (where cm.status in ('pending','sending')))::int as pending,
      (count(*) filter (where cm.status = 'sent'))::int as sent,
      (count(*) filter (where cm.status = 'failed'))::int as failed,
      (count(*) filter (where cm.status = 'skipped'))::int as skipped,
      (count(*) filter (where cm.delivered_at is not null))::int as delivered,
      (count(*) filter (where cm.read_at is not null))::int as "read"
    from public.campaign_messages cm
    where cm.campaign_id in (select id from c)
    group by cm.campaign_id
  ),
  f as (
    select cm.campaign_id, cm.channel, cm.to_address, min(cm.sent_at) as first_sent
    from public.campaign_messages cm
    where cm.campaign_id in (select id from c) and cm.status = 'sent' and cm.sent_at is not null
    group by cm.campaign_id, cm.channel, cm.to_address
  ),
  r as (
    select f.campaign_id, count(*)::int as replied
    from f
    join c on c.id = f.campaign_id
    where exists (
      select 1 from public.inbox_messages i
      where i.owner_id = c.owner_id and i.direction = 'in' and i.kind = 'message'
        and i.channel = f.channel and i.counterpart = f.to_address and i.created_at > f.first_sent
    )
    group by f.campaign_id
  ),
  u as (
    select cm.campaign_id, count(distinct cm.to_address)::int as unsubscribed
    from public.campaign_messages cm
    join c on c.id = cm.campaign_id
    join public.stop_list s on s.owner_id = c.owner_id and s.value = cm.to_address
    where s.reason like 'Отписался%' or s.reason like 'Ответил%'
    group by cm.campaign_id
  )
  select c.id, c.name, c.status,
    coalesce(m.total, 0), coalesce(m.pending, 0), coalesce(m.sent, 0), coalesce(m.failed, 0), coalesce(m.skipped, 0),
    coalesce(m.delivered, 0), coalesce(m."read", 0), coalesce(r.replied, 0), coalesce(u.unsubscribed, 0),
    case when coalesce(m.sent, 0) = 0 then 0::numeric else round(coalesce(r.replied, 0)::numeric / m.sent, 4) end
  from c
  left join m on m.campaign_id = c.id
  left join r on r.campaign_id = c.id
  left join u on u.campaign_id = c.id
  order by c.created_at desc;
$$;
revoke execute on function public.campaign_stats(uuid) from public, anon;
grant execute on function public.campaign_stats(uuid) to authenticated, service_role;

-- ===== Статистика номеров и ящиков =====
-- Лимит WA зеркалит scraper/src/send/limits.ts warmupLimit: день 1 = дата warmup_started_at по Бишкеку,
-- дни 1-2 -> 10, 3-4 -> 20, 5-6 -> 35, дальше daily_limit; не больше daily_limit.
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
    least(case when wa.wday <= 2 then 10 when wa.wday <= 4 then 20 when wa.wday <= 6 then 35 else wa.daily_limit end,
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

-- ===== Сводка для админа =====
create or replace function public.admin_summary()
returns table (
  owner_id uuid, email text, full_name text,
  sent_today int, sent_30d int, replies_30d int, active_campaigns int, wa_numbers int, email_accounts int
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.email, p.full_name,
    coalesce((select sum(u.sent) from public.usage_daily u
              where u.owner_id = p.id and u.day = (now() at time zone 'Asia/Bishkek')::date), 0)::int,
    (select count(*) from public.campaign_messages cm
      where cm.owner_id = p.id and cm.status = 'sent' and cm.sent_at >= now() - interval '30 days')::int,
    (select count(*) from public.inbox_messages i
      where i.owner_id = p.id and i.direction = 'in' and i.kind = 'message'
        and i.created_at >= now() - interval '30 days')::int,
    (select count(*) from public.campaigns c where c.owner_id = p.id and c.status in ('scheduled','running'))::int,
    (select count(*) from public.wa_accounts w where w.owner_id = p.id)::int,
    (select count(*) from public.email_accounts e where e.owner_id = p.id)::int
  from public.profiles p
  where auth.role() is distinct from 'authenticated' or public.is_admin()
  order by p.created_at;
$$;
revoke execute on function public.admin_summary() from public, anon;
grant execute on function public.admin_summary() to authenticated, service_role;
