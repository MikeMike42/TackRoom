import { useMemo, useState } from 'react'
import { deleteById, upsertRow } from '../lib/api'
import { supabase } from '../lib/supabase'
import { useStore } from '../lib/store'
import { Button, Icon, Pill, fmtDate, fmtMoney } from './ui'

const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
// Calendar-day arithmetic in UTC so daylight-saving changes can't shift a period.
const dayNum = (s: string) => Math.round(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000)
const addDays = (s: string, n: number) => new Date((dayNum(s) + n) * 86400000).toISOString().slice(0, 10)

/** Two-week pay periods anchored on settings.pay_period_start. */
function periodFor(dateIso: string, anchor: string) {
  const n = Math.floor((dayNum(dateIso) - dayNum(anchor)) / 14)
  const start = addDays(anchor, n * 14)
  return { start, end: addDays(start, 13) }
}

export function PayPage() {
  const { tables, settings, reload } = useStore()
  const rate = Number(settings?.hourly_rate ?? 18)
  const daysPerWeek = Number(settings?.planned_days_per_week ?? 3)
  const hoursPerDay = Number(settings?.planned_hours_per_day ?? 7)
  const anchor = settings?.pay_period_start ?? '2026-12-07'
  const [cursor, setCursor] = useState(iso(new Date()))
  const period = periodFor(cursor, anchor)

  const completions = tables.lesson_completions ?? []
  const work = tables.work_entries ?? []
  const inPeriod = (d: unknown) => typeof d === 'string' && d >= period.start && d <= period.end
  const lessons = completions.filter((c) => inPeriod(c.completed_on))
  const lessonMinutes = lessons.reduce((s, c) => s + Number(c.minutes ?? 60), 0)
  const extra = work.filter((w) => inPeriod(w.worked_on))
  const extraHours = extra.reduce((s, w) => s + Number(w.hours), 0)
  const actualHours = lessonMinutes / 60 + extraHours
  const plannedHours = daysPerWeek * hoursPerDay * 2
  const year = period.start.slice(0, 4)
  const ytd = completions.filter((c) => String(c.completed_on).startsWith(year))
  const byKind = (list: typeof lessons) => ({ package: list.filter((c) => c.kind === 'package' || !c.kind).length, intro: list.filter((c) => c.kind === 'intro').length, other: list.filter((c) => c.kind === 'other').length })
  const k = byKind(lessons), ky = byKind(ytd)
  const noShows = (tables.calendar_events ?? []).filter((e) => e.status === 'no_show' && inPeriod(String(e.starts_at).slice(0, 10))).length

  // Per-day breakdown
  const days = useMemo(() => {
    const out: { date: string; lessons: typeof lessons; extra: typeof extra }[] = []
    for (let d = period.start; d <= period.end; d = addDays(d, 1)) {
      const l = lessons.filter((c) => c.completed_on === d), x = extra.filter((w) => w.worked_on === d)
      if (l.length || x.length) out.push({ date: d, lessons: l, extra: x })
    }
    return out
  }, [period.start, period.end, lessons, extra])

  // Settings edit
  const [edit, setEdit] = useState(false)
  const [f, setF] = useState({ rate: String(rate), days: String(daysPerWeek), hours: String(hoursPerDay), anchor })
  const [busy, setBusy] = useState(false)
  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true)
    try {
      await supabase.from('settings').update({ hourly_rate: Number(f.rate), planned_days_per_week: Number(f.days), planned_hours_per_day: Number(f.hours), pay_period_start: f.anchor, updated_at: new Date().toISOString() }).eq('id', 1)
      await reload('settings'); setEdit(false)
    } finally { setBusy(false) }
  }

  // Add work
  const [w, setW] = useState({ date: iso(new Date()), hours: '', note: '' })
  const addWork = async (e: React.FormEvent) => {
    e.preventDefault(); if (!Number(w.hours)) return
    setBusy(true)
    try { await upsertRow('work_entries', { worked_on: w.date, hours: Number(w.hours), note: w.note.trim() || null }); await reload('work_entries'); setW({ ...w, hours: '', note: '' }) } finally { setBusy(false) }
  }

  const { labelFor } = useStore()

  return (
    <section className="module">
      <header className="module-head">
        <div><h1>Pay</h1></div>
        <div className="head-actions">
          <Button variant="ghost" onClick={() => setCursor(addDays(period.start, -14))} aria-label="Previous period"><Icon name="chevron-left" size={16} /></Button>
          <strong className="period-label">{fmtDate(period.start)} – {fmtDate(period.end)}</strong>
          <Button variant="ghost" onClick={() => setCursor(addDays(period.start, 14))} aria-label="Next period"><Icon name="chevron" size={16} /></Button>
          <Button onClick={() => setCursor(iso(new Date()))}>This period</Button>
          <Button icon="settings" onClick={() => { setF({ rate: String(rate), days: String(daysPerWeek), hours: String(hoursPerDay), anchor }); setEdit(!edit) }}>Rate &amp; plan</Button>
        </div>
      </header>

      {edit && (
        <form className="panel form-grid" onSubmit={saveSettings}>
          <div className="form-field"><label htmlFor="pay-rate">Hourly rate</label><div className="input-prefix"><span>$</span><input id="pay-rate" type="number" step="0.01" min="0" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} /></div></div>
          <div className="form-field"><label htmlFor="pay-days">Planned days per week</label><input id="pay-days" type="number" min="0" max="7" value={f.days} onChange={(e) => setF({ ...f, days: e.target.value })} /></div>
          <div className="form-field"><label htmlFor="pay-hours">Planned hours per day</label><input id="pay-hours" type="number" step="0.5" min="0" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} /></div>
          <div className="form-field"><label htmlFor="pay-anchor">A pay period starts on</label><input id="pay-anchor" type="date" value={f.anchor} onChange={(e) => setF({ ...f, anchor: e.target.value })} /></div>
          <div className="wide" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}><Button type="button" onClick={() => setEdit(false)}>Cancel</Button><Button type="submit" variant="primary" disabled={busy}>Save</Button></div>
        </form>
      )}

      <div className="pay-grid">
        <div className="panel pay-card">
          <h2>Planned</h2>
          <span className="stat-num">{fmtMoney(plannedHours * rate)}</span>
          <span className="muted">{plannedHours} h · {daysPerWeek} days/wk × {hoursPerDay} h × 2 wks · {fmtMoney(rate)}/h</span>
        </div>
        <div className="panel pay-card accent">
          <h2>Actual</h2>
          <span className="stat-num">{fmtMoney(actualHours * rate)}</span>
          <span className="muted">{actualHours.toFixed(1)} h · {(lessonMinutes / 60).toFixed(1)} h lessons + {extraHours.toFixed(1)} h other work</span>
        </div>
        <div className="panel pay-card">
          <h2>Lessons this period</h2>
          <span className="stat-num">{lessons.length}</span>
          <span className="muted">{k.package} package · {k.intro} intro · {k.other} other{noShows ? ` · ${noShows} no-show` : ''}</span>
        </div>
        <div className="panel pay-card">
          <h2>Lessons in {year}</h2>
          <span className="stat-num">{ytd.length}</span>
          <span className="muted">{ky.package} package · {ky.intro} intro · {ky.other} other</span>
        </div>
      </div>

      <div className="dash-grid">
        <div className="panel">
          <h2><Icon name="edit" size={16} /> Other work</h2>
          <form className="work-add" onSubmit={addWork}>
            <input aria-label="Date" type="date" value={w.date} onChange={(e) => setW({ ...w, date: e.target.value })} />
            <input aria-label="Hours" type="number" step="0.25" min="0" placeholder="Hours" value={w.hours} onChange={(e) => setW({ ...w, hours: e.target.value })} />
            <input aria-label="What" type="text" placeholder="What" value={w.note} onChange={(e) => setW({ ...w, note: e.target.value })} />
            <Button type="submit" variant="primary" icon="plus" disabled={busy || !Number(w.hours)}>Add</Button>
          </form>
          {extra.length === 0 ? <p className="muted small">Nothing logged this period.</p> : (
            <ul className="list compact">
              {extra.map((x) => <li key={x.id}><span><strong>{Number(x.hours)} h</strong> {x.note ? <span className="muted">· {String(x.note)}</span> : null}</span><span className="muted small num">{fmtDate(x.worked_on)} <button className="icon-btn danger" aria-label="Remove" onClick={async () => { await deleteById('work_entries', x.id); await reload('work_entries') }}><Icon name="trash" size={13} /></button></span></li>)}
            </ul>
          )}
        </div>

        <div className="panel">
          <h2><Icon name="calendar" size={16} /> Day by day</h2>
          {days.length === 0 ? <p className="muted small">No lessons or work logged in this period yet.</p> : (
            <ul className="list compact">
              {days.map((d) => (
                <li key={d.date}>
                  <span>
                    <strong>{fmtDate(d.date)}</strong>
                    <span className="muted small"> · {d.lessons.map((c) => `${labelFor('clients', c.client_id)}${c.horse_id ? ` on ${labelFor('horses', c.horse_id)}` : ''}${c.kind === 'intro' ? ' (intro)' : ''}`).concat(d.extra.map((x) => `${Number(x.hours)} h ${x.note ?? 'work'}`)).join(', ')}</span>
                  </span>
                  <Pill tone="neutral">{((d.lessons.reduce((s, c) => s + Number(c.minutes ?? 60), 0) / 60) + d.extra.reduce((s, x) => s + Number(x.hours), 0)).toFixed(1)} h</Pill>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
