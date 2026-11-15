import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { MODULES, moduleByKey, type Row } from '../lib/modules'
import { useStore } from '../lib/store'
import { syncCalendar } from '../lib/api'
import { Icon, OptionPill, daysUntil, fmtDate } from './ui'
import { LogLessonCard } from './LogLessonCard'
import { when } from './CalendarPage'

const SYNC_STALE_MS = 15 * 60 * 1000

type Attention = { mod: 'waivers' | 'contracts'; row: Row; days: number }

export function Dashboard() {
  const { tables, labelFor, loading, settings, reload } = useStore()

  // Pull the calendar when the data is older than 15 minutes.
  const synced = useRef(false)
  useEffect(() => {
    if (synced.current || !settings?.calendar_ical_url) return
    const last = settings.calendar_last_synced_at ? new Date(settings.calendar_last_synced_at).getTime() : 0
    if (Date.now() - last < SYNC_STALE_MS) return
    synced.current = true
    syncCalendar().then(() => { void reload('calendar_events'); void reload('settings') }).catch(() => undefined)
  }, [settings, reload])

  const now = Date.now()
  const events = tables.calendar_events ?? []
  const toLog = events
    .filter((e) => e.status === 'pending' && new Date(String(e.ends_at ?? e.starts_at)).getTime() < now)
    .sort((a, b) => String(b.starts_at).localeCompare(String(a.starts_at)))
  const upcoming = events
    .filter((e) => new Date(String(e.starts_at)).getTime() >= now && new Date(String(e.starts_at)).getTime() < now + 7 * 86400000)
    .sort((a, b) => String(a.starts_at).localeCompare(String(b.starts_at)))

  const attention: Attention[] = []
  for (const key of ['waivers', 'contracts'] as const) {
    const mod = moduleByKey(key)!
    for (const row of tables[key] ?? []) {
      const d = daysUntil(row[mod.expiryKey!])
      const status = String(row.status ?? '')
      if (d !== null && d <= 30 && !['expired', 'cancelled'].includes(status)) attention.push({ mod: key, row, days: d })
    }
  }
  attention.sort((a, b) => a.days - b.days)

  const unsigned = [
    ...(tables.waivers ?? []).filter((r) => ['draft', 'sent'].includes(String(r.status))).map((r) => ({ mod: 'waivers' as const, row: r })),
    ...(tables.contracts ?? []).filter((r) => ['draft', 'sent'].includes(String(r.status))).map((r) => ({ mod: 'contracts' as const, row: r })),
  ]

  const recent = MODULES.flatMap((m) => (tables[m.key] ?? []).map((r) => ({ mod: m, row: r })))
    .filter((x) => x.row.updated_at)
    .sort((a, b) => String(b.row.updated_at).localeCompare(String(a.row.updated_at)))
    .slice(0, 8)

  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  return (
    <section className="module">
      <header className="module-head">
        <div>
          <h1>{greeting}</h1>
          <p className="blurb">{loading ? 'Loading the barn…' : attention.length ? `${attention.length} document${attention.length === 1 ? '' : 's'} need${attention.length === 1 ? 's' : ''} attention in the next 30 days.` : 'Nothing is expiring in the next 30 days.'}</p>
        </div>
      </header>

      <div className="stat-row">
        {MODULES.filter((m) => !m.hidden).map((m) => (
          <Link key={m.key} to={`/${m.key}`} className="stat">
            <Icon name={m.icon} size={18} />
            <span className="stat-num">{tables[m.key]?.length ?? '–'}</span>
            <span className="stat-label">{m.label}</span>
          </Link>
        ))}
      </div>

      {settings?.calendar_ical_url && (toLog.length > 0 || upcoming.length > 0) && (
        <div className="dash-grid">
          <div className="panel panel-wide">
            <h2><Icon name="check" size={16} /> Log lessons <span className="muted small">{toLog.length ? `${toLog.length} finished session${toLog.length === 1 ? '' : 's'} to record` : 'all caught up'}</span></h2>
            {toLog.length === 0 ? <p className="muted">Every finished session is logged.</p> : (
              <div className="log-grid">{toLog.slice(0, 12).map((e) => <LogLessonCard key={e.id} event={e} />)}</div>
            )}
            {toLog.length > 12 && <p className="muted small">{toLog.length - 12} more on the <Link to="/calendar">Calendar</Link> page.</p>}
          </div>
          <div className="panel panel-wide">
            <h2><Icon name="calendar" size={16} /> This week</h2>
            {upcoming.length === 0 ? <p className="muted">No lessons on the calendar in the next 7 days.</p> : (
              <ul className="list">
                {upcoming.map((e) => (
                  <li key={e.id}>
                    <Link to="/calendar"><span className="list-title">{e.client_id ? labelFor('clients', e.client_id) : String(e.title)}</span><span className="muted small">{e.client_id ? String(e.title) : 'Unmatched — pick the rider on the Calendar page'}</span></Link>
                    <span className="muted small num">{when(e)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      <div className="dash-grid">
        <div className="panel">
          <h2><Icon name="alert" size={16} /> Expiring soon</h2>
          {attention.length === 0 ? <p className="muted">All waivers and contracts are current.</p> : (
            <ul className="list">
              {attention.map(({ mod, row, days }) => (
                <li key={row.id}>
                  <Link to={`/${mod}`}>
                    <span className="list-title">{String(row.title)}</span>
                    <span className="muted small">{labelFor('clients', row.client_id)}</span>
                  </Link>
                  <span className={days < 0 ? 'date-bad' : 'date-warn'}>{days < 0 ? `${-days}d overdue` : days === 0 ? 'today' : `${days}d`}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="panel">
          <h2><Icon name="file-signature" size={16} /> Awaiting signature</h2>
          {unsigned.length === 0 ? <p className="muted">Every document is signed.</p> : (
            <ul className="list">
              {unsigned.map(({ mod, row }) => (
                <li key={row.id}>
                  <Link to={`/${mod}`}>
                    <span className="list-title">{String(row.title)}</span>
                    <span className="muted small">{labelFor('clients', row.client_id)}</span>
                  </Link>
                  <OptionPill options={moduleByKey(mod)!.fields.find((f) => f.key === 'status')?.options} value={row.status} />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="panel panel-wide">
          <h2><Icon name="edit" size={16} /> Recently updated</h2>
          {recent.length === 0 ? <p className="muted">Add your first rider, offering or waiver to get started.</p> : (
            <ul className="list">
              {recent.map(({ mod, row }) => (
                <li key={`${mod.key}-${row.id}`}>
                  <Link to={`/${mod.key}`}>
                    <span className="list-title">{String(row[mod.titleKey])}</span>
                    <span className="muted small">{mod.singular}</span>
                  </Link>
                  <span className="muted small">{fmtDate(row.updated_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  )
}
