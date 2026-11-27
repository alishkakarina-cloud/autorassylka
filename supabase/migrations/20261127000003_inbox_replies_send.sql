-- Отправка ответов из кабинета: захват очереди, зависшие отправки

alter table public.inbox_messages
  add column claimed_at timestamptz,
  add column attempted_at timestamptz,
  add column attempts int not null default 0;

create index inbox_messages_queue_idx on public.inbox_messages (created_at)
  where direction = 'out' and status in ('queued', 'sending');

/*
 * Атомарный захват ответов (out/queued → sending), FOR UPDATE SKIP LOCKED.
 *  - получатель в стоп-листе → failed 'Получатель отписался' (повторная проверка на захвате);
 *  - номер/ящик удалён → failed;
 *  - номер/ящик не подключён, на паузе, клиент заблокирован или доступ закончился → остаётся queued.
 * Окна отправки и дневные лимиты не применяются (личный ответ).
 */
create or replace function public.claim_queued_replies(
  p_limit int default 20,
  p_now timestamptz default now(),
  p_owners uuid[] default null
)
returns setof public.inbox_messages
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  -- Аккаунт удалён: отправить некуда.
  update public.inbox_messages m
     set status = 'failed', error = 'Номер или ящик удалён'
   where m.direction = 'out' and m.status = 'queued'
     and ((m.channel = 'whatsapp' and m.wa_account_id is null) or (m.channel = 'email' and m.email_account_id is null))
     and (p_owners is null or m.owner_id = any(p_owners));

  -- Получатель отписался до отправки.
  update public.inbox_messages m
     set status = 'failed', error = 'Получатель отписался'
   where m.direction = 'out' and m.status = 'queued'
     and (p_owners is null or m.owner_id = any(p_owners))
     and public.is_stopped(m.owner_id, m.counterpart);

  return query
  with pick as (
    select m.id
      from public.inbox_messages m
      join public.profiles p on p.id = m.owner_id
     where m.direction = 'out' and m.status = 'queued'
       and (p_owners is null or m.owner_id = any(p_owners))
       and not p.is_blocked
       and (p.role = 'admin' or p.access_until is null or p.access_until >= p_now)
       and (
         (m.channel = 'whatsapp' and exists (
            select 1 from public.wa_accounts a
             where a.id = m.wa_account_id and a.status = 'connected' and not a.delete_requested
               and (a.paused_until is null or a.paused_until <= p_now)))
         or
         (m.channel = 'email' and exists (
            select 1 from public.email_accounts e
             where e.id = m.email_account_id and e.status = 'ok'
               and (e.paused_until is null or e.paused_until <= p_now)))
       )
     order by m.created_at
     limit p_limit
     for update of m skip locked
  )
  update public.inbox_messages u
     set status = 'sending', claimed_at = p_now, attempted_at = null
    from pick
   where u.id = pick.id
  returning u.*;
end;
$$;
revoke execute on function public.claim_queued_replies(int, timestamptz, uuid[]) from public, anon, authenticated;
grant execute on function public.claim_queued_replies(int, timestamptz, uuid[]) to service_role;

-- Зависшие sending старше 10 минут: провайдера не вызывали → queued; вызывали → failed (без повтора).
create or replace function public.release_stuck_replies(p_owners uuid[] default null)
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
  update public.inbox_messages
     set status = 'queued', claimed_at = null
   where direction = 'out' and status = 'sending' and attempted_at is null
     and claimed_at < now() - interval '10 minutes'
     and (p_owners is null or owner_id = any(p_owners));
  get diagnostics n = row_count;
  update public.inbox_messages
     set status = 'failed', error = 'Неизвестно, ушло ли сообщение — не отправляем повторно'
   where direction = 'out' and status = 'sending' and attempted_at is not null
     and claimed_at < now() - interval '10 minutes'
     and (p_owners is null or owner_id = any(p_owners));
  get diagnostics k = row_count;
  return n + k;
end;
$$;
revoke execute on function public.release_stuck_replies(uuid[]) from public, anon, authenticated;
grant execute on function public.release_stuck_replies(uuid[]) to service_role;
