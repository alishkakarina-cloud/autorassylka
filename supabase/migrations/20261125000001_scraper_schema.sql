-- Часть 2: справочник организаций, поиски, лиды клиентов, кэш поисков

create table public.businesses (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text,
  address text,
  city text,
  country text not null,                       -- ISO2
  lat double precision,
  lng double precision,
  phone text,                                  -- E.164
  phone_is_mobile boolean not null default false,
  email text,
  website text,
  website_domain text,
  instagram text,                              -- username без @
  instagram_followers int,
  rating numeric(2,1),
  reviews_count int,
  sources text[] not null default '{}',        -- google, 2gis, instagram, website
  google_place_id text unique,
  dgis_id text unique,
  source_urls jsonb not null default '{}',
  scraped_at timestamptz not null default now(),
  enriched_at timestamptz
);
create index businesses_country_city_idx on public.businesses (country, city);
create index businesses_phone_idx on public.businesses (phone);
create index businesses_website_domain_idx on public.businesses (website_domain);

create table public.searches (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  niche text not null check (char_length(niche) between 2 and 100),
  country text not null check (char_length(country) = 2),
  city text not null check (char_length(city) between 1 and 100),
  sources text[] not null
    check (sources <@ array['google','2gis','instagram'] and cardinality(sources) > 0 and sources && array['google','2gis']),
  filters jsonb not null default '{}',
  max_leads int not null check (max_leads between 1 and 1000),
  status text not null default 'queued' check (status in ('queued','running','done','failed','cancelled')),
  cancel_requested boolean not null default false,
  found_count int not null default 0,
  added_count int not null default 0,
  note text,
  error text,
  created_at timestamptz default now(),
  started_at timestamptz,
  finished_at timestamptz,
  claimed_at timestamptz
);
create index searches_owner_idx on public.searches (owner_id);
create index searches_status_idx on public.searches (status);

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles on delete cascade,
  business_id uuid not null references public.businesses on delete cascade,
  search_id uuid references public.searches on delete set null,
  status text not null default 'new',
  notes text,
  created_at timestamptz default now(),
  unique (owner_id, business_id)
);
create index leads_owner_created_idx on public.leads (owner_id, created_at);
create index leads_business_idx on public.leads (business_id);
create index leads_search_idx on public.leads (search_id);

create table public.search_cache (
  id uuid primary key default gen_random_uuid(),
  country text,
  city_norm text,
  niche_norm text,
  source text,
  business_ids uuid[] not null,
  scraped_at timestamptz not null default now(),
  unique (country, city_norm, niche_norm, source)
);

alter table public.businesses enable row level security;
alter table public.searches enable row level security;
alter table public.leads enable row level security;
alter table public.search_cache enable row level security;

revoke all on table public.businesses, public.searches, public.leads, public.search_cache from anon, authenticated;

grant select on public.searches to authenticated;
grant insert (owner_id, niche, country, city, sources, filters, max_leads) on public.searches to authenticated;
grant select on public.leads to authenticated;
grant select on public.businesses to authenticated;
grant all on public.businesses, public.searches, public.leads, public.search_cache to service_role;

create policy "searches_select_own_or_admin" on public.searches
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

create policy "searches_insert_own_with_access" on public.searches
  for insert to authenticated
  with check (owner_id = auth.uid() and public.has_access());

create policy "leads_select_own_or_admin" on public.leads
  for select to authenticated
  using (owner_id = auth.uid() or public.is_admin());

-- Через security definer функцию, чтобы не было рекурсии политик между leads и businesses
create or replace function public.has_lead_for_business(p_business uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.leads where owner_id = auth.uid() and business_id = p_business);
$$;
revoke execute on function public.has_lead_for_business(uuid) from public, anon;
grant execute on function public.has_lead_for_business(uuid) to authenticated, service_role;

create policy "businesses_select_via_lead_or_admin" on public.businesses
  for select to authenticated
  using (public.is_admin() or public.has_lead_for_business(id));

create or replace view public.my_leads with (security_invoker = true) as
select
  l.id as lead_id, l.owner_id, l.search_id, l.status as lead_status, l.notes, l.created_at,
  b.id as business_id, b.name, b.category, b.address, b.city, b.country, b.phone, b.phone_is_mobile,
  b.email, b.website, b.instagram, b.instagram_followers, b.rating, b.reviews_count, b.sources
from public.leads l
join public.businesses b on b.id = l.business_id;

revoke all on public.my_leads from anon, authenticated;
grant select on public.my_leads to authenticated;
grant all on public.my_leads to service_role;

create or replace function public.lead_quota_left(p_owner uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select case
    when auth.role() = 'authenticated' and p_owner is distinct from auth.uid() and not public.is_admin() then 0
    else greatest(0,
      coalesce((select max_leads_month from public.profiles where id = p_owner), 0)
      - (select count(*) from public.leads
         where owner_id = p_owner
           and created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc')::int)
  end;
$$;
revoke execute on function public.lead_quota_left(uuid) from public, anon;
grant execute on function public.lead_quota_left(uuid) to authenticated, service_role;
