-- Pay tracking, lesson counting (intros, no-shows, horse used), other work.
-- Run after 012. Safe to re-run.

-- Pay settings
alter table public.settings add column if not exists hourly_rate numeric(8,2) not null default 18;
alter table public.settings add column if not exists planned_days_per_week integer not null default 3;
alter table public.settings add column if not exists planned_hours_per_day numeric(4,1) not null default 7;
alter table public.settings add column if not exists pay_period_start date not null default date '2026-12-07';   -- a Monday that begins a pay period

-- Lessons can be intros (no contract) or other sessions; record the horse and length.
alter table public.lesson_completions alter column contract_id drop not null;
alter table public.lesson_completions add column if not exists kind text not null default 'package' check (kind in ('package','intro','other'));
alter table public.lesson_completions add column if not exists horse_id uuid references public.horses(id) on delete set null;
alter table public.lesson_completions add column if not exists minutes integer;

-- Calendar events can be marked no-show.
alter table public.calendar_events drop constraint if exists calendar_events_status_check;
alter table public.calendar_events add constraint calendar_events_status_check check (status in ('pending','logged','skipped','no_show'));

-- Other paid work (chores, fence repair, hauling...).
create table if not exists public.work_entries (
  id uuid primary key default gen_random_uuid(),
  worked_on date not null default current_date,
  hours numeric(5,2) not null check (hours > 0),
  note text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
create index if not exists work_entries_date_idx on public.work_entries (worked_on desc);
drop trigger if exists audit_work_entries on public.work_entries;
create trigger audit_work_entries before insert or update on public.work_entries for each row execute function public.set_audit_columns();
alter table public.work_entries enable row level security;
drop policy if exists "staff full access" on public.work_entries;
create policy "staff full access" on public.work_entries for all to authenticated using (true) with check (true);
do $$ begin execute 'alter publication supabase_realtime add table public.work_entries'; exception when duplicate_object then null; end $$;
