-- Итоговые правки части 4: длина темы, текст ошибки стопа, один ответ на аккаунт за тик, атрибуция статистики

alter table public.inbox_messages
  add constraint inbox_messages_subject_len check (subject is null or char_length(subject) <= 500);

-- Почему получателю нельзя писать: недоставка (адрес не существует) или отписка.
create or replace function public.stop_error_text(p_owner uuid, p_value text)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (select 1 from public.stop_list s
                  where s.owner_id = p_owner
                    and public.stop_value_norm(s.value) = public.stop_value_norm(p_value)
                    and s.reason = 'Адрес не существует')
     and not exists (select 1 from public.global_stop_list g where g.value = public.stop_value_norm(p_value))
    then 'Адрес не существует'
    else 'Получатель отписался'
  end;
$$;
revoke execute on function public.stop_error_text(uuid, text) from public, anon, authenticated;
grant execute on function public.stop_error_text(uuid, text) to service_role;

create or replace function public.inbox_messages_before_insert()
returns trigger
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if auth.role() is distinct from 'authenticated' then
    return new;
  end if;
  if new.direction <> 'out' then
    raise exception 'inbox_messages: only outgoing' using errcode = '42501';
  end if;
  if new.channel = 'whatsapp' then
    if new.wa_account_id is null or new.email_account_id is not null
       or not exists (select 1 from public.wa_accounts where id = new.wa_account_id and owner_id = new.owner_id) then
      raise exception 'inbox_messages: bad whatsapp account' using errcode = '42501';
    end if;
  else
    if new.email_account_id is null or new.wa_account_id is not null
       or not exists (select 1 from public.email_accounts where id = new.email_account_id and owner_id = new.owner_id) then
      raise exception 'inbox_messages: bad email account' using errcode = '42501';
    end if;
  end if;
  if new.lead_id is not null
     and not exists (select 1 from public.leads where id = new.lead_id and owner_id = new.owner_id) then
    raise exception 'inbox_messages: bad lead' using errcode = '42501';
  end if;

  new.counterpart := public.stop_value_norm(new.counterpart);
  if not exists (select 1 from public.inbox_messages i
                 where i.owner_id = new.owner_id and i.channel = new.channel and i.direction = 'in'
                   and public.stop_value_norm(i.counterpart) = new.counterpart) then
    raise exception 'Переписка не найдена' using errcode = '42501';
  end if;
  if public.is_stopped(new.owner_id, new.counterpart) then
    raise exception '%', public.stop_error_text(new.owner_id, new.counterpart) using errcode = '42501';
  end if;
  if (select count(*) from public.inbox_messages i
      where i.owner_id = new.owner_id and i.direction = 'out' and i.created_at > now() - interval '24 hours') >= 200 then
    raise exception 'Слишком много ответов за сутки' using errcode = '42501';
  end if;

  new.status := 'queued';
  new.kind := 'message';
  new.provider_id := null;
  new.sent_at := null;
  new.read_at := null;
  new.error := null;
  return new;
end;
$$;
revoke execute on function public.inbox_messages_before_insert() from public, anon, authenticated;

-- Захват ответов: не больше одного на номер/ящик за вызов (как у кампаний); текст ошибки стопа различает недоставку и отписку.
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
  update public.inbox_messages m
     set status = 'failed', error = 'Номер или ящик удалён'
   where m.direction = 'out' and m.status = 'queued'
     and ((m.channel = 'whatsapp' and m.wa_account_id is null) or (m.channel = 'email' and m.email_account_id is null))
     and (p_owners is null or m.owner_id = any(p_owners));

  update public.inbox_messages m
     set status = 'failed', error = public.stop_error_text(m.owner_id, m.counterpart)
   where m.direction = 'out' and m.status = 'queued'
     and (p_owners is null or m.owner_id = any(p_owners))
     and public.is_stopped(m.owner_id, m.counterpart);

  return query
  with cand as (
    select m.id, m.created_at, coalesce(m.wa_account_id, m.email_account_id) as acct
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
       for update of m skip locked
  ),
  pick as (
    select x.id from (
      select c.id, c.created_at, row_number() over (partition by c.acct order by c.created_at, c.id) as rn from cand c
    ) x
    where x.rn = 1
    order by x.created_at
    limit p_limit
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

-- Статистика кампаний: ответ = входящее сообщение, привязанное к кампании (по номеру/адресу и заголовкам письма);
-- отписка = стоп создан не раньше отправки сообщения этой кампании.
create or replace function public.campaign_stats(p_owner uuid)
returns table (
  campaign_id uuid, name text, status text,
  total int, pending int, sent int, failed int, skipped int,
  delivered int, "read" int, replied int, unsubscribed int, reply_rate numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with c as (
    select cp.id, cp.name, cp.status, cp.owner_id, cp.created_at
    from public.campaigns cp
    where cp.owner_id = p_owner
      and (auth.role() is distinct from 'authenticated' or p_owner = auth.uid() or public.is_admin())
  ),
  m as (
    select cm.campaign_id,
      count(*)::int as total,
      (count(*) filter (where cm.status in ('pending','sending')))::int as pending,
      (count(*) filter (where cm.status = 'sent'))::int as sent,
      (count(*) filter (where cm.status = 'failed'))::int as failed,
      (count(*) filter (where cm.status = 'skipped'))::int as skipped,
      (count(*) filter (where cm.delivered_at is not null))::int as delivered,
      (count(*) filter (where cm.read_at is not null))::int as "read"
    from public.campaign_messages cm
    where cm.campaign_id in (select id from c)
    group by cm.campaign_id
  ),
  r as (
    select i.campaign_id, count(distinct i.counterpart)::int as replied
    from public.inbox_messages i
    join c on c.id = i.campaign_id and c.owner_id = i.owner_id
    where i.direction = 'in' and i.kind = 'message'
    group by i.campaign_id
  ),
  u as (
    select cm.campaign_id, count(distinct public.stop_value_norm(cm.to_address))::int as unsubscribed
    from public.campaign_messages cm
    join c on c.id = cm.campaign_id
    join public.stop_list s on s.owner_id = c.owner_id and public.stop_value_norm(s.value) = public.stop_value_norm(cm.to_address)
    where cm.status = 'sent' and cm.sent_at is not null
      and s.created_at >= cm.sent_at
      and (s.reason like 'Отписался%' or s.reason like 'Ответил%')
    group by cm.campaign_id
  )
  select c.id, c.name, c.status,
    coalesce(m.total, 0), coalesce(m.pending, 0), coalesce(m.sent, 0), coalesce(m.failed, 0), coalesce(m.skipped, 0),
    coalesce(m.delivered, 0), coalesce(m."read", 0), coalesce(r.replied, 0), coalesce(u.unsubscribed, 0),
    case when coalesce(m.sent, 0) = 0 then 0::numeric else round(coalesce(r.replied, 0)::numeric / m.sent, 4) end
  from c
  left join m on m.campaign_id = c.id
  left join r on r.campaign_id = c.id
  left join u on u.campaign_id = c.id
  order by c.created_at desc;
$$;
revoke execute on function public.campaign_stats(uuid) from public, anon;
grant execute on function public.campaign_stats(uuid) to authenticated, service_role;
