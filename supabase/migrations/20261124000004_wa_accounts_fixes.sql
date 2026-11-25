-- Исправления по ревью задачи 7

-- 1) Права: Supabase по умолчанию раздаёт anon/authenticated всё на новые таблицы — убираем и выдаём заново только нужное
revoke all on public.wa_accounts from anon, authenticated;
grant select on public.wa_accounts to authenticated;
grant insert (owner_id, label) on public.wa_accounts to authenticated;

-- 2) Новый статус 'creating': строку забрал n8n и создаёт инстанс (защита от двойной обработки)
alter table public.wa_accounts drop constraint wa_accounts_status_check;
alter table public.wa_accounts add constraint wa_accounts_status_check
  check (status in ('pending','creating','qr','connected','disconnected','failed','banned'));

-- 3) Лимит при вставке: владелец строки — только сам пользователь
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
  if auth.uid() is null or new.owner_id is distinct from auth.uid() then
    raise exception 'wa_accounts: owner mismatch' using errcode = '42501';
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

-- 4) Повтор из 'failed' снова занимает слот: проверяем лимит атомарно (блокировка профиля),
--    для любой роли — server action делает это через service_role
create or replace function public.wa_accounts_enforce_limit_on_retry()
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
  select max_wa_accounts into lim from public.profiles where id = new.owner_id for update;
  select count(*) into used from public.wa_accounts
    where owner_id = new.owner_id and status <> 'failed' and id <> new.id;
  if used >= coalesce(lim, 0) then
    raise exception 'wa_accounts limit reached' using errcode = '42501';
  end if;
  return new;
end;
$$;

revoke execute on function public.wa_accounts_enforce_limit_on_retry() from public, anon, authenticated;

create trigger wa_accounts_enforce_limit_on_retry
  before update of status on public.wa_accounts
  for each row
  when (old.status = 'failed' and new.status <> 'failed')
  execute function public.wa_accounts_enforce_limit_on_retry();
