-- Умный поиск: клиент пишет, кого ищет и что предлагает; ИИ оценивает компании под ЕГО предложение.
alter table public.searches
  add column if not exists offer text check (offer is null or char_length(offer) <= 600),
  add column if not exists ai_queries jsonb;

-- Оценка под предложение конкретного клиента хранится в его лиде, а не в общей карточке компании.
alter table public.leads
  add column if not exists ai_score smallint check (ai_score between 0 and 10),
  add column if not exists ai_summary jsonb,
  add column if not exists ai_hook text,
  add column if not exists ai_researched_at timestamptz,
  add column if not exists ai_error text;

create index if not exists leads_ai_pending_idx on public.leads (created_at) where ai_researched_at is null;

-- ИИ-оценка включается сама для умного поиска (есть предложение) и для ниш ПТО/ручного учёта.
create or replace function public.searches_set_ai_research()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.ai_research := (new.offer is not null and btrim(new.offer) <> '')
    or new.niche ~* '(\(пто\)|\(ручной учёт\)|строит|застрой|подряд|монтаж|металлоконструк|фасад|проектир|технадзор|инженерн)';
  return new;
end;
$$;

-- В кабинете показываем оценку лида, а если её нет — общую оценку компании (старые поиски ПТО).
create or replace view public.my_leads with (security_invoker = true) as
select
  l.id as lead_id, l.owner_id, l.search_id, l.status as lead_status, l.notes, l.created_at,
  b.id as business_id, b.name, b.category, b.address, b.city, b.country, b.phone, b.phone_is_mobile,
  b.email, b.website, b.instagram, b.instagram_followers, b.rating, b.reviews_count, b.sources,
  coalesce(l.ai_score, b.ai_score) as ai_score,
  coalesce(l.ai_summary, b.ai_summary) as ai_summary,
  coalesce(l.ai_hook, b.ai_hook) as ai_hook,
  coalesce(l.ai_researched_at, b.ai_researched_at) as ai_researched_at
from public.leads l
join public.businesses b on b.id = l.business_id;

revoke all on public.my_leads from anon, authenticated;
grant select on public.my_leads to authenticated;
grant all on public.my_leads to service_role;

-- Очередь оценки лидов умного поиска (с предложением клиента).
create or replace function public.ai_lead_research_queue(p_limit int)
returns table (
  lead_id uuid, offer text,
  id uuid, name text, category text, city text, website text, instagram text,
  instagram_followers int, rating numeric, reviews_count int, source_urls jsonb
)
language sql
stable
security definer
set search_path = public
as $$
  select l.id, s.offer,
         b.id, b.name, b.category, b.city, b.website, b.instagram,
         b.instagram_followers, b.rating, b.reviews_count, b.source_urls
  from public.leads l
  join public.searches s on s.id = l.search_id
  join public.businesses b on b.id = l.business_id
  where l.ai_researched_at is null
    and s.ai_research
    and s.offer is not null and btrim(s.offer) <> ''
  order by l.created_at
  limit least(greatest(p_limit, 1), 50);
$$;

revoke all on function public.ai_lead_research_queue(int) from public, anon, authenticated;
grant execute on function public.ai_lead_research_queue(int) to service_role;

-- Старая очередь не должна брать компании умного поиска (их оценивает очередь лидов).
create or replace function public.ai_research_queue(p_limit int)
returns setof public.businesses
language sql
stable
security definer
set search_path = public
as $$
  select b.*
  from public.businesses b
  where b.ai_researched_at is null
    and exists (
      select 1 from public.leads l
      join public.searches s on s.id = l.search_id
      where l.business_id = b.id and s.ai_research and (s.offer is null or btrim(s.offer) = '')
    )
  order by b.scraped_at desc
  limit least(greatest(p_limit, 1), 50);
$$;

-- Клиент может указать своё предложение при создании поиска.
grant insert (offer) on public.searches to authenticated;
