-- Contracts: templates with fields, e-signature, and a paired waiver signed in the same session.
-- Run after 010. Safe to re-run.

create table if not exists public.contract_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contract_type text not null default 'lesson_package' check (contract_type in ('lesson_package','horse_lease')),
  body text not null default '',
  active boolean not null default true,
  created_at timestamptz, created_by uuid, updated_at timestamptz, updated_by uuid
);
drop trigger if exists audit_contract_templates on public.contract_templates;
create trigger audit_contract_templates before insert or update on public.contract_templates for each row execute function public.set_audit_columns();
alter table public.contract_templates enable row level security;
drop policy if exists "staff full access" on public.contract_templates;
create policy "staff full access" on public.contract_templates for all to authenticated using (true) with check (true);
do $$ begin execute 'alter publication supabase_realtime add table public.contract_templates'; exception when duplicate_object then null; end $$;

alter table public.contracts
  add column if not exists template_id uuid references public.contract_templates(id) on delete set null,
  add column if not exists waiver_id uuid references public.waivers(id) on delete set null,
  add column if not exists signer_email text,
  add column if not exists body_snapshot text,
  add column if not exists sign_token text unique,
  add column if not exists token_expires_at timestamptz,
  add column if not exists sent_at timestamptz,
  add column if not exists signed_at timestamptz,
  add column if not exists signer_name text,
  add column if not exists signature_path text,
  add column if not exists signer_user_agent text,
  add column if not exists consent_text text;
create index if not exists contracts_sign_token_idx on public.contracts (sign_token) where sign_token is not null;

-- Status is now derived by the app; make the column tolerant.
alter table public.contracts alter column status set default 'draft';

-- Which waiver template goes out with a contract.
alter table public.settings add column if not exists default_waiver_template_id uuid references public.waiver_templates(id) on delete set null;
alter table public.settings add column if not exists business_name text;

-- ---------------------------------------------------------------
-- Public signing: one function for both kinds, keyed on the token.
-- ---------------------------------------------------------------
create or replace function public.get_document_for_signing(p_token text)
returns table (
  kind text, title text, body text, rider_name text,
  requires_guardian_for_minors boolean, signed boolean, expired boolean, next_token text
)
language plpgsql security definer set search_path = public stable as $$
begin
  if length(coalesce(p_token, '')) < 32 then return; end if;
  -- Contract?
  return query
    select 'contract'::text, c.title, coalesce(c.body_snapshot, ''), cl.full_name, false,
           c.signed_at is not null,
           (c.token_expires_at is not null and c.token_expires_at < now()),
           (select w.sign_token from public.waivers w where w.id = c.waiver_id and w.signed_at is null)
    from public.contracts c left join public.clients cl on cl.id = c.client_id
    where c.sign_token = p_token limit 1;
  if found then return; end if;
  -- Waiver
  return query
    select 'waiver'::text, w.title, coalesce(w.body_snapshot, t.body, ''), cl.full_name,
           coalesce(t.requires_guardian_for_minors, true),
           w.signed_at is not null,
           (w.token_expires_at is not null and w.token_expires_at < now()),
           null::text
    from public.waivers w
    left join public.waiver_templates t on t.id = w.template_id
    left join public.clients cl on cl.id = w.client_id
    where w.sign_token = p_token limit 1;
end $$;

create or replace function public.submit_document_signature(
  p_token text, p_signer_name text, p_is_minor boolean, p_guardian_name text,
  p_signature_path text, p_guardian_signature_path text, p_user_agent text, p_consent_text text
) returns text   -- returns the next token to sign (waiver after contract), or '' when done, or null on failure
language plpgsql security definer set search_path = public as $$
declare
  c public.contracts%rowtype;
  nxt text;
begin
  if length(coalesce(p_token, '')) < 32 then return null; end if;
  select * into c from public.contracts where sign_token = p_token for update;
  if found then
    if c.signed_at is not null then return null; end if;
    if c.token_expires_at is not null and c.token_expires_at < now() then return null; end if;
    if coalesce(trim(p_signer_name), '') = '' or coalesce(p_signature_path, '') = '' then
      raise exception 'A name and signature are required.';
    end if;
    update public.contracts set
      status = 'signed', signed_at = now(), signer_name = trim(p_signer_name),
      signature_path = p_signature_path, signer_user_agent = left(p_user_agent, 500),
      consent_text = p_consent_text, sign_token = null, updated_at = now()
    where id = c.id;
    select w.sign_token into nxt from public.waivers w where w.id = c.waiver_id and w.signed_at is null;
    return coalesce(nxt, '');
  end if;
  -- Otherwise a waiver: reuse the existing routine.
  if public.submit_waiver_signature(p_token, p_signer_name, p_is_minor, p_guardian_name, p_signature_path, p_guardian_signature_path, p_user_agent, p_consent_text) then
    return '';
  end if;
  return null;
end $$;

revoke all on function public.get_document_for_signing(text) from public;
revoke all on function public.submit_document_signature(text, text, boolean, text, text, text, text, text) from public;
grant execute on function public.get_document_for_signing(text) to anon, authenticated;
grant execute on function public.submit_document_signature(text, text, boolean, text, text, text, text, text) to anon, authenticated;

-- Signature uploads: allow contract tokens too.
drop policy if exists "signer upload signature" on storage.objects;
create policy "signer upload signature" on storage.objects
  for insert to anon
  with check (
    bucket_id = 'documents'
    and (storage.foldername(name))[1] = 'signatures'
    and (
      exists (select 1 from public.waivers w where w.sign_token = (storage.foldername(name))[2] and w.signed_at is null and (w.token_expires_at is null or w.token_expires_at > now()))
      or exists (select 1 from public.contracts c where c.sign_token = (storage.foldername(name))[2] and c.signed_at is null and (c.token_expires_at is null or c.token_expires_at > now()))
    )
  );
