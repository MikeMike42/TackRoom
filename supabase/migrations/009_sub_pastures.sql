-- Pastures inside an area: a sub-area with parent_id set. Horses can be placed in either.
alter table public.pasture_areas add column if not exists parent_id uuid references public.pasture_areas(id) on delete cascade;
alter table public.pasture_areas add column if not exists sort_order integer not null default 0;
create index if not exists pasture_areas_parent_idx on public.pasture_areas (parent_id, sort_order);
