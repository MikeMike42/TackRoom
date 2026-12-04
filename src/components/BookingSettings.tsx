import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import { Button, Icon } from './ui'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
type Window = { dow: number; start: string; end: string }

/** Weekly hours, lesson length, ignore list, default waiver — drives the public /book page and the sync. */
export function BookingSettings() {
  const { settings, reload, tables } = useStore()
  const [avail, setAvail] = useState<Window[]>(settings?.availability ?? [])
  const [slot, setSlot] = useState(String(settings?.slot_minutes ?? 60))
  const [lead, setLead] = useState(String(settings?.booking_lead_hours ?? 24))
  const [ignore, setIgnore] = useState((settings?.calendar_ignore_patterns ?? ['buffer']).join(', '))
  const [waiverTpl, setWaiverTpl] = useState(settings?.default_waiver_template_id ?? '')
  const [business, setBusiness] = useState(settings?.business_name ?? '')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [open, setOpen] = useState(false)

  const bookUrl = `${window.location.origin}/book`
  const templates = (tables.waiver_templates ?? []).filter((t) => t.active !== false)

  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null)
    try {
      const { error } = await supabase.from('settings').update({
        availability: avail.filter((w) => w.start < w.end), slot_minutes: Number(slot) || 60, booking_lead_hours: Number(lead) || 0,
        calendar_ignore_patterns: ignore.split(',').map((s) => s.trim()).filter(Boolean),
        default_waiver_template_id: waiverTpl || null, business_name: business.trim() || null, updated_at: new Date().toISOString(),
      }).eq('id', 1)
      if (error) throw error
      await reload('settings'); setMsg('Saved.')
    } catch (e2) { setMsg(e2 instanceof Error ? e2.message : 'Could not save.') } finally { setBusy(false) }
  }

  return (
    <div className="panel">
      <div className="moves-head">
        <h2><Icon name="settings" size={16} /> Booking &amp; sync settings</h2>
        <Button variant="ghost" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Edit'}</Button>
      </div>
      <p className="small">Public booking link: <code className="link-box inline">{bookUrl}</code> <Button icon="copy" onClick={() => navigator.clipboard.writeText(bookUrl).catch(() => undefined)}>Copy</Button></p>
      {open && (
        <form className="form-grid" onSubmit={save}>
          <div className="form-field wide">
            <label>Weekly hours riders can book</label>
            <div className="avail-list">
              {avail.map((w, i) => (
                <div key={i} className="avail-row">
                  <select aria-label="Day" value={w.dow} onChange={(e) => setAvail(avail.map((x, j) => (j === i ? { ...x, dow: Number(e.target.value) } : x)))}>{DAYS.map((d, k) => <option key={d} value={k + 1}>{d}</option>)}</select>
                  <input aria-label="From" type="time" value={w.start} onChange={(e) => setAvail(avail.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} />
                  <span className="muted">to</span>
                  <input aria-label="To" type="time" value={w.end} onChange={(e) => setAvail(avail.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} />
                  <button type="button" className="icon-btn danger" aria-label="Remove" onClick={() => setAvail(avail.filter((_, j) => j !== i))}><Icon name="x" size={14} /></button>
                </div>
              ))}
              <Button type="button" icon="plus" onClick={() => setAvail([...avail, { dow: 6, start: '09:00', end: '17:00' }])}>Add hours</Button>
            </div>
          </div>
          <div className="form-field"><label htmlFor="bs-slot">Lesson length (minutes)</label><input id="bs-slot" type="number" min="15" step="15" value={slot} onChange={(e) => setSlot(e.target.value)} /></div>
          <div className="form-field"><label htmlFor="bs-lead">Earliest booking (hours ahead)</label><input id="bs-lead" type="number" min="0" value={lead} onChange={(e) => setLead(e.target.value)} /></div>
          <div className="form-field wide"><label htmlFor="bs-ignore">Skip calendar events whose title contains</label><input id="bs-ignore" type="text" value={ignore} onChange={(e) => setIgnore(e.target.value)} /><small className="help">Comma-separated. Matching ignores case.</small></div>
          <div className="form-field"><label htmlFor="bs-waiver">Waiver sent with bookings and contracts</label><select id="bs-waiver" value={waiverTpl} onChange={(e) => setWaiverTpl(e.target.value)}><option value="">First active liability template</option>{templates.map((t) => <option key={t.id} value={t.id}>{String(t.name)}</option>)}</select></div>
          <div className="form-field"><label htmlFor="bs-business">Business name (emails and contracts)</label><input id="bs-business" type="text" value={business} onChange={(e) => setBusiness(e.target.value)} /></div>
          {msg && <p className={/saved/i.test(msg) ? 'field-ok wide' : 'field-error wide'}>{msg}</p>}
          <div className="wide" style={{ display: 'flex', justifyContent: 'flex-end' }}><Button type="submit" variant="primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button></div>
        </form>
      )}
    </div>
  )
}
