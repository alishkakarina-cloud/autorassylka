-- ИИ-изучение для всех строительных ниш, а не только с пометкой «(ПТО)».
create or replace function public.searches_set_ai_research()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.ai_research := new.niche ~* '(\(пто\)|строит|застрой|подряд|монтаж|металлоконструк|фасад|проектир|технадзор|инженерн)';
  return new;
end;
$$;

update public.searches
set ai_research = true
where not ai_research
  and niche ~* '(\(пто\)|строит|застрой|подряд|монтаж|металлоконструк|фасад|проектир|технадзор|инженерн)';
