-- ИИ-изучение включается само для ниш ПТО (клиент не может включить его сам: колонки нет в grant insert).
create or replace function public.searches_set_ai_research()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.ai_research := new.niche ilike '%(ПТО)%';
  return new;
end;
$$;

revoke execute on function public.searches_set_ai_research() from public, anon, authenticated;

drop trigger if exists searches_ai_research on public.searches;
create trigger searches_ai_research before insert on public.searches
  for each row execute function public.searches_set_ai_research();
