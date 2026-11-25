-- Лимит при повторе проверяем только при возврате failed-строки в работу,
-- а не при удалении (removeWaAccount ставит disconnected + delete_requested)
drop trigger wa_accounts_enforce_limit_on_retry on public.wa_accounts;

create trigger wa_accounts_enforce_limit_on_retry
  before update of status on public.wa_accounts
  for each row
  when (old.status = 'failed'
        and new.status in ('pending','creating','qr','connected')
        and not new.delete_requested)
  execute function public.wa_accounts_enforce_limit_on_retry();
