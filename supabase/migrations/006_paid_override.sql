-- Optional manual "amount paid" on a contract. When set, it replaces the sum of recorded payments.
alter table public.contracts add column if not exists paid_override numeric(10,2);
