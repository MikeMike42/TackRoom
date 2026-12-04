-- Payments: what a rider has actually paid against a contract.
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  paid_on date not null default current_date,
  amount numeric(10,2) not null check (amount > 0),
  method text check (method in ('cash','check','venmo','zelle','card','other')),
  notes text,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
create index if not exists payments_contract_idx on public.payments (contract_id, paid_on desc);
create index if not exists payments_client_idx on public.payments (client_id);

drop trigger if exists audit_payments on public.payments;
create trigger audit_payments before insert or update on public.payments
  for each row execute function public.set_audit_columns();
alter table public.payments enable row level security;
drop policy if exists "staff full access" on public.payments;
create policy "staff full access" on public.payments for all to authenticated using (true) with check (true);
do $$ begin
  execute 'alter publication supabase_realtime add table public.payments';
exception when duplicate_object then null; end $$;
