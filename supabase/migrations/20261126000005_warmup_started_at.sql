-- Прогрев номера не должен сбрасываться при переподключении: отдельная дата начала прогрева,
-- ставится один раз, когда номер впервые подключается.
alter table public.wa_accounts add column if not exists warmup_started_at timestamptz;

update public.wa_accounts set warmup_started_at = connected_at
 where warmup_started_at is null and connected_at is not null;

create or replace function public.wa_set_warmup_started()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.status = 'connected' and new.warmup_started_at is null then
    new.warmup_started_at := coalesce(old.warmup_started_at, new.connected_at, now());
  end if;
  -- уже начатый прогрев не сбрасывается
  if tg_op = 'UPDATE' and old.warmup_started_at is not null then
    new.warmup_started_at := old.warmup_started_at;
  end if;
  return new;
end;
$$;

drop trigger if exists wa_accounts_warmup_started on public.wa_accounts;
create trigger wa_accounts_warmup_started
  before insert or update on public.wa_accounts
  for each row execute function public.wa_set_warmup_started();
