-- Часть 3: движок отправки. Атомарный захват сообщения, счётчики, стоп-листы, индексы очереди.

-- Отметка «сообщения кампании созданы полностью» (после сбоя посреди материализации — повтор).
alter table public.campaigns add column if not exists materialized_at timestamptz;

-- Очередь: самое старое pending сообщение владельца по каналу.
create index if not exists campaign_messages_pending_idx
  on public.campaign_messages (owner_id, channel, status, created_at)
  where status = 'pending';
create index if not exists campaign_messages_sending_idx
  on public.campaign_messages (claimed_at)
  where status = 'sending';
create index if not exists campaign_messages_lead_idx on public.campaign_messages (lead_id);
create index if not exists campaign_messages_wa_account_idx on public.campaign_messages (wa_account_id);
create index if not exists campaign_messages_email_account_idx on public.campaign_messages (email_account_id);
create index if not exists campaign_messages_campaign_status_idx on public.campaign_messages (campaign_id, status);

-- Нормализованная форма значения стоп-листа: телефон → +цифры, email → нижний регистр.
create or replace function public.stop_value_norm(v text)
returns text
language sql
immutable
set search_path = public
as $$
  select case
    when v is null then null
    when position('@' in v) > 0 then lower(btrim(v))
    else '+' || regexp_replace(v, '\D', '', 'g')
  end;
$$;

-- Получатель в своём стоп-листе клиента или в общем?
create or replace function public.is_stopped(p_owner uuid, p_value text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.global_stop_list g
                  where g.value = public.stop_value_norm(p_value))
      or exists (select 1 from public.stop_list s
                  where s.owner_id = p_owner
                    and public.stop_value_norm(s.value) = public.stop_value_norm(p_value));
$$;
revoke execute on function public.is_stopped(uuid, text) from public, anon, authenticated;
grant execute on function public.is_stopped(uuid, text) to service_role;

-- Ожидающие сообщения владельца, чей получатель попал в стоп-лист → skipped.
create or replace function public.skip_stopped_messages(p_owner uuid)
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
     set status = 'skipped', error = 'В стоп-листе', claimed_at = null
   where m.owner_id = p_owner
     and m.status = 'pending'
     and public.is_stopped(p_owner, m.to_address);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.skip_stopped_messages(uuid) from public, anon, authenticated;
grant execute on function public.skip_stopped_messages(uuid) to service_role;

-- Атомарный +1 к дневному счётчику аккаунта, возвращает новое значение.
create or replace function public.bump_usage(p_kind text, p_account uuid, p_owner uuid, p_day date)
returns int
language sql
volatile
security definer
set search_path = public
as $$
  insert into public.usage_daily as u (owner_id, account_kind, account_id, day, sent)
  values (p_owner, p_kind, p_account, p_day, 1)
  on conflict (account_kind, account_id, day) do update set sent = u.sent + 1
  returning u.sent;
$$;
revoke execute on function public.bump_usage(text, uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.bump_usage(text, uuid, uuid, date) to service_role;

/*
 * Захват следующего сообщения для аккаунта (одна транзакция):
 *  - строка профиля блокируется → захваты одного клиента идут по очереди, тариф не превышается;
 *  - аккаунт должен быть готов (статус, пауза, next_send_at <= p_now) и сразу «занимается» на 15 минут
 *    (next_send_at), поэтому параллельный тик этот же аккаунт не возьмёт;
 *  - лимиты считаются вместе с сообщениями в полёте (sending);
 *  - берётся самое старое pending сообщение из кампаний p_campaigns в статусе running,
 *    получателя нет в стоп-листах, FOR UPDATE SKIP LOCKED.
 */
create or replace function public.claim_next_message(
  p_channel text,
  p_account uuid,
  p_owner uuid,
  p_campaigns uuid[] default null,
  p_now timestamptz default now(),
  p_day date default (now() at time zone 'Asia/Bishkek')::date,
  p_account_limit int default null
)
returns setof public.campaign_messages
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_tariff int;
  v_kind text := case when p_channel = 'whatsapp' then 'wa' else 'email' end;
  v_ready boolean;
  v_acc_limit int;
  v_used int;
  v_msg uuid;
begin
  if p_channel not in ('whatsapp', 'email') then
    raise exception 'claim_next_message: bad channel %', p_channel;
  end if;

  select max_messages_day into v_tariff from public.profiles where id = p_owner for update;
  if not found then
    return;
  end if;

  if p_channel = 'whatsapp' then
    select (a.status = 'connected' and not a.delete_requested
            and (a.paused_until is null or a.paused_until <= p_now)
            and (a.next_send_at is null or a.next_send_at <= p_now)),
           a.daily_limit
      into v_ready, v_acc_limit
      from public.wa_accounts a
     where a.id = p_account and a.owner_id = p_owner
       for update;
  else
    select (a.status = 'ok'
            and (a.paused_until is null or a.paused_until <= p_now)
            and (a.next_send_at is null or a.next_send_at <= p_now)),
           a.daily_limit
      into v_ready, v_acc_limit
      from public.email_accounts a
     where a.id = p_account and a.owner_id = p_owner
       for update;
  end if;
  if not coalesce(v_ready, false) then
    return;
  end if;
  v_acc_limit := least(v_acc_limit, coalesce(p_account_limit, v_acc_limit));

  -- Тариф клиента: все каналы за день + сообщения в полёте.
  select coalesce((select sum(sent) from public.usage_daily where owner_id = p_owner and day = p_day), 0)
       + (select count(*) from public.campaign_messages where owner_id = p_owner and status = 'sending')
    into v_used;
  if v_used >= coalesce(v_tariff, 0) then
    return;
  end if;

  -- Лимит аккаунта (прогрев / дневной лимит ящика).
  select coalesce((select sent from public.usage_daily
                    where account_kind = v_kind and account_id = p_account and day = p_day), 0)
       + (select count(*) from public.campaign_messages
           where status = 'sending'
             and (case when p_channel = 'whatsapp' then wa_account_id else email_account_id end) = p_account)
    into v_used;
  if v_used >= v_acc_limit then
    return;
  end if;

  select m.id into v_msg
    from public.campaign_messages m
    join public.campaigns c on c.id = m.campaign_id
   where m.owner_id = p_owner
     and m.channel = p_channel
     and m.status = 'pending'
     and c.status = 'running'
     and (p_campaigns is null or m.campaign_id = any(p_campaigns))
     and not public.is_stopped(p_owner, m.to_address)
   order by m.created_at, m.id
   limit 1
     for update of m skip locked;
  if v_msg is null then
    return;
  end if;

  if p_channel = 'whatsapp' then
    update public.wa_accounts set next_send_at = p_now + interval '15 minutes' where id = p_account;
  else
    update public.email_accounts set next_send_at = p_now + interval '15 minutes' where id = p_account;
  end if;

  return query
  update public.campaign_messages m
     set status = 'sending',
         claimed_at = now(),
         wa_account_id = case when p_channel = 'whatsapp' then p_account else m.wa_account_id end,
         email_account_id = case when p_channel = 'email' then p_account else m.email_account_id end
   where m.id = v_msg
  returning m.*;
end;
$$;
revoke execute on function public.claim_next_message(text, uuid, uuid, uuid[], timestamptz, date, int)
  from public, anon, authenticated;
grant execute on function public.claim_next_message(text, uuid, uuid, uuid[], timestamptz, date, int) to service_role;

-- Успешная отправка: sending → sent, +1 к счётчику, пауза аккаунта до следующего сообщения, сброс ошибок.
create or replace function public.mark_message_sent(
  p_message uuid,
  p_day date,
  p_next_send_at timestamptz
)
returns boolean
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  m public.campaign_messages;
begin
  update public.campaign_messages
     set status = 'sent', sent_at = now(), error = null
   where id = p_message and status = 'sending'
  returning * into m;
  if not found then
    return false;
  end if;
  if m.channel = 'whatsapp' then
    perform public.bump_usage('wa', m.wa_account_id, m.owner_id, p_day);
    update public.wa_accounts set next_send_at = p_next_send_at, consecutive_errors = 0 where id = m.wa_account_id;
  else
    perform public.bump_usage('email', m.email_account_id, m.owner_id, p_day);
    update public.email_accounts set next_send_at = p_next_send_at, consecutive_errors = 0 where id = m.email_account_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.mark_message_sent(uuid, date, timestamptz) from public, anon, authenticated;
grant execute on function public.mark_message_sent(uuid, date, timestamptz) to service_role;

-- Зависшие sending (сбой воркера) старше 10 минут → обратно в pending.
create or replace function public.release_stuck_messages(p_owners uuid[] default null)
returns int
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  n int;
begin
  update public.campaign_messages
     set status = 'pending', claimed_at = null
   where status = 'sending'
     and claimed_at < now() - interval '10 minutes'
     and (p_owners is null or owner_id = any(p_owners));
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.release_stuck_messages(uuid[]) from public, anon, authenticated;
grant execute on function public.release_stuck_messages(uuid[]) to service_role;

-- Кампании без pending/sending (и уже материализованные) → done.
create or replace function public.finish_done_campaigns(p_owners uuid[] default null)
returns int
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  n int;
begin
  update public.campaigns c
     set status = 'done', finished_at = now()
   where c.status = 'running'
     and c.materialized_at is not null
     and (p_owners is null or c.owner_id = any(p_owners))
     and not exists (select 1 from public.campaign_messages m
                      where m.campaign_id = c.id and m.status in ('pending', 'sending'));
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.finish_done_campaigns(uuid[]) from public, anon, authenticated;
grant execute on function public.finish_done_campaigns(uuid[]) to service_role;
