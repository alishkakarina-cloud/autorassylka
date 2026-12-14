-- ИИ-изучение и для ниш «(ручной учёт)»: ЖБИ, логистика, УК/ЖКХ, производственные цеха.
create or replace function public.searches_set_ai_research()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.ai_research := new.niche ~* '(\(пто\)|\(ручной учёт\)|строит|застрой|подряд|монтаж|металлоконструк|фасад|проектир|технадзор|инженерн)';
  return new;
end;
$$;
