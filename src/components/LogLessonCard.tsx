import { useState } from 'react'
import type { Row } from '../lib/modules'
import { upsertRow } from '../lib/api'
import { useStore } from '../lib/store'
import { Button, Icon } from './ui'
import { lessonSummary } from './LessonsDialog'

/**
 * One finished calendar event that needs a decision:
 * which lesson did this rider complete (on which contract)? Or skip it.
 */
export function LogLessonCard({ event }: { event: Row }) {
  const { tables, labelFor, reload } = useStore()
  const clientId = event.client_id ? String(event.client_id) : ''
  const contracts = (tables.contracts ?? []).filter((c) => c.client_id === clientId && c.contract_type === 'lesson_package' && ['signed', 'active', 'sent', 'draft'].includes(String(c.status)))
  const [contractId, setContractId] = useState(contracts.length === 1 ? contracts[0].id : contracts.find((c) => c.status === 'active')?.id ?? contracts[0]?.id ?? '')
  const [lessonId, setLessonId] = useState('')
  const [assignTo, setAssignTo] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const contract = contracts.find((c) => c.id === contractId)
  const lessons = contract ? (tables.lessons ?? []).filter((l) => l.offering_id === contract.offering_id).sort((a, b) => Number(a.sort_order) - Number(b.sort_order)) : []
  const doneIds = new Set((tables.lesson_completions ?? []).filter((c) => c.contract_id === contractId).map((c) => String(c.lesson_id)))
  const nextUndone = lessons.find((l) => !doneIds.has(l.id))
  const effectiveLesson = lessonId || nextUndone?.id || ''

  const packages = (tables.offerings ?? []).filter((o) => o.category === 'lesson_package').sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
  const lessonCount = (offeringId: string) => (tables.lessons ?? []).filter((l) => l.offering_id === offeringId).length
  const pkgName = contract?.offering_id ? labelFor('offerings', contract.offering_id) : ''
  const [pkg, setPkg] = useState('')
  const setPackage = async () => {
    if (!contract || !pkg) return
    setBusy(true); setErr(null)
    try { await upsertRow('contracts', { offering_id: pkg }, contract.id); await reload('contracts') }
    catch (e) { setErr(e instanceof Error ? e.message : 'Could not save.') } finally { setBusy(false) }
  }

  const date = new Date(String(event.starts_at))
  const dateLabel = date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  const dateIso = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

  const log = async () => {
    if (!contractId) return
    setBusy(true); setErr(null)
    try {
      await upsertRow('lesson_completions', {
        contract_id: contractId, client_id: clientId, lesson_id: effectiveLesson || null,
        calendar_event_id: event.id, completed_on: dateIso, notes: effectiveLesson ? null : String(event.title),
      })
      await upsertRow('calendar_events', { status: 'logged' }, event.id)
      await Promise.all([reload('lesson_completions'), reload('calendar_events')])
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not log.'); setBusy(false) }
  }
  const skip = async () => {
    setBusy(true)
    try { await upsertRow('calendar_events', { status: 'skipped' }, event.id); await reload('calendar_events') } finally { setBusy(false) }
  }
  const assign = async () => {
    if (!assignTo) return
    setBusy(true)
    try { await upsertRow('calendar_events', { client_id: assignTo, matched_how: 'manual' }, event.id); await reload('calendar_events') } finally { setBusy(false) }
  }

  // Unmatched: ask who it was.
  if (!clientId) {
    return (
      <div className="log-card">
        <div className="log-head">
          <span className="log-date">{dateLabel}</span>
          <strong>{String(event.title)}</strong>
        </div>
        <p className="muted small">Who was this for? Pick a rider, or skip if it wasn't a lesson. To match automatically next time, add this wording under the rider's "Also appears on the calendar as".</p>
        <div className="log-row">
          <select aria-label="Rider" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
            <option value="">Choose rider…</option>
            {(tables.clients ?? []).map((c) => <option key={c.id} value={c.id}>{String(c.full_name)}</option>)}
          </select>
          <Button variant="primary" onClick={assign} disabled={!assignTo || busy}>Assign</Button>
          <Button variant="ghost" onClick={skip} disabled={busy}>Not a lesson</Button>
        </div>
      </div>
    )
  }

  return (
    <div className="log-card">
      <div className="log-head">
        <span className="log-date">{dateLabel}</span>
        <strong>{labelFor('clients', clientId)}</strong>
        <span className="muted small">{String(event.title)}</span>
      </div>

      {contracts.length === 0 ? (
        <p className="muted small"><Icon name="alert" size={14} /> No lesson-package contract for this rider. Add one under Contracts, or skip.</p>
      ) : (
        <div className="log-row">
          {contracts.length > 1 && (
            <select aria-label="Contract" value={contractId} onChange={(e) => { setContractId(e.target.value); setLessonId('') }}>
              {contracts.map((c) => <option key={c.id} value={c.id}>{String(c.title)}</option>)}
            </select>
          )}
          {contract && !contract.offering_id ? (
            <>
              <p className="muted small"><Icon name="alert" size={14} /> <strong>{String(contract.title)}</strong> has no package set, so there's no lesson list to pick from. Choose the package it was sold under:</p>
              <select aria-label="Package" value={pkg} onChange={(e) => setPkg(e.target.value)}>
                <option value="">Choose package…</option>
                {packages.map((o) => <option key={o.id} value={o.id}>{String(o.name)}{lessonCount(o.id) ? ` (${lessonCount(o.id)} lessons)` : ' (no lessons yet)'}</option>)}
              </select>
              <Button onClick={setPackage} disabled={!pkg || busy}>Save to contract</Button>
            </>
          ) : (
            <select aria-label="Lesson completed" value={effectiveLesson} onChange={(e) => setLessonId(e.target.value)}>
              {lessons.length === 0 && <option value="">Unnamed session — "{String(pkgName)}" has no lessons defined yet</option>}
              {lessons.map((l, i) => <option key={l.id} value={l.id}>{i + 1}. {String(l.name)}{doneIds.has(l.id) ? ' ✓' : ''}</option>)}
              {lessons.length > 0 && <option value="">Other / unnamed session</option>}
            </select>
          )}
          {contract && contract.offering_id && lessons.length === 0 && (
            <p className="muted small">Lessons are defined per package under Offerings → <strong>{String(pkgName)}</strong> → Lessons. If the lessons are on a different package, edit the contract and change its Package.</p>
          )}
        </div>
      )}
      {(() => { const l = lessons.find((x) => x.id === effectiveLesson); const sum = l ? lessonSummary(l, (tables.offerings ?? []).find((o) => o.id === contract?.offering_id)) : ''; return sum ? <p className="muted small log-concepts">{sum}</p> : null })()}
      {err && <p className="field-error">{err}</p>}
      <div className="log-actions">
        <Button variant="ghost" onClick={skip} disabled={busy}>Skip</Button>
        <Button variant="primary" icon="check" onClick={log} disabled={busy || !contractId}>Log lesson</Button>
      </div>
    </div>
  )
}
