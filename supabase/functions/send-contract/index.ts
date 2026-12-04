// Supabase Edge Function: send-contract
// Fills the contract template with the contract's details, mints a signing
// token, pairs a liability waiver when the rider has no current one, and
// emails ONE link. The rider signs the contract, then the waiver.
//
// Same secrets as send-waiver: RESEND_API_KEY, FROM_EMAIL, APP_URL, BUSINESS_NAME.

import { createClient } from 'npm:@supabase/supabase-js@2.49.4'

const TOKEN_DAYS = 14
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const asCaller = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } })
  const { data: { user } } = await asCaller.auth.getUser()
  if (!user) return json({ error: 'Not signed in.' }, 401)

  let body: { contract_id?: string; email?: string; message?: string }
  try { body = await req.json() } catch { return json({ error: 'Bad request body.' }, 400) }
  const { contract_id, email, message } = body
  if (!contract_id || !email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'A contract id and a valid email are required.' }, 400)

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: c } = await admin.from('contracts')
    .select('*, contract_templates(body, name), clients(full_name, email), offerings(name, lessons_included, duration_minutes, price), horses(name)')
    .eq('id', contract_id).single()
  if (!c) return json({ error: 'Contract not found.' }, 404)
  if (c.signed_at) return json({ error: 'This contract is already signed.' }, 409)
  const tpl = (c as any).contract_templates as { body: string; name: string } | null
  if (!tpl?.body?.trim()) return json({ error: 'Pick a contract template with text before sending.' }, 400)

  const { data: settings } = await admin.from('settings').select('business_name, default_waiver_template_id').eq('id', 1).maybeSingle()
  const business = settings?.business_name || Deno.env.get('BUSINESS_NAME') || 'the barn'
  const client = (c as any).clients as { full_name: string; email: string | null } | null
  const offering = (c as any).offerings as { name: string; lessons_included: number | null; duration_minutes: number | null; price: number | null } | null
  const horse = (c as any).horses as { name: string } | null

  // 1. Fill the template.
  const money = (v: unknown) => (v === null || v === undefined ? '' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(v)))
  const date = (v: unknown) => (v ? new Date(String(v) + 'T00:00:00').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '')
  const fields: Record<string, string> = {
    client: client?.full_name ?? '', client_email: email, package: offering?.name ?? '', horse: horse?.name ?? '',
    lessons: offering?.lessons_included != null ? String(offering.lessons_included) : '', lesson_length: offering?.duration_minutes != null ? `${offering.duration_minutes} minutes` : '',
    amount: money(c.amount), start: date(c.start_date), end: date(c.end_date),
    billing: c.billing === 'monthly' ? 'monthly' : c.billing === 'per_lesson' ? 'per lesson' : 'one-time',
    terms: c.terms ?? '', business, today: new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }), title: c.title,
  }
  const filled = tpl.body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (_m: string, k: string) => fields[k.toLowerCase()] ?? '')

  // 2. Pair a waiver if the rider has no current signed one.
  let waiverId: string | null = c.waiver_id ?? null
  let waiverToken: string | null = null
  const today = new Date().toISOString().slice(0, 10)
  const { data: current } = await admin.from('waivers').select('id').eq('client_id', c.client_id).eq('status', 'signed').or(`expires_on.is.null,expires_on.gte.${today}`).limit(1)
  if (!current?.length) {
    let tplId = settings?.default_waiver_template_id as string | null
    if (!tplId) {
      const { data: t } = await admin.from('waiver_templates').select('id').eq('active', true).eq('waiver_type', 'liability').limit(1)
      tplId = t?.[0]?.id ?? null
    }
    if (tplId) {
      const { data: wt } = await admin.from('waiver_templates').select('body, name, waiver_type').eq('id', tplId).single()
      waiverToken = randomToken()
      const existing = waiverId ? await admin.from('waivers').select('id, signed_at').eq('id', waiverId).maybeSingle() : null
      if (existing?.data && !existing.data.signed_at) {
        await admin.from('waivers').update({ sign_token: waiverToken, token_expires_at: expiresAt(), sent_at: new Date().toISOString(), signer_email: email, status: 'sent', body_snapshot: wt?.body ?? '' }).eq('id', waiverId)
      } else {
        const { data: w } = await admin.from('waivers').insert({
          title: `${wt?.name ?? 'Liability waiver'} — ${client?.full_name ?? ''}`.trim(), client_id: c.client_id, template_id: tplId,
          waiver_type: wt?.waiver_type ?? 'liability', status: 'sent', signer_email: email, body_snapshot: wt?.body ?? '',
          sign_token: waiverToken, token_expires_at: expiresAt(), sent_at: new Date().toISOString(),
        }).select('id').single()
        waiverId = w?.id ?? null
      }
    }
  }

  // 3. Token + snapshot on the contract.
  const token = randomToken()
  const { error: upErr } = await admin.from('contracts').update({
    sign_token: token, token_expires_at: expiresAt(), sent_at: new Date().toISOString(), signer_email: email,
    body_snapshot: filled, status: 'sent', waiver_id: waiverId, updated_by: user.id, updated_at: new Date().toISOString(),
  }).eq('id', contract_id)
  if (upErr) return json({ error: upErr.message }, 500)

  // 4. Email.
  const link = `${(Deno.env.get('APP_URL') ?? '').replace(/\/$/, '')}/sign/${token}`
  const first = client?.full_name?.split(' ')[0]
  const html = `
    <div style="font-family:system-ui,-apple-system,Segoe UI,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1b2219">
      <h2 style="margin:0 0 12px;font-weight:600">${esc(c.title)}</h2>
      <p>Hi${first ? ' ' + esc(first) : ''},</p>
      ${message ? `<p>${esc(message)}</p>` : ''}
      <p>Your agreement with ${esc(business)} is ready to sign.${waiverToken ? ' A liability waiver follows right after it; both take a few minutes on your phone.' : ''}</p>
      <p style="margin:24px 0"><a href="${link}" style="background:#2d5d3d;color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;display:inline-block">Review and sign</a></p>
      <p style="color:#7a8276;font-size:13px">This link is personal to you and expires in ${TOKEN_DAYS} days.<br>${link}</p>
    </div>`
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${Deno.env.get('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: Deno.env.get('FROM_EMAIL') ?? 'onboarding@resend.dev', to: [email], subject: `Please sign: ${c.title}`, html, text: `${c.title}\n\nReview and sign (expires in ${TOKEN_DAYS} days):\n${link}` }),
  })
  if (!res.ok) return json({ error: `Email failed: ${await res.text()}` }, 502)
  return json({ ok: true, link, waiver_paired: Boolean(waiverToken) })
})

function expiresAt() { return new Date(Date.now() + TOKEN_DAYS * 86400000).toISOString() }
function randomToken() { const b = new Uint8Array(32); crypto.getRandomValues(b); return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('') }
function esc(s: string) { return s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!) }
function json(data: unknown, status = 200) { return new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } }) }
