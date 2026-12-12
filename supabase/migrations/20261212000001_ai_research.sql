-- ИИ-изучение компаний: досье, оценка 0–10 по ручной работе ПТО, личная первая фраза.

alter table public.businesses
  add column if not exists ai_researched_at timestamptz,
  add column if not exists ai_score smallint check (ai_score between 0 and 10),
  add column if not exists ai_summary jsonb,
  add column if not exists ai_hook text,
  add column if not exists ai_error text;

create index if not exists businesses_ai_pending_idx
  on public.businesses (id) where ai_researched_at is null;

alter table public.searches
  add column if not exists ai_research boolean not null default false;

-- Уже собранные ниши ПТО — тоже изучаем.
update public.searches set ai_research = true where niche ilike '%(ПТО)%' and ai_research = false;

create or replace view public.my_leads with (security_invoker = true) as
select
  l.id as lead_id, l.owner_id, l.search_id, l.status as lead_status, l.notes, l.created_at,
  b.id as business_id, b.name, b.category, b.address, b.city, b.country, b.phone, b.phone_is_mobile,
  b.email, b.website, b.instagram, b.instagram_followers, b.rating, b.reviews_count, b.sources,
  b.ai_score, b.ai_summary, b.ai_hook, b.ai_researched_at
from public.leads l
join public.businesses b on b.id = l.business_id;

revoke all on public.my_leads from anon, authenticated;
grant select on public.my_leads to authenticated;
grant all on public.my_leads to service_role;
