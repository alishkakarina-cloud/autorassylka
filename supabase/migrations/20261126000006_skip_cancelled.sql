-- Ожидающие сообщения отменённых кампаний пропускаются (страховка к отмене из кабинета).
create or replace function public.skip_cancelled_messages(p_owners uuid[] default null)
returns int
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  n int;
begin
  update public.campaign_messages m
     set status = 'skipped', error = 'Кампания отменена', claimed_at = null
    from public.campaigns c
   where c.id = m.campaign_id
     and c.status = 'cancelled'
     and m.status = 'pending'
     and (p_owners is null or m.owner_id = any(p_owners));
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.skip_cancelled_messages(uuid[]) from public, anon, authenticated;
grant execute on function public.skip_cancelled_messages(uuid[]) to service_role;
