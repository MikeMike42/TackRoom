import { useState } from 'react'
import type { Module, Row } from '../lib/modules'
import { saveRow, deleteRow } from '../lib/api'
import { useStore } from '../lib/store'
import { FieldEditor } from './fields'
import { Button, Modal } from './ui'
import { RiderHistory } from './RiderHistoryDialog'
import { HorseLog } from './HorseLog'

type Props = { mod: Module; row: Row | null; onClose: () => void; initialTab?: 'details' | 'history' }

export function RecordForm({ mod, row, onClose, initialTab }: Props) {
  const { reload, tables } = useStore()
  const [values, setValuesRaw] = useState<Record<string, unknown>>(() => {
    const v: Record<string, unknown> = {}
    for (const f of mod.fields) {
      v[f.key] = row ? row[f.key] : f.type === 'boolean' ? true : f.type === 'tags' ? [] : f.type === 'select' && f.required ? f.options?.[0]?.value ?? '' : f.type === 'date' && f.key === 'start_date' ? new Date().toISOString().slice(0, 10) : ''
    }
    return mod.derive ? mod.derive(v, { tables, isNew: !row }) : v
  })
  const setValues = (fn: (s: Record<string, unknown>) => Record<string, unknown>) =>
    setValuesRaw((s) => { const next = fn(s); return mod.derive ? mod.derive(next, { tables, isNew: !row }) : next })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const hasHistory = (mod.key === 'clients' || mod.key === 'horses') && Boolean(row)
  const historyLabel = mod.key === 'horses' ? 'Care log' : 'History'
  const [tab, setTab] = useState<'details' | 'history'>(initialTab ?? 'details')

  const visible = mod.fields.filter((f) => !f.readOnly && (!f.showWhen || f.showWhen.in.includes(String(values[f.showWhen.field] ?? ''))))

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true); setError(null)
    try {
      await saveRow(mod, values, row?.id)
      await reload(mod.key)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.')
      setSaving(false)
    }
  }

  const remove = async () => {
    if (!row) return
    setSaving(true)
    try {
      await deleteRow(mod, row)
      await reload(mod.key)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.')
      setSaving(false)
    }
  }

  return (
    <Modal title={row ? `Edit ${mod.singular.toLowerCase()}` : `New ${mod.singular.toLowerCase()}`} onClose={onClose} wide
      footer={tab === 'history' ? <><span className="spacer" /><Button type="button" variant="primary" onClick={onClose}>Done</Button></> :
        <>
          {row && !confirmDelete && <Button type="button" variant="danger" icon="trash" onClick={() => setConfirmDelete(true)}>Delete</Button>}
          {row && confirmDelete && (
            <span className="confirm-row">
              <span>Delete this {mod.singular.toLowerCase()} for good?</span>
              <Button type="button" variant="danger" onClick={remove} disabled={saving}>Yes, delete</Button>
              <Button type="button" onClick={() => setConfirmDelete(false)}>Keep it</Button>
            </span>
          )}
          <span className="spacer" />
          <Button type="button" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="record-form" variant="primary" disabled={saving}>{saving ? 'Saving…' : row ? 'Save changes' : `Add ${mod.singular.toLowerCase()}`}</Button>
        </>
      }
    >
      {hasHistory && (
        <div className="md-tabs tabs form-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'details'} className={tab === 'details' ? 'on' : ''} onClick={() => setTab('details')}>Details</button>
          <button type="button" role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>{historyLabel}</button>
        </div>
      )}
      {hasHistory && tab === 'history' && row && (mod.key === 'horses' ? <HorseLog horse={row} /> : <RiderHistory rider={row} />)}
      <form id="record-form" className="form-grid" onSubmit={submit} hidden={hasHistory && tab === 'history'}>
        {visible.map((f) => (
          <div key={f.key} className={`form-field ${f.wide ? 'wide' : ''}`}>
            <label htmlFor={`f-${f.key}`}>{f.label}{f.required && <span className="req" aria-hidden="true"> *</span>}</label>
            <FieldEditor field={f} value={values[f.key]} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} moduleKey={mod.key} />
            {f.help && <small className="help">{f.help}</small>}
          </div>
        ))}
        {error && <p className="field-error wide">{error}</p>}
      </form>
    </Modal>
  )
}
