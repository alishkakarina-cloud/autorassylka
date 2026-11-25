-- Кэш поиска помнит, сколько мест просили собрать: маленький прошлый сбор не должен
-- обрезать следующий, более крупный поиск той же ниши и города.
alter table public.search_cache add column if not exists collect_limit int not null default 0;
