-- Pasture map: areas on a canvas, and where each horse is on any date.
-- Run after 007. Safe to re-run.

create table if not exists public.pasture_areas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  color text not null default 'green' check (color in ('green','blue','amber','rose','violet','slate')),
  x integer not null default 20,
  y integer not null default 20,
  w integer not null default 320,
  h integer not null default 220,
  notes text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);

-- Effective-dated placements: a horse is in `area_id` from `effective_from`
-- until its next placement. area_id null = unassigned.
create table if not exists public.horse_placements (
  id uuid primary key default gen_random_uuid(),
  horse_id uuid not null references public.horses(id) on delete cascade,
  area_id uuid references public.pasture_areas(id) on delete set null,
  effective_from date not null,
  note text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid,
  unique (horse_id, effective_from)
);
create index if not exists horse_placements_horse_idx on public.horse_placements (horse_id, effective_from desc);
create index if not exists horse_placements_date_idx on public.horse_placements (effective_from);

-- Horses that are attached travel together.
create table if not exists public.horse_links (
  id uuid primary key default gen_random_uuid(),
  horse_a uuid not null references public.horses(id) on delete cascade,
  horse_b uuid not null references public.horses(id) on delete cascade,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid,
  check (horse_a <> horse_b),
  unique (horse_a, horse_b)
);

alter table public.horses add column if not exists conditions text;

do $$
declare t text;
begin
  foreach t in array array['pasture_areas','horse_placements','horse_links'] loop
    execute format('drop trigger if exists audit_%1$s on public.%1$s', t);
    execute format('create trigger audit_%1$s before insert or update on public.%1$s for each row execute function public.set_audit_columns()', t);
    execute format('alter table public.%1$s enable row level security', t);
    execute format('drop policy if exists "staff full access" on public.%1$s', t);
    execute format('create policy "staff full access" on public.%1$s for all to authenticated using (true) with check (true)', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
