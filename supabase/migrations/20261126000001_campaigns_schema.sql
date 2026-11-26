-- Часть 3: почтовые ящики, кампании, сообщения, стоп-листы, счётчики отправки

-- ===== Почтовые ящики (SMTP) =====
create table public.email_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  label text,
  from_name text not null,
  from_email text not null,
  smtp_host text not null,
  smtp_port int not null check (smtp_port in (25,465,587,2525)),
  smtp_secure boolean not null,
  smtp_user text not null,
  smtp_password_enc text not null,          -- base64 iv.tag.ciphertext
  status text not null default 'verifying' check (status in ('verifying','ok','error','paused')),
  last_error text,
  daily_limit int not null default 100,
  next_send_at timestamptz,
  paused_until timestamptz,
  consecutive_errors int not null default 0,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);
create index email_accounts_owner_idx on public.email_accounts (owner_id);
alter table public.email_accounts enable row level security;

create policy "email_accounts_select_own_or_admin" on public.email_accounts
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

create policy "email_accounts_insert_own" on public.email_accounts
  for insert to authenticated
  with check (owner_id = auth.uid() and public.has_access());

create or replace function public.email_accounts_enforce_limit()
returns trigger
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  lim int;
  used int;
begin
  if auth.role() is distinct from 'authenticated' then
    return new;
  end if;
  if auth.uid() is null or new.owner_id is distinct from auth.uid() then
    raise exception 'email_accounts: owner mismatch' using errcode = '42501';
  end if;
  select max_email_accounts into lim from public.profiles where id = new.owner_id for update;
  select count(*) into used from public.email_accounts where owner_id = new.owner_id;
  if used >= coalesce(lim, 0) then
    raise exception 'email_accounts limit reached' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.email_accounts_enforce_limit() from public, anon, authenticated;

create trigger email_accounts_enforce_limit
  before insert on public.email_accounts
  for each row execute function public.email_accounts_enforce_limit();

revoke all on public.email_accounts from anon, authenticated;
grant select (id, owner_id, label, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user,
              status, last_error, daily_limit, paused_until, verified_at, created_at)
  on public.email_accounts to authenticated;
grant insert (owner_id, label, from_name, from_email, smtp_host, smtp_port, smtp_secure, smtp_user, smtp_password_enc)
  on public.email_accounts to authenticated;
grant all on public.email_accounts to service_role;

-- ===== wa_accounts: поля для планировщика отправки =====
alter table public.wa_accounts
  add column next_send_at timestamptz,
  add column paused_until timestamptz,
  add column consecutive_errors int not null default 0;

-- ===== Кампании =====
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  name text not null check (char_length(name) between 1 and 100),
  channel text not null check (channel in ('whatsapp','email','both')),
  both_mode text not null default 'both' check (both_mode in ('both','wa_first')),
  search_ids uuid[] not null default '{}',
  lead_filters jsonb not null default '{}',
  wa_template text,
  email_subject text,
  email_template text,
  country text not null,
  days int[] not null default '{1,2,3,4,5}',
  hour_from int not null default 10 check (hour_from between 0 and 23),
  hour_to int not null default 19 check (hour_to between 1 and 24),
  wa_delay_min int not null default 60 check (wa_delay_min >= 60),
  wa_delay_max int not null default 180,
  email_delay_min int not null default 60 check (email_delay_min >= 60),
  email_delay_max int not null default 120,
  start_at timestamptz,
  status text not null default 'draft' check (status in ('draft','scheduled','running','paused','done','cancelled')),
  total int not null default 0,
  note text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint campaigns_hours_check check (hour_to > hour_from),
  constraint campaigns_wa_delay_check check (wa_delay_max >= wa_delay_min),
  constraint campaigns_email_delay_check check (email_delay_max >= email_delay_min),
  constraint campaigns_templates_check check (
    status = 'draft'
    or (
      (channel not in ('whatsapp','both') or coalesce(char_length(btrim(wa_template)), 0) > 0)
      and (channel not in ('email','both')
           or (coalesce(char_length(btrim(email_template)), 0) > 0 and coalesce(char_length(btrim(email_subject)), 0) > 0))
    )
  )
);
create index campaigns_owner_idx on public.campaigns (owner_id, created_at);
create index campaigns_status_idx on public.campaigns (status);
alter table public.campaigns enable row level security;

create policy "campaigns_select_own_or_admin" on public.campaigns
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

create policy "campaigns_insert_own_draft" on public.campaigns
  for insert to authenticated
  with check (owner_id = auth.uid() and public.has_access() and status = 'draft');

create policy "campaigns_update_own_draft" on public.campaigns
  for update to authenticated
  using (owner_id = auth.uid() and status = 'draft')
  with check (owner_id = auth.uid() and status = 'draft');

revoke all on public.campaigns from anon, authenticated;
grant select on public.campaigns to authenticated;
grant insert (owner_id, name, channel, both_mode, search_ids, lead_filters, wa_template, email_subject, email_template,
              country, days, hour_from, hour_to, wa_delay_min, wa_delay_max, email_delay_min, email_delay_max, start_at)
  on public.campaigns to authenticated;
grant update (name, channel, both_mode, search_ids, lead_filters, wa_template, email_subject, email_template,
              country, days, hour_from, hour_to, wa_delay_min, wa_delay_max, email_delay_min, email_delay_max, start_at)
  on public.campaigns to authenticated;
grant all on public.campaigns to service_role;

-- ===== Сообщения кампаний =====
create table public.campaign_messages (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.campaigns on delete cascade,
  owner_id uuid not null references public.profiles on delete cascade,
  lead_id uuid not null references public.leads on delete cascade,
  channel text not null check (channel in ('whatsapp','email')),
  to_address text not null,
  subject text,
  body text not null,
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','skipped')),
  wa_account_id uuid references public.wa_accounts on delete set null,
  email_account_id uuid references public.email_accounts on delete set null,
  unsubscribe_token text unique,
  error text,
  claimed_at timestamptz,
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_id, lead_id, channel)
);
create index campaign_messages_owner_idx on public.campaign_messages (owner_id, channel, status);
alter table public.campaign_messages enable row level security;

create policy "campaign_messages_select_own_or_admin" on public.campaign_messages
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

revoke all on public.campaign_messages from anon, authenticated;
grant select on public.campaign_messages to authenticated;
grant all on public.campaign_messages to service_role;

-- ===== Стоп-листы =====
create table public.stop_list (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  value text not null,
  kind text check (kind in ('phone','email')),
  reason text,
  created_at timestamptz not null default now(),
  unique (owner_id, value)
);
alter table public.stop_list enable row level security;

create policy "stop_list_select_own_or_admin" on public.stop_list
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());
create policy "stop_list_insert_own" on public.stop_list
  for insert to authenticated
  with check (owner_id = auth.uid() and public.has_access());
create policy "stop_list_delete_own" on public.stop_list
  for delete to authenticated
  using (owner_id = auth.uid());

revoke all on public.stop_list from anon, authenticated;
grant select on public.stop_list to authenticated;
grant insert (owner_id, value, kind, reason) on public.stop_list to authenticated;
grant delete on public.stop_list to authenticated;
grant all on public.stop_list to service_role;

create table public.global_stop_list (
  value text primary key,
  kind text check (kind in ('phone','email')),
  created_at timestamptz not null default now()
);
alter table public.global_stop_list enable row level security;
revoke all on public.global_stop_list from anon, authenticated;
grant all on public.global_stop_list to service_role;

-- ===== Счётчики отправки за день =====
create table public.usage_daily (
  owner_id uuid not null references public.profiles on delete cascade,
  account_kind text not null check (account_kind in ('wa','email')),
  account_id uuid not null,
  day date not null,
  sent int not null default 0,
  primary key (account_kind, account_id, day)
);
create index usage_daily_owner_day_idx on public.usage_daily (owner_id, day);
alter table public.usage_daily enable row level security;

create policy "usage_daily_select_own_or_admin" on public.usage_daily
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

revoke all on public.usage_daily from anon, authenticated;
grant select on public.usage_daily to authenticated;
grant all on public.usage_daily to service_role;

create or replace function public.messages_sent_today(p_owner uuid, p_day date)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select case
    when auth.role() = 'authenticated' and p_owner is distinct from auth.uid() and not public.is_admin() then 0
    else coalesce((select sum(sent) from public.usage_daily where owner_id = p_owner and day = p_day), 0)::int
  end;
$$;
revoke execute on function public.messages_sent_today(uuid, date) from public, anon;
grant execute on function public.messages_sent_today(uuid, date) to authenticated, service_role;
