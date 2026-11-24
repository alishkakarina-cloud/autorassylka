create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email) values (new.id, coalesce(new.email, ''));
  return new;
end;
$$;

revoke execute on function public.is_admin(), public.has_access(), public.handle_new_user() from public, anon;
grant execute on function public.is_admin(), public.has_access() to authenticated, service_role;
