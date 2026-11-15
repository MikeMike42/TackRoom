-- Lessons inside packages, per-contract progress, calendar sync, offering order.
-- Run after 002_esign.sql. Safe to re-run.

-- ---------------------------------------------------------------
-- 1. Offerings keep the order she gives them
-- ---------------------------------------------------------------
alter table public.offerings add column if not exists sort_order integer;
with ranked as (
  select id, row_number() over (order by created_at nulls last, name) as rn
  from public.offerings where sort_order is null
)
update public.offerings o set sort_order = (select coalesce(max(sort_order), 0) from public.offerings) + r.rn
from ranked r where r.id = o.id;
alter table public.offerings alter column sort_order set default 0;

-- New offerings land at the bottom.
create or replace function public.offerings_default_sort()
returns trigger language plpgsql as $$
begin
  if new.sort_order is null or new.sort_order = 0 then
    select coalesce(max(sort_order), 0) + 1 into new.sort_order from public.offerings;
  end if;
  return new;
end $$;
drop trigger if exists offerings_sort on public.offerings;
create trigger offerings_sort before insert on public.offerings
  for each row execute function public.offerings_default_sort();

-- ---------------------------------------------------------------
-- 2. Lessons: the named sessions that make up a package
-- ---------------------------------------------------------------
create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  offering_id uuid not null references public.offerings(id) on delete cascade,
  sort_order integer not null default 0,
  name text not null,
  description text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
create index if not exists lessons_offering_idx on public.lessons (offering_id, sort_order);

-- ---------------------------------------------------------------
-- 3. Lesson completions: which lesson a rider did, on which contract, when
-- ---------------------------------------------------------------
create table if not exists public.lesson_completions (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  lesson_id uuid references public.lessons(id) on delete set null,
  calendar_event_id uuid,                 -- set below once calendar_events exists
  completed_on date not null default current_date,
  notes text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
create index if not exists completions_contract_idx on public.lesson_completions (contract_id);

-- ---------------------------------------------------------------
-- 4. Calendar: settings + synced events
-- ---------------------------------------------------------------
create table if not exists public.settings (
  id integer primary key default 1 check (id = 1),   -- single row
  calendar_ical_url text,
  calendar_last_synced_at timestamptz,
  calendar_last_error text,
  updated_at timestamptz, updated_by uuid
);
insert into public.settings (id) values (1) on conflict do nothing;

-- Riders can be matched by other names that appear in calendar titles.
alter table public.clients add column if not exists calendar_aliases text[] not null default '{}';

create table if not exists public.calendar_events (
  id uuid primary key default gen_random_uuid(),
  uid text not null unique,               -- iCal UID + recurrence instance
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  location text,
  client_id uuid references public.clients(id) on delete set null,
  matched_how text check (matched_how in ('name','alias','manual')),
  status text not null default 'pending' check (status in ('pending','logged','skipped')),
  created_at timestamptz, updated_at timestamptz
);
create index if not exists calendar_events_starts_idx on public.calendar_events (starts_at desc);
create index if not exists calendar_events_client_idx on public.calendar_events (client_id, starts_at desc);

alter table public.lesson_completions
  drop constraint if exists lesson_completions_calendar_event_id_fkey,
  add constraint lesson_completions_calendar_event_id_fkey
    foreign key (calendar_event_id) references public.calendar_events(id) on delete set null;

-- ---------------------------------------------------------------
-- Audit, RLS, realtime for the new tables
-- ---------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['lessons','lesson_completions'] loop
    execute format('drop trigger if exists audit_%1$s on public.%1$s', t);
    execute format('create trigger audit_%1$s before insert or update on public.%1$s for each row execute function public.set_audit_columns()', t);
  end loop;
  foreach t in array array['lessons','lesson_completions','settings','calendar_events'] loop
    execute format('alter table public.%1$s enable row level security', t);
    execute format('drop policy if exists "staff full access" on public.%1$s', t);
    execute format('create policy "staff full access" on public.%1$s for all to authenticated using (true) with check (true)', t);
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- Re-match pending events after a rider's name or aliases change.
create or replace function public.rematch_calendar_events()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.calendar_events e
     set client_id = new.id,
         matched_how = case when lower(e.title) like '%' || lower(new.full_name) || '%' then 'name' else 'alias' end,
         updated_at = now()
   where e.client_id is null
     and (lower(e.title) like '%' || lower(new.full_name) || '%'
          or exists (select 1 from unnest(new.calendar_aliases) a where a <> '' and lower(e.title) like '%' || lower(a) || '%'));
  return new;
end $$;
drop trigger if exists clients_rematch on public.clients;
create trigger clients_rematch after insert or update of full_name, calendar_aliases on public.clients
  for each row execute function public.rematch_calendar_events();
