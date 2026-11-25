-- Живость поиска (heartbeat) и атомарный захват очереди.
alter table public.searches add column if not exists heartbeat_at timestamptz;

create or replace function public.claim_next_search()
returns setof public.searches
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Один поиск за раз для всех: пока есть running — ничего не берём.
  if exists (select 1 from public.searches where status = 'running') then
    return;
  end if;
  return query
  update public.searches s
     set status = 'running', started_at = now(), heartbeat_at = now(), claimed_at = now()
   where s.id = (
     select id from public.searches
      where status = 'queued'
      order by created_at asc
      limit 1
      for update skip locked
   )
  returning s.*;
end;
$$;
revoke execute on function public.claim_next_search() from public, anon, authenticated;
grant execute on function public.claim_next_search() to service_role;
