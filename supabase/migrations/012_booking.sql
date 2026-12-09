-- Public booking + intake, approved horses, calendar ignore list.
-- Run after 011. Safe to re-run.

-- Riders: approved horses, date of birth (from intake).
alter table public.clients add column if not exists approved_horse_ids uuid[] not null default '{}';
alter table public.clients add column if not exists date_of_birth date;

-- Calendar: titles to skip, weekly availability, lesson length.
alter table public.settings add column if not exists calendar_ignore_patterns text[] not null default '{buffer}';
alter table public.settings add column if not exists availability jsonb not null default '[]'::jsonb;  -- [{dow:1..7, start:"09:00", end:"17:00"}]
alter table public.settings add column if not exists slot_minutes integer not null default 60;
alter table public.settings add column if not exists booking_lead_hours integer not null default 24;

create table if not exists public.booking_requests (
  id uuid primary key default gen_random_uuid(),
  client_id uuid references public.clients(id) on delete set null,
  waiver_id uuid references public.waivers(id) on delete set null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'requested' check (status in ('requested','confirmed','declined')),
  notes text,
  created_at timestamptz default now(), updated_at timestamptz, updated_by uuid
);
create index if not exists booking_requests_status_idx on public.booking_requests (status, starts_at);
alter table public.booking_requests enable row level security;
drop policy if exists "staff full access" on public.booking_requests;
create policy "staff full access" on public.booking_requests for all to authenticated using (true) with check (true);
do $$ begin execute 'alter publication supabase_realtime add table public.booking_requests'; exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------
-- Public: open slots (times only, nothing about existing events).
-- ---------------------------------------------------------------
create or replace function public.get_open_slots(p_from date, p_to date)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql security definer set search_path = public stable as $$
declare
  s record;
  avail jsonb;
  slot_min int;
  lead_h int;
  d date;
  a jsonb;
  t timestamptz;
  t_end timestamptz;
  tz text := 'America/Chicago';
begin
  select availability, slot_minutes, booking_lead_hours into avail, slot_min, lead_h from public.settings where id = 1;
  if avail is null or jsonb_array_length(avail) = 0 then return; end if;
  if p_to > p_from + 60 then p_to := p_from + 60; end if;
  d := greatest(p_from, current_date);
  while d <= p_to loop
    for a in select * from jsonb_array_elements(avail) loop
      if (a->>'dow')::int = extract(isodow from d) then
        t := (d::text || ' ' || (a->>'start'))::timestamp at time zone tz;
        t_end := (d::text || ' ' || (a->>'end'))::timestamp at time zone tz;
        while t + make_interval(mins => slot_min) <= t_end loop
          if t >= now() + make_interval(hours => lead_h)
             and not exists (select 1 from public.calendar_events e where e.starts_at < t + make_interval(mins => slot_min) and coalesce(e.ends_at, e.starts_at + interval '1 hour') > t)
             and not exists (select 1 from public.booking_requests b where b.status <> 'declined' and b.starts_at < t + make_interval(mins => slot_min) and b.ends_at > t)
          then
            starts_at := t; ends_at := t + make_interval(mins => slot_min); return next;
          end if;
          t := t + make_interval(mins => slot_min);
        end loop;
      end if;
    end loop;
    d := d + 1;
  end loop;
end $$;

-- ---------------------------------------------------------------
-- Public: create rider + booking request + waiver; returns the waiver signing token.
-- ---------------------------------------------------------------
create or replace function public.create_booking(
  p_full_name text, p_email text, p_phone text, p_dob date, p_guardian text,
  p_starts_at timestamptz, p_notes text
) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare
  slot_min int; cid uuid; wid uuid; tpl record; tok text;
begin
  if coalesce(trim(p_full_name), '') = '' or p_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Name and a valid email are required.'; end if;
  if p_starts_at is null then raise exception 'Pick a time.'; end if;
  select slot_minutes into slot_min from public.settings where id = 1;
  -- Slot must still be open.
  if not exists (select 1 from public.get_open_slots((p_starts_at at time zone 'America/Chicago')::date, (p_starts_at at time zone 'America/Chicago')::date) s where s.starts_at = p_starts_at) then
    raise exception 'That time was just taken. Please pick another.';
  end if;
  -- Reuse an existing rider with the same email.
  select id into cid from public.clients where lower(email) = lower(trim(p_email)) limit 1;
  if cid is null then
    insert into public.clients (full_name, email, phone, date_of_birth, guardian_name, rider_level)
    values (trim(p_full_name), lower(trim(p_email)), nullif(trim(p_phone), ''), p_dob, nullif(trim(p_guardian), ''), 'beginner')
    returning id into cid;
  else
    update public.clients set phone = coalesce(nullif(trim(p_phone), ''), phone), date_of_birth = coalesce(p_dob, date_of_birth), guardian_name = coalesce(nullif(trim(p_guardian), ''), guardian_name) where id = cid;
  end if;
  -- Waiver (skip if a current signed one exists).
  if not exists (select 1 from public.waivers w where w.client_id = cid and w.status = 'signed' and (w.expires_on is null or w.expires_on >= current_date)) then
    select t.* into tpl from public.waiver_templates t
      where t.id = (select default_waiver_template_id from public.settings where id = 1) or (t.active and t.waiver_type = 'liability')
      order by (t.id = (select default_waiver_template_id from public.settings where id = 1)) desc limit 1;
    if tpl.id is not null then
      tok := encode(extensions.gen_random_bytes(32), 'hex');
      insert into public.waivers (title, client_id, template_id, waiver_type, status, signer_email, body_snapshot, sign_token, token_expires_at, sent_at)
      values (tpl.name || ' — ' || trim(p_full_name), cid, tpl.id, tpl.waiver_type, 'sent', lower(trim(p_email)), tpl.body, tok, now() + interval '14 days', now())
      returning id into wid;
    end if;
  end if;
  insert into public.booking_requests (client_id, waiver_id, starts_at, ends_at, notes)
  values (cid, wid, p_starts_at, p_starts_at + make_interval(mins => slot_min), nullif(trim(p_notes), ''));
  return coalesce(tok, '');
end $$;

revoke all on function public.get_open_slots(date, date) from public;
revoke all on function public.create_booking(text, text, text, date, text, timestamptz, text) from public;
grant execute on function public.get_open_slots(date, date) to anon, authenticated;
grant execute on function public.create_booking(text, text, text, date, text, timestamptz, text) to anon, authenticated;
