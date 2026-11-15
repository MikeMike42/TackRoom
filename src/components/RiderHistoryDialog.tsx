import { useState } from 'react'
import type { Row } from '../lib/modules'
import { moduleByKey } from '../lib/modules'
import { useStore } from '../lib/store'
import { Button, Icon, Modal, OptionPill, fmtDate, fmtMoney } from './ui'
import { ContractProgressDialog } from './ContractProgressDialog'
import { PaymentsDialog, paidFor } from './PaymentsDialog'

/** Everything a rider has bought and signed, plus how often they've come. */
export function RiderHistoryDialog({ rider, onClose }: { rider: Row; onClose: () => void }) {
  return (
    <Modal title={String(rider.full_name)} onClose={onClose} wide
      footer={<><span className="spacer" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <RiderHistory rider={rider} />
    </Modal>
  )
}

/** Purchases, waivers and visit counts for one rider. Used in the dialog and the rider's History tab. */
export function RiderHistory({ rider }: { rider: Row }) {
  const { tables, labelFor } = useStore()
  const [progressFor, setProgressFor] = useState<Row | null>(null)
  const [payFor, setPayFor] = useState<Row | null>(null)

  const contracts = (tables.contracts ?? [])
    .filter((c) => c.client_id === rider.id)
    .sort((a, b) => String(b.start_date ?? b.created_at ?? '').localeCompare(String(a.start_date ?? a.created_at ?? '')))
  const waivers = (tables.waivers ?? []).filter((w) => w.client_id === rider.id)
  const events = (tables.calendar_events ?? []).filter((e) => e.client_id === rider.id)
  const now = Date.now()
  const visits = events.filter((e) => new Date(String(e.starts_at)).getTime() < now).length
  const upcoming = events.filter((e) => new Date(String(e.starts_at)).getTime() >= now).length

  const paidOn = (c: Row) => paidFor(c, tables.payments ?? []).paid
  const totalPaid = contracts.reduce((s, c) => s + paidOn(c), 0)
  const totalDue = contracts
    .filter((c) => (c.billing === 'one_time' || !c.billing) && c.amount !== null && c.amount !== undefined && !['cancelled', 'draft'].includes(String(c.status)))
    .reduce((s, c) => s + Math.max(0, Number(c.amount) - paidOn(c)), 0)
  const statusOpts = moduleByKey('contracts')!.fields.find((f) => f.key === 'status')?.options
  const waiverStatusOpts = moduleByKey('waivers')!.fields.find((f) => f.key === 'status')?.options

  const progress = (c: Row) => {
    const done = (tables.lesson_completions ?? []).filter((x) => x.contract_id === c.id).length
    const offering = (tables.offerings ?? []).find((o) => o.id === c.offering_id)
    const defined = (tables.lessons ?? []).filter((l) => l.offering_id === c.offering_id).length
    const total = typeof offering?.lessons_included === 'number' ? offering.lessons_included : defined || null
    return { done, total }
  }

  return (
    <>
      <div>
        <div className="history-stats">
          <div><span className="stat-num">{fmtMoney(totalPaid) || '$0'}</span><span className="stat-label">Paid to date</span></div>
          <div><span className={`stat-num ${totalDue > 0 ? 'date-warn' : ''}`}>{fmtMoney(totalDue) || '$0'}</span><span className="stat-label">Still due</span></div>
          <div><span className="stat-num">{contracts.length}</span><span className="stat-label">Package{contracts.length === 1 ? '' : 's'} / lease{contracts.length === 1 ? '' : 's'}</span></div>
          <div><span className="stat-num">{visits}</span><span className="stat-label">Visits so far</span></div>
          <div><span className="stat-num">{upcoming}</span><span className="stat-label">Scheduled</span></div>
        </div>

        <h3 className="history-h">Purchases</h3>
        {contracts.length === 0 ? <p className="muted">No contracts yet for this rider.</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Contract</th><th>Status</th><th>Dates</th><th className="num">Amount</th><th className="num">Paid</th><th>Progress</th></tr></thead>
              <tbody>
                {contracts.map((c) => {
                  const p = c.contract_type === 'lesson_package' ? progress(c) : null
                  return (
                    <tr key={c.id} className="static">
                      <td className="title-cell">
                        {String(c.title)}
                        <div className="muted small">
                          {c.contract_type === 'horse_lease' ? `Lease · ${labelFor('horses', c.horse_id) || 'horse not set'}` : labelFor('offerings', c.offering_id) || 'Lesson package'}
                        </div>
                      </td>
                      <td><OptionPill options={statusOpts} value={c.status} /></td>
                      <td className="num">{fmtDate(c.start_date) || '—'}{c.end_date ? ` → ${fmtDate(c.end_date)}` : ''}</td>
                      <td className="num">{fmtMoney(c.amount) || '—'}{c.billing === 'monthly' ? <span className="muted small"> /mo</span> : c.billing === 'per_lesson' ? <span className="muted small"> /lesson</span> : null}</td>
                      <td className="num">
                        <button type="button" className="link-btn" onClick={() => setPayFor(c)}>
                          {(() => { const paid = paidOn(c); const due = (c.billing === 'one_time' || !c.billing) && c.amount !== null && c.amount !== undefined ? Number(c.amount) - paid : null
                            return <>{fmtMoney(paid) || '$0'}{due !== null && due > 0 ? <span className="date-warn"> · {fmtMoney(due)} due</span> : due !== null ? <span className="good-text"> · paid</span> : null}</> })()}
                        </button>
                      </td>
                      <td>
                        {p ? (
                          <button type="button" className="link-btn" onClick={() => setProgressFor(c)}>
                            <Icon name="list" size={14} /> {p.done}{p.total ? ` of ${p.total}` : ''} done
                          </button>
                        ) : <span className="muted">—</span>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}

        <h3 className="history-h">Waivers</h3>
        {waivers.length === 0 ? <p className="muted">No waivers on file.</p> : (
          <ul className="list">
            {waivers.map((w) => (
              <li key={w.id}>
                <span><span className="list-title">{String(w.title)}</span>{w.signed_on ? <span className="muted small"> · signed {fmtDate(w.signed_on)}</span> : null}{w.expires_on ? <span className="muted small"> · expires {fmtDate(w.expires_on)}</span> : null}</span>
                <OptionPill options={waiverStatusOpts} value={w.status} />
              </li>
            ))}
          </ul>
        )}
      </div>
      {progressFor && <ContractProgressDialog contract={progressFor} onClose={() => setProgressFor(null)} />}
      {payFor && <PaymentsDialog contract={payFor} onClose={() => setPayFor(null)} />}
    </>
  )
}
