-- Защита входящих: граница отправки ответов, полный уникальный индекс, нормализация в статистике

drop index if exists public.inbox_messages_provider_uidx;
create unique index inbox_messages_provider_uidx on public.inbox_messages (owner_id, channel, provider_id);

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
    raise exception 'Получатель отписался' using errcode = '42501';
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
  f as (
    select cm.campaign_id, cm.channel, cm.to_address, min(cm.sent_at) as first_sent
    from public.campaign_messages cm
    where cm.campaign_id in (select id from c) and cm.status = 'sent' and cm.sent_at is not null
    group by cm.campaign_id, cm.channel, cm.to_address
  ),
  r as (
    select f.campaign_id, count(*)::int as replied
    from f
    join c on c.id = f.campaign_id
    where exists (
      select 1 from public.inbox_messages i
      where i.owner_id = c.owner_id and i.direction = 'in' and i.kind = 'message'
        and i.channel = f.channel and i.counterpart = f.to_address and i.created_at > f.first_sent
    )
    group by f.campaign_id
  ),
  u as (
    select cm.campaign_id, count(distinct public.stop_value_norm(cm.to_address))::int as unsubscribed
    from public.campaign_messages cm
    join c on c.id = cm.campaign_id
    join public.stop_list s on s.owner_id = c.owner_id and public.stop_value_norm(s.value) = public.stop_value_norm(cm.to_address)
    where s.reason like 'Отписался%' or s.reason like 'Ответил%'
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

