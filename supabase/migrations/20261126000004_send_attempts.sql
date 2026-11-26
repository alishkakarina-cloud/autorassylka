-- Движок отправки: потолок попыток на сообщение (временные ошибки не крутят одно сообщение вечно)
-- и сброс аккаунта у зависших сообщений, возвращённых в очередь.
alter table public.campaign_messages add column if not exists attempts int not null default 0;

create or replace function public.release_stuck_messages(p_owners uuid[] default null)
returns int
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  n int;
  k int;
begin
  update public.campaign_messages
     set status = 'pending', claimed_at = null, wa_account_id = null, email_account_id = null
   where status = 'sending'
     and attempted_at is null
     and claimed_at < now() - interval '10 minutes'
     and (p_owners is null or owner_id = any(p_owners));
  get diagnostics n = row_count;
  update public.campaign_messages
     set status = 'failed', error = 'Неизвестно, ушло ли сообщение — не отправляем повторно'
   where status = 'sending'
     and attempted_at is not null
     and claimed_at < now() - interval '10 minutes'
     and (p_owners is null or owner_id = any(p_owners));
  get diagnostics k = row_count;
  return n + k;
end;
$$;
revoke execute on function public.release_stuck_messages(uuid[]) from public, anon, authenticated;
grant execute on function public.release_stuck_messages(uuid[]) to service_role;
