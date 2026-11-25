-- Свежесть обогащения из Instagram отдельно от сайта (enriched_at): поиск без Instagram не должен
-- помечать организацию как «уже проверенную в Instagram».
alter table public.businesses add column if not exists instagram_enriched_at timestamptz;
