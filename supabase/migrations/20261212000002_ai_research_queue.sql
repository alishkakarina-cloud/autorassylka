-- Очередь ИИ-изучения: неизученные компании, у которых есть лид из поиска с ai_research.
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
      where l.business_id = b.id and s.ai_research
    )
  order by b.scraped_at desc
  limit least(greatest(p_limit, 1), 50);
$$;

revoke all on function public.ai_research_queue(int) from public, anon, authenticated;
grant execute on function public.ai_research_queue(int) to service_role;
