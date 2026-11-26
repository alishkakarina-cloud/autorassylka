-- Движок отправки: исправления по ревью.

-- 1. Отметка «вызвали провайдера»: после неё сообщение повторно не отправляется.
alter table public.campaign_messages add column if not exists attempted_at timestamptz;

-- 4. Один адрес — одно сообщение в кампании по каналу.
create unique index if not exists campaign_messages_campaign_address_uidx
  on public.campaign_messages (campaign_id, channel, to_address);

-- 5. Значения стоп-листов хранятся нормализованными → сравнение по ключу (работают уникальные индексы).
create or replace function public.is_stopped(p_owner uuid, p_value text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.global_stop_list g where g.value = public.stop_value_norm(p_value))
      or exists (select 1 from public.stop_list s
                  where s.owner_id = p_owner and s.value = public.stop_value_norm(p_value));
$$;
revoke execute on function public.is_stopped(uuid, text) from public, anon, authenticated;
grant execute on function public.is_stopped(uuid, text) to service_role;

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
     and (exists (select 1 from public.global_stop_list g where g.value = m.to_address)
          or exists (select 1 from public.stop_list s where s.owner_id = p_owner and s.value = m.to_address));
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke execute on function public.skip_stopped_messages(uuid) from public, anon, authenticated;
grant execute on function public.skip_stopped_messages(uuid) to service_role;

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

  select coalesce((select sum(sent) from public.usage_daily where owner_id = p_owner and day = p_day), 0)
       + (select count(*) from public.campaign_messages where owner_id = p_owner and status = 'sending')
    into v_used;
  if v_used >= coalesce(v_tariff, 0) then
    return;
  end if;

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
     and not exists (select 1 from public.global_stop_list g where g.value = m.to_address)
     and not exists (select 1 from public.stop_list s where s.owner_id = p_owner and s.value = m.to_address)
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
         attempted_at = null,
         wa_account_id = case when p_channel = 'whatsapp' then p_account else m.wa_account_id end,
         email_account_id = case when p_channel = 'email' then p_account else m.email_account_id end
   where m.id = v_msg
  returning m.*;
end;
$$;
revoke execute on function public.claim_next_message(text, uuid, uuid, uuid[], timestamptz, date, int)
  from public, anon, authenticated;
grant execute on function public.claim_next_message(text, uuid, uuid, uuid[], timestamptz, date, int) to service_role;

-- 1. Зависшие sending старше 10 минут: провайдера не вызывали → pending; вызывали → failed (без повтора).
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
     set status = 'pending', claimed_at = null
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
