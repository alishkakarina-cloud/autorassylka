-- Демо-аккаунт для показа кабинета: только чтение. Любая запись от имени демо-пользователя запрещена.
create or replace function public.demo_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null
     and exists (select 1 from public.profiles where id = auth.uid() and email = 'demo@autorassylka.app') then
    raise exception 'В демо-версии это действие отключено';
  end if;
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['searches','campaigns','campaign_messages','wa_accounts','email_accounts','leads','stop_list','profiles'] loop
    execute format('drop trigger if exists demo_guard on public.%I', t);
    execute format('create trigger demo_guard before insert or update or delete on public.%I for each row execute function public.demo_guard()', t);
  end loop;
  -- во входящих разрешено только прочитывать (update), писать/удалять нельзя
  drop trigger if exists demo_guard on public.inbox_messages;
  create trigger demo_guard before insert or delete on public.inbox_messages for each row execute function public.demo_guard();
end $$;
