-- Номера WhatsApp клиентов (подключение по QR через Evolution API, всё делает n8n)
create table public.wa_accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  label text,
  instance_name text unique,            -- 'c_' || replace(id::text,'-',''), заполняет n8n
  phone text,
  status text not null default 'pending'
    check (status in ('pending','qr','connected','disconnected','failed','banned')),
  qr_base64 text,
  qr_updated_at timestamptz,
  daily_limit int not null default 50,
  created_at timestamptz default now(),
  connect_started_at timestamptz not null default now(), -- начало текущей попытки (после «Повторить» обновляется)
  connected_at timestamptz,
  last_error text,
  delete_requested boolean not null default false
);

create index wa_accounts_owner_idx on public.wa_accounts (owner_id);
create index wa_accounts_status_idx on public.wa_accounts (status);

alter table public.wa_accounts enable row level security;

-- Сколько ещё номеров можно подключить текущему пользователю
create or replace function public.wa_slots_left()
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select max_wa_accounts from public.profiles where id = auth.uid()), 0)
       - (select count(*) from public.wa_accounts
          where owner_id = auth.uid() and status <> 'failed')::int;
$$;

revoke execute on function public.wa_slots_left() from public, anon;
grant execute on function public.wa_slots_left() to authenticated, service_role;

create policy "wa_accounts_select_own_or_admin" on public.wa_accounts
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

create policy "wa_accounts_insert_own_with_slot" on public.wa_accounts
  for insert to authenticated
  with check (owner_id = auth.uid() and public.has_access() and public.wa_slots_left() > 0);

-- update/delete политик нет: клиент меняет строки только через server actions (service_role), остальное — n8n.

-- Защита от пакетной/параллельной вставки: политика видит снимок до начала запроса,
-- поэтому вставка нескольких строк одним запросом прошла бы проверку. Триггер
-- блокирует профиль и считает строки с учётом уже вставленных в этом же запросе.
create or replace function public.wa_accounts_enforce_limit()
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
    return new; -- service_role / n8n не ограничиваем
  end if;
  select max_wa_accounts into lim from public.profiles where id = new.owner_id for update;
  select count(*) into used from public.wa_accounts
    where owner_id = new.owner_id and status <> 'failed';
  if used >= coalesce(lim, 0) then
    raise exception 'wa_accounts limit reached' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.wa_accounts_enforce_limit() from public, anon, authenticated;

create trigger wa_accounts_enforce_limit
  before insert on public.wa_accounts
  for each row execute function public.wa_accounts_enforce_limit();

-- Права на уровне таблицы: клиент вставляет только owner_id и label (статус, лимит и т.п. — по умолчанию)
grant select on public.wa_accounts to authenticated;
grant insert (owner_id, label) on public.wa_accounts to authenticated;
grant all on public.wa_accounts to service_role;
