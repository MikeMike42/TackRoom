// Supabase Edge Function: sync-calendar
// Pulls the private iCal feed saved in settings, expands repeating events,
// upserts everything from 60 days ago to 60 days ahead, and matches each
// event to a rider whose name (or calendar alias) appears in the title.
//
// Called by the app when the data is stale, or by a pg_cron job (see README).
// No secrets needed beyond the ones Supabase provides.

import { createClient } from 'npm:@supabase/supabase-js@2.49.4'
import ICAL from 'npm:ical.js@2.1.0'

const PAST_DAYS = 60
const FUTURE_DAYS = 60

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const authHeader = req.headers.get('Authorization') ?? ''

  // Must be a signed-in staff member (or the service role from pg_cron).
  const asCaller = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
  const { data: { user } } = await asCaller.auth.getUser()
  const isService = authHeader === `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`
  if (!user && !isService) return json({ error: 'Not signed in.' }, 401)

  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data: settings } = await admin.from('settings').select('calendar_ical_url, calendar_ignore_patterns').eq('id', 1).single()
  const ignore = ((settings?.calendar_ignore_patterns as string[] | null) ?? ['buffer']).map((x) => x.trim().toLowerCase()).filter(Boolean)
  const url = settings?.calendar_ical_url?.trim()
  if (!url) return json({ error: 'No calendar address saved yet.' }, 400)

  try {
    const res = await fetch(url.replace(/^webcal:/i, 'https:'), { headers: { 'User-Agent': 'TackRoom/1.0' } })
    if (!res.ok) throw new Error(`Calendar returned ${res.status}. Check the address is the private iCal link.`)
    const ics = await res.text()

    const now = Date.now()
    const windowStart = new Date(now - PAST_DAYS * 86400000)
    const windowEnd = new Date(now + FUTURE_DAYS * 86400000)
    const events = expand(ics, windowStart, windowEnd).filter((ev) => !ignore.some((pat) => ev.title.toLowerCase().includes(pat)))

    // Riders to match against.
    const { data: clients } = await admin.from('clients').select('id, full_name, calendar_aliases')
    const matchers = (clients ?? []).flatMap((c) => [
      { id: c.id, needle: c.full_name.toLowerCase(), how: 'name' as const },
      ...((c.calendar_aliases as string[]) ?? []).filter(Boolean).map((a) => ({ id: c.id, needle: a.toLowerCase(), how: 'alias' as const })),
    ]).filter((m) => m.needle.length >= 3)

    // Existing rows: keep manual assignments and statuses.
    const { data: existing } = await admin.from('calendar_events').select('uid, client_id, matched_how, status')
    const byUid = new Map((existing ?? []).map((e) => [e.uid, e]))

    const rows = events.map((ev) => {
      const prev = byUid.get(ev.uid)
      let client_id = prev?.client_id ?? null
      let matched_how = prev?.matched_how ?? null
      if (!client_id || matched_how !== 'manual') {
        const t = ev.title.toLowerCase()
        const hit = matchers.find((m) => t.includes(m.needle))
        client_id = hit?.id ?? null
        matched_how = hit?.how ?? null
      }
      return { ...ev, client_id, matched_how, status: prev?.status ?? 'pending', updated_at: new Date().toISOString() }
    })

    if (rows.length) {
      const { error } = await admin.from('calendar_events').upsert(rows, { onConflict: 'uid' })
      if (error) throw error
    }
    // Drop events that vanished from the feed inside the window (cancelled), unless already logged.
    const keep = new Set(rows.map((r) => r.uid))
    const { data: stale } = await admin.from('calendar_events').select('uid')
      .gte('starts_at', windowStart.toISOString()).lte('starts_at', windowEnd.toISOString()).neq('status', 'logged')
    const gone = (stale ?? []).map((s) => s.uid).filter((u) => !keep.has(u))
    if (gone.length) await admin.from('calendar_events').delete().in('uid', gone)

    await admin.from('settings').update({ calendar_last_synced_at: new Date().toISOString(), calendar_last_error: null }).eq('id', 1)
    return json({ ok: true, synced: rows.length, removed: gone.length })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    await admin.from('settings').update({ calendar_last_error: message }).eq('id', 1)
    return json({ error: message }, 502)
  }
})

type Ev = { uid: string; title: string; starts_at: string; ends_at: string | null; location: string | null }

function expand(ics: string, start: Date, end: Date): Ev[] {
  const comp = new ICAL.Component(ICAL.parse(ics))
  const out: Ev[] = []
  const rangeStart = ICAL.Time.fromJSDate(start, true)
  const rangeEnd = ICAL.Time.fromJSDate(end, true)

  // Group by UID so RECURRENCE-ID overrides apply to their series.
  const vevents = comp.getAllSubcomponents('vevent').map((v: any) => new ICAL.Event(v))
  const overrides = new Map<string, Set<string>>()
  for (const ev of vevents) {
    if (ev.isRecurrenceException()) {
      const set = overrides.get(ev.uid) ?? new Set<string>()
      set.add(ev.recurrenceId.toUnixTime().toString())
      overrides.set(ev.uid, set)
    }
  }

  for (const ev of vevents) {
    if ((ev.component.getFirstPropertyValue('status') ?? '').toString().toUpperCase() === 'CANCELLED') continue
    const push = (startT: any, endT: any, instanceKey: string) => {
      const s = startT.toJSDate(); const e = endT ? endT.toJSDate() : null
      if (s < start || s > end) return
      out.push({ uid: `${ev.uid}#${instanceKey}`, title: (ev.summary ?? '(no title)').trim(), starts_at: s.toISOString(), ends_at: e ? e.toISOString() : null, location: ev.location || null })
    }
    if (ev.isRecurrenceException()) {
      push(ev.startDate, ev.endDate, ev.recurrenceId.toUnixTime().toString())
    } else if (ev.isRecurring()) {
      const skip = overrides.get(ev.uid) ?? new Set<string>()
      const it = ev.iterator()
      let next: any
      let guard = 0
      while ((next = it.next()) && guard++ < 1000) {
        if (next.compare(rangeEnd) > 0) break
        if (next.compare(rangeStart) < 0) continue
        const key = next.toUnixTime().toString()
        if (skip.has(key)) continue
        const d = ev.getOccurrenceDetails(next)
        push(d.startDate, d.endDate, key)
      }
    } else {
      push(ev.startDate, ev.endDate, 'single')
    }
  }
  return out
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}
