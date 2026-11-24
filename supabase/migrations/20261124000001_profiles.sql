-- Профили клиентов и тарифные лимиты
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text not null,
  full_name text,
  role text not null default 'client' check (role in ('admin','client')),
  tariff_name text not null default 'base',
  max_leads_month int not null default 1000,
  max_messages_day int not null default 100,
  max_wa_accounts int not null default 1,
  max_email_accounts int not null default 1,
  access_until timestamptz,
  is_blocked boolean not null default false,
  created_at timestamptz not null default now()
);

alter table public.profiles enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles where id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.has_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() or exists (
    select 1 from public.profiles
    where id = auth.uid()
      and not is_blocked
      and (access_until is null or access_until > now())
  );
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create policy "profiles_select_own_or_admin" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.is_admin());

create policy "profiles_update_admin_only" on public.profiles
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- insert/delete политик нет: только триггер и service_role

-- Права на уровне таблицы (строки дополнительно защищает RLS)
grant select, update on public.profiles to authenticated;
grant all on public.profiles to service_role;
