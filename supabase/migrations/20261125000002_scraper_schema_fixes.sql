-- Правки по ревью: форма filters, NOT NULL для created_at, лимит очереди поисков

alter table public.searches add constraint searches_filters_shape
  check (jsonb_typeof(filters) = 'object' and pg_column_size(filters) <= 4096);

update public.leads set created_at = now() where created_at is null;
update public.searches set created_at = now() where created_at is null;
alter table public.leads alter column created_at set not null;
alter table public.searches alter column created_at set not null;

create or replace function public.searches_enforce_queue_cap()
returns trigger
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  -- блокируем профиль, чтобы параллельные вставки не обошли лимит
  perform 1 from public.profiles where id = new.owner_id for update;
  if (select count(*) from public.searches
      where owner_id = new.owner_id and status in ('queued','running')) >= 3 then
    raise exception 'Слишком много активных поисков' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke execute on function public.searches_enforce_queue_cap() from public, anon, authenticated;

create trigger searches_queue_cap before insert on public.searches
  for each row execute function public.searches_enforce_queue_cap();
