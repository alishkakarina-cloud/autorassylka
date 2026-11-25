-- Защита в глубину: профиль, созданный триггером при любой регистрации, закрыт.
-- Админ открывает клиента явно (is_blocked = false) при создании.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, is_blocked) values (new.id, coalesce(new.email, ''), true);
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon;
