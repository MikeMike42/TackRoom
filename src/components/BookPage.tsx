import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { Button, Icon } from './ui'
import { Wordmark } from './Wordmark'

type Slot = { starts_at: string; ends_at: string }
const isoDate = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
const dayLabel = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })
const formatPhone = (v: string) => { const d = v.replace(/\D/g, '').slice(0, 11); const n = d.length === 11 && d[0] === '1' ? d.slice(1) : d; if (n.length <= 3) return n; if (n.length <= 6) return `(${n.slice(0, 3)}) ${n.slice(3)}`; return `(${n.slice(0, 3)}) ${n.slice(3, 6)}-${n.slice(6, 10)}` }
const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

/** Public: pick a time → intake → waiver. */
export function BookPage() {
  const navigate = useNavigate()
  const [step, setStep] = useState<1 | 2>(1)
  const [slots, setSlots] = useState<Slot[] | null>(null)
  const [weekStart, setWeekStart] = useState(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d })
  const [slot, setSlot] = useState<Slot | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({ name: '', email: '', phone: '', dob: '', guardian: '', notes: '' })

  useEffect(() => {
    document.documentElement.removeAttribute('data-theme')
    const from = isoDate(weekStart); const to = isoDate(new Date(weekStart.getTime() + 13 * 86400000))
    setSlots(null)
    supabase.rpc('get_open_slots', { p_from: from, p_to: to }).then(({ data, error }) => {
      if (error) { setErr('Booking is not available right now.'); setSlots([]); return }
      setSlots((data ?? []) as Slot[])
    })
  }, [weekStart])

  const byDay = useMemo(() => {
    const m = new Map<string, Slot[]>()
    for (const s of slots ?? []) { const k = s.starts_at.slice(0, 10); m.set(k, [...(m.get(k) ?? []), s]) }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [slots])

  const isMinor = f.dob ? (Date.now() - new Date(f.dob + 'T00:00:00').getTime()) / (365.25 * 86400000) < 18 : false

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!slot) return
    setBusy(true); setErr(null)
    try {
      const { data, error } = await supabase.rpc('create_booking', {
        p_full_name: f.name.trim(), p_email: f.email.trim(), p_phone: f.phone.trim(), p_dob: f.dob || null,
        p_guardian: f.guardian.trim(), p_starts_at: slot.starts_at, p_notes: f.notes.trim(),
      })
      if (error) throw error
      const token = typeof data === 'string' ? data : ''
      if (token) navigate(`/sign/${token}`, { replace: true, state: { booked: slot.starts_at } })
      else navigate('/booked', { replace: true, state: { booked: slot.starts_at } })
    } catch (e2) {
      const msg = e2 instanceof Error ? e2.message : (e2 as { message?: string })?.message ?? 'Something went wrong.'
      setErr(msg.replace(/^.*?: /, ''))
      setBusy(false)
      if (/taken/i.test(msg)) { setStep(1); setSlot(null); setWeekStart(new Date(weekStart)) }
    }
  }

  return (
    <main className="sign">
      <header className="sign-head"><Wordmark /></header>
      <div className="sign-card book">
        <ol className="book-steps">
          <li className={step === 1 ? 'on' : 'done'}>1 · Time</li>
          <li className={step === 2 ? 'on' : ''}>2 · Your details</li>
          <li>3 · Waiver</li>
        </ol>

        {step === 1 && (
          <>
            <div className="book-nav">
              <Button variant="ghost" onClick={() => setWeekStart(new Date(weekStart.getTime() - 14 * 86400000))} disabled={weekStart <= new Date(new Date().setHours(0, 0, 0, 0))} aria-label="Earlier"><Icon name="chevron-left" size={16} /></Button>
              <strong>{dayLabel(weekStart.toISOString())} – {dayLabel(new Date(weekStart.getTime() + 13 * 86400000).toISOString())}</strong>
              <Button variant="ghost" onClick={() => setWeekStart(new Date(weekStart.getTime() + 14 * 86400000))} aria-label="Later"><Icon name="chevron" size={16} /></Button>
            </div>
            {slots === null ? <p className="muted center">Loading times…</p> : byDay.length === 0 ? <p className="muted center">No open times in these two weeks. Try later dates.</p> : (
              <div className="book-days">
                {byDay.map(([day, list]) => (
                  <div key={day} className="book-day">
                    <h3>{dayLabel(list[0].starts_at)}</h3>
                    <div className="book-slots">
                      {list.map((s) => <button key={s.starts_at} type="button" className={`slot ${slot?.starts_at === s.starts_at ? 'on' : ''}`} onClick={() => setSlot(s)}>{timeLabel(s.starts_at)}</button>)}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {err && <p className="field-error">{err}</p>}
            <Button variant="primary" className="sign-submit" disabled={!slot} onClick={() => setStep(2)}>{slot ? `Continue with ${dayLabel(slot.starts_at)}, ${timeLabel(slot.starts_at)}` : 'Pick a time'}</Button>
          </>
        )}

        {step === 2 && slot && (
          <form onSubmit={submit} className="sign-fields">
            <p className="book-chosen"><Icon name="calendar" size={14} /> {dayLabel(slot.starts_at)} at {timeLabel(slot.starts_at)} <button type="button" className="link-btn" onClick={() => setStep(1)}>change</button></p>
            <div className="form-grid">
              <div className="form-field wide"><label htmlFor="b-name">Rider's full name</label><input id="b-name" type="text" autoComplete="name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
              <div className="form-field"><label htmlFor="b-email">Email</label><input id="b-email" type="email" autoComplete="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
              <div className="form-field"><label htmlFor="b-phone">Phone</label><input id="b-phone" type="tel" autoComplete="tel" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: formatPhone(e.target.value) })} /></div>
              <div className="form-field"><label htmlFor="b-dob">Rider's date of birth</label><input id="b-dob" type="date" required value={f.dob} onChange={(e) => setF({ ...f, dob: e.target.value })} /></div>
              {isMinor && <div className="form-field"><label htmlFor="b-guardian">Parent or guardian</label><input id="b-guardian" type="text" required value={f.guardian} onChange={(e) => setF({ ...f, guardian: e.target.value })} /></div>}
              <div className="form-field wide"><label htmlFor="b-notes">Anything we should know</label><textarea id="b-notes" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
            </div>
            {err && <p className="field-error">{err}</p>}
            <Button type="submit" variant="primary" className="sign-submit" disabled={busy}>{busy ? 'One moment…' : 'Continue to waiver'}</Button>
          </form>
        )}
      </div>
    </main>
  )
}

export function BookedPage() {
  return (
    <main className="sign">
      <header className="sign-head"><Wordmark /></header>
      <div className="sign-card notice good">
        <div className="notice-icon"><Icon name="check" size={26} /></div>
        <h1>You're booked</h1>
        <p className="muted">We'll confirm your time by email.</p>
      </div>
    </main>
  )
}
