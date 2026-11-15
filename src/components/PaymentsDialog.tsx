import { useState } from 'react'
import type { Row } from '../lib/modules'
import { deleteById, upsertRow } from '../lib/api'
import { useStore } from '../lib/store'
import { Button, Icon, Modal, fmtDate, fmtMoney } from './ui'

export const METHODS = [
  { value: 'cash', label: 'Cash' }, { value: 'check', label: 'Check' }, { value: 'venmo', label: 'Venmo' },
  { value: 'zelle', label: 'Zelle' }, { value: 'card', label: 'Card' }, { value: 'other', label: 'Other' },
]

/** Amount paid on a contract: the manual override if set, otherwise the sum of recorded payments. */
export function paidFor(contract: Row, allPayments: Row[]) {
  const payments = allPayments.filter((p) => p.contract_id === contract.id)
  const recorded = payments.reduce((s, p) => s + Number(p.amount ?? 0), 0)
  const override = contract.paid_override === null || contract.paid_override === undefined || contract.paid_override === '' ? null : Number(contract.paid_override)
  const paid = override ?? recorded
  const owed = contract.amount === null || contract.amount === undefined ? null : Number(contract.amount)
  const due = owed !== null && (contract.billing === 'one_time' || !contract.billing) ? Math.max(0, owed - paid) : null
  return { paid, recorded, override, owed, due }
}

/** Sum of payments on a contract and what's left. */
export function usePaid(contract: Row) {
  const { tables } = useStore()
  const payments = (tables.payments ?? []).filter((p) => p.contract_id === contract.id).sort((a, b) => String(b.paid_on).localeCompare(String(a.paid_on)))
  const { paid, override, recorded } = paidFor(contract, tables.payments ?? [])
  const owed = contract.amount === null || contract.amount === undefined ? null : Number(contract.amount)
  // Monthly/per-lesson billing has no fixed total, so "due" only makes sense for one-time amounts.
  const due = owed !== null && (contract.billing === 'one_time' || !contract.billing) ? Math.max(0, owed - paid) : null
  return { payments, paid, owed, due, override, recorded }
}

export function PaymentsDialog({ contract, onClose }: { contract: Row; onClose: () => void }) {
  const { labelFor, reload } = useStore()
  const { payments, paid, owed, due, override, recorded } = usePaid(contract)
  const [ov, setOv] = useState(override === null ? '' : String(override))
  const [ovBusy, setOvBusy] = useState(false)
  const [amount, setAmount] = useState(due && due > 0 ? String(due) : '')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [method, setMethod] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    const n = Number(amount)
    if (!n || n <= 0) { setErr('Enter an amount.'); return }
    setBusy(true); setErr(null)
    try {
      await upsertRow('payments', { contract_id: contract.id, client_id: contract.client_id, paid_on: date, amount: n, method: method || null, notes: notes.trim() || null })
      await reload('payments')
      setAmount(''); setNotes('')
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not save.') } finally { setBusy(false) }
  }
  const saveOverride = async (value: string) => {
    setOvBusy(true); setErr(null)
    try {
      await upsertRow('contracts', { paid_override: value === '' ? null : Number(value) }, contract.id)
      await reload('contracts')
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not save.') } finally { setOvBusy(false) }
  }
  const remove = async (p: Row) => {
    setBusy(true)
    try { await deleteById('payments', p.id); await reload('payments') } finally { setBusy(false) }
  }

  return (
    <Modal title={<>Payments · <em>{String(contract.title)}</em></>} onClose={onClose}
      footer={<><span className="spacer" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="preview-meta">
        <span className="muted">{labelFor('clients', contract.client_id)}</span>
      </div>
      <div className="history-stats">
        <div><span className="stat-num">{fmtMoney(paid) || '$0'}</span><span className="stat-label">Paid</span></div>
        <div><span className="stat-num">{owed !== null ? fmtMoney(owed) : '—'}</span><span className="stat-label">{contract.billing === 'monthly' ? 'Per month' : contract.billing === 'per_lesson' ? 'Per lesson' : 'Contract total'}</span></div>
        {due !== null && <div><span className={`stat-num ${due > 0 ? 'date-warn' : 'good-text'}`}>{fmtMoney(due)}</span><span className="stat-label">Still due</span></div>}
      </div>

      <form className="payment-form" onSubmit={add}>
        <div className="form-field"><label htmlFor="pay-amount">Amount</label><div className="input-prefix"><span>$</span><input id="pay-amount" type="number" inputMode="decimal" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} required /></div></div>
        <div className="form-field"><label htmlFor="pay-date">Date</label><input id="pay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
        <div className="form-field"><label htmlFor="pay-method">Method</label><select id="pay-method" value={method} onChange={(e) => setMethod(e.target.value)}><option value="">—</option>{METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}</select></div>
        <div className="form-field wide"><label htmlFor="pay-notes">Note</label><input id="pay-notes" type="text" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. November lease, check #1042" /></div>
        {err && <p className="field-error wide">{err}</p>}
        <div className="wide" style={{ display: 'flex', justifyContent: 'flex-end' }}><Button type="submit" variant="primary" icon="plus" disabled={busy}>Record payment</Button></div>
      </form>

      <div className="override-row">
        <div className="form-field">
          <label htmlFor="pay-override">Or set amount paid directly</label>
          <div className="input-prefix"><span>$</span><input id="pay-override" type="number" inputMode="decimal" step="0.01" min="0" value={ov} placeholder="blank = total of payments below" onChange={(e) => setOv(e.target.value)} /></div>
          <small className="help">{override !== null ? <>Override is on; recorded payments below ({fmtMoney(recorded)}) are ignored. <button type="button" className="link-btn" onClick={() => { setOv(''); void saveOverride('') }}>Clear override</button></> : 'Useful for payments made before Tack Room, or when you just want to type the total.'}</small>
        </div>
        <Button type="button" onClick={() => void saveOverride(ov)} disabled={ovBusy || ov === (override === null ? '' : String(override))}>{ovBusy ? 'Saving…' : 'Set'}</Button>
      </div>

      <h3 className="history-h">Payment history</h3>
      {payments.length === 0 ? <p className="muted">No payments recorded yet.</p> : (
        <ul className="list">
          {payments.map((p) => (
            <li key={p.id}>
              <span>
                <span className="list-title">{fmtMoney(p.amount)}</span>
                <span className="muted small"> · {fmtDate(p.paid_on)}{p.method ? ` · ${METHODS.find((m) => m.value === p.method)?.label ?? p.method}` : ''}{p.notes ? ` · ${String(p.notes)}` : ''}</span>
              </span>
              <button type="button" className="icon-btn danger" aria-label="Remove payment" disabled={busy} onClick={() => remove(p)}><Icon name="trash" size={15} /></button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
