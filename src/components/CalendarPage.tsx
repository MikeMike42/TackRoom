import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Row } from '../lib/modules'
import { syncCalendar, upsertRow } from '../lib/api'
import { useStore } from '../lib/store'
import { supabase } from '../lib/supabase'
import { Button, Empty, Icon, Pill, fmtDate } from './ui'
import { LogLessonCard } from './LogLessonCard'
import { BookingSettings } from './BookingSettings'

export function CalendarPage() {
  const { tables, settings, labelFor, reload } = useStore()
  const events = tables.calendar_events ?? []
  const [tab, setTab] = useState<'upcoming' | 'past' | 'riders'>('upcoming')
  const [syncing, setSyncing] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [url, setUrl] = useState<string | null>(null) // null = not editing
  const [savingUrl, setSavingUrl] = useState(false)

  const now = Date.now()
  const upcoming = useMemo(() => events.filter((e) => new Date(String(e.starts_at)).getTime() >= now).sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at))), [events, now])
  const past = useMemo(() => events.filter((e) => new Date(String(e.starts_at)).getTime() < now), [events, now])

  const perRider = useMemo(() => {
    const map = new Map<string, { total: number; past: number; next: Row | null; last: Row | null }>()
    for (const e of events) {
      if (!e.client_id) continue
      const k = String(e.client_id)
      const cur = map.get(k) ?? { total: 0, past: 0, next: null, last: null }
      const t = new Date(String(e.starts_at)).getTime()
      cur.total++
      if (t < now) { cur.past++; if (!cur.last || t > new Date(String(cur.last.starts_at)).getTime()) cur.last = e }
      else if (!cur.next || t < new Date(String(cur.next.starts_at)).getTime()) cur.next = e
      map.set(k, cur)
    }
    return [...map.entries()].sort((a, b) => b[1].past - a[1].past)
  }, [events, now])

  const sync = async () => {
    setSyncing(true); setMsg(null)
    try {
      const r = await syncCalendar()
      setMsg(`Synced ${r.synced} events.`)
      await reload('calendar_events'); await reload('settings')
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Sync failed.') } finally { setSyncing(false) }
  }

  const saveUrl = async (e: React.FormEvent) => {
    e.preventDefault()
    setSavingUrl(true)
    try {
      const { error } = await supabase.from('settings').update({ calendar_ical_url: (url ?? '').trim() || null, updated_at: new Date().toISOString() }).eq('id', 1)
      if (error) throw error
      await reload('settings')
      setUrl(null)
      if ((url ?? '').trim()) await sync()
    } catch (e2) { setMsg(e2 instanceof Error ? e2.message : 'Could not save.') } finally { setSavingUrl(false) }
  }

  const assign = async (ev: Row, clientId: string) => {
    await upsertRow('calendar_events', { client_id: clientId || null, matched_how: clientId ? 'manual' : null }, ev.id)
    await reload('calendar_events')
  }

  const connected = Boolean(settings?.calendar_ical_url)

  return (
    <section className="module">
      <header className="module-head">
        <div>
          <h1>Calendar</h1>

        </div>
        <div className="head-actions">
          {connected && <Button icon="refresh" onClick={sync} disabled={syncing}>{syncing ? 'Syncing…' : 'Sync now'}</Button>}
          <Button icon="settings" onClick={() => setUrl(settings?.calendar_ical_url ?? '')}>{connected ? 'Calendar address' : 'Connect calendar'}</Button>
        </div>
      </header>

      {(url !== null || !connected) && (
        <form className="panel connect" onSubmit={saveUrl}>
          <h2><Icon name="calendar" size={16} /> {connected ? 'Change calendar address' : 'Connect your Google Calendar'}</h2>
          <ol className="steps">
            <li>In Google Calendar on a computer, hover the calendar in the left list → <strong>⋮</strong> → <strong>Settings and sharing</strong>.</li>
            <li>Scroll to <strong>Integrate calendar</strong> and copy the <strong>Secret address in iCal format</strong> (ends in <code>basic.ics</code>).</li>
            <li>Paste it here. Treat it like a password: anyone with it can read the calendar.</li>
          </ol>
          <div className="connect-row">
            <input id="ical-url" type="url" placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics" value={url ?? ''} onChange={(e) => setUrl(e.target.value)} required />
            <Button type="submit" variant="primary" disabled={savingUrl}>{savingUrl ? 'Saving…' : 'Save and sync'}</Button>
            {connected && <Button type="button" onClick={() => setUrl(null)}>Cancel</Button>}
          </div>
        </form>
      )}

      <BookingSettings key={settings ? JSON.stringify([settings.availability, settings.slot_minutes, settings.calendar_ignore_patterns, settings.default_waiver_template_id, settings.business_name, settings.booking_lead_hours]) : 'x'} />

      {connected && (
        <p className="muted small">
          {settings?.calendar_last_synced_at ? `Last synced ${new Date(settings.calendar_last_synced_at).toLocaleString()}.` : 'Not synced yet.'}
          {settings?.calendar_last_error && <span className="date-bad"> Last attempt failed: {settings.calendar_last_error}</span>}
          {msg && <span> {msg}</span>}

        </p>
      )}

      {connected && (
        <>
          <div className="md-tabs tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'upcoming'} className={tab === 'upcoming' ? 'on' : ''} onClick={() => setTab('upcoming')}>Upcoming ({upcoming.length})</button>
            <button role="tab" aria-selected={tab === 'past'} className={tab === 'past' ? 'on' : ''} onClick={() => setTab('past')}>Past ({past.length})</button>
            <button role="tab" aria-selected={tab === 'riders'} className={tab === 'riders' ? 'on' : ''} onClick={() => setTab('riders')}>By rider ({perRider.length})</button>
          </div>

          {tab !== 'riders' && (
            (tab === 'upcoming' ? upcoming : past).length === 0 ? (
              <Empty icon="calendar" title={tab === 'upcoming' ? 'Nothing coming up' : 'No past events yet'} body="Events appear here after a sync. Only the 60 days either side of today are pulled in." />
            ) : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>When</th><th>Event</th><th>Rider</th><th>Status</th></tr></thead>
                  <tbody>
                    {(tab === 'upcoming' ? upcoming : past).map((e) => (
                      <tr key={e.id} className="static">
                        <td className="num">{when(e)}</td>
                        <td className="title-cell">{String(e.title)}{e.location ? <span className="muted small"> · {String(e.location)}</span> : null}</td>
                        <td>
                          <select aria-label="Rider" value={String(e.client_id ?? '')} onChange={(ev) => void assign(e, ev.target.value)} className={e.client_id ? '' : 'unmatched'}>
                            <option value="">— not a rider / unknown —</option>
                            {(tables.clients ?? []).map((c) => <option key={c.id} value={c.id}>{String(c.full_name)}</option>)}
                          </select>
                        </td>
                        <td>
                          {e.status === 'logged' ? <Pill tone="good">Logged</Pill> : e.status === 'no_show' ? <Pill tone="bad">No show</Pill> : e.status === 'skipped' ? <Pill tone="neutral">Skipped</Pill> : tab === 'past' && e.client_id ? <Pill tone="warn">To log</Pill> : e.client_id ? <Pill tone="info">{e.matched_how === 'manual' ? 'Assigned' : 'Matched'}</Pill> : <Pill tone="bad">Unmatched</Pill>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}

          {tab === 'riders' && (
            perRider.length === 0 ? <Empty icon="user" title="No matched events yet" body="Once event titles contain rider names (or you assign them), visit counts show here." /> : (
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Rider</th><th className="num">Visits so far</th><th className="num">Scheduled</th><th>Last visit</th><th>Next</th><th /></tr></thead>
                  <tbody>
                    {perRider.map(([cid, s]) => (
                      <tr key={cid} className="static">
                        <td className="title-cell">{labelFor('clients', cid)}</td>
                        <td className="num">{s.past}</td>
                        <td className="num">{s.total - s.past}</td>
                        <td>{s.last ? fmtDate(String(s.last.starts_at).slice(0, 10)) : '—'}</td>
                        <td>{s.next ? when(s.next) : '—'}</td>
                        <td><Link to="/contracts" className="link-btn">Contracts</Link></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          )}
        </>
      )}
    </section>
  )
}

export function when(e: Row) {
  const d = new Date(String(e.starts_at))
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export { LogLessonCard }
