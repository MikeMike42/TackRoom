-- Free-form lesson plans: each package remembers its own column names (from the
-- spreadsheet header row); each lesson stores its cells as JSON.
alter table public.offerings add column if not exists lesson_columns text[] not null default '{}';
alter table public.lessons add column if not exists extra jsonb not null default '{}'::jsonb;

-- Carry over anything entered under the old fixed Concepts / Notes fields.
update public.lessons
   set extra = extra
             || case when concepts    is not null and concepts    <> '' then jsonb_build_object('Concepts', concepts) else '{}'::jsonb end
             || case when description is not null and description <> '' then jsonb_build_object('Notes', description) else '{}'::jsonb end
 where (concepts is not null and concepts <> '') or (description is not null and description <> '');

update public.offerings o
   set lesson_columns = array['Concepts','Notes']
 where cardinality(lesson_columns) = 0
   and exists (select 1 from public.lessons l where l.offering_id = o.id and l.extra <> '{}'::jsonb);
