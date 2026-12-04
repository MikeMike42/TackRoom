-- Horse care & medical log, providers, and condition checklist.
-- Run after 009. Safe to re-run.

-- Who does the work: farriers, vets, and "me".
create table if not exists public.care_providers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('farrier','vet','other')),
  practice text,
  phone text,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);

insert into public.care_providers (name, kind, practice, sort_order)
select * from (values
  ('Aaron', 'farrier', null, 1),
  ('Dr Amy', 'vet', 'Elite Equine', 1),
  ('Outlaw Equine', 'vet', null, 2),
  ('Ark Veterinary', 'vet', 'Stephenville', 3)
) as v(name, kind, practice, sort_order)
where not exists (select 1 from public.care_providers);

-- One row per thing done to a horse.
create table if not exists public.horse_care (
  id uuid primary key default gen_random_uuid(),
  horse_id uuid not null references public.horses(id) on delete cascade,
  kind text not null check (kind in ('deworming','farrier','vet','vaccination','dental','other')),
  done_on date not null default current_date,
  provider_id uuid references public.care_providers(id) on delete set null,
  done_by_me boolean not null default false,
  provider_other text,
  product text,                  -- dewormer name, vaccine, etc.
  cost numeric(10,2),
  notes text,
  attachments jsonb not null default '[]'::jsonb,   -- [{path, name, size, type}]
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
create index if not exists horse_care_horse_idx on public.horse_care (horse_id, done_on desc);
create index if not exists horse_care_kind_idx on public.horse_care (kind, done_on desc);

-- Condition checklist items, managed on the pasture map page.
create table if not exists public.condition_items (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  sort_order integer not null default 0,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
alter table public.horses add column if not exists condition_ids uuid[] not null default '{}';

do $$
declare t text;
begin
  foreach t in array array['care_providers','horse_care','condition_items'] loop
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

-- Storage: allow any file type for care attachments (invoices are often PDF, photos, sometimes .docx).
update storage.buckets set allowed_mime_types = null where id = 'documents';
