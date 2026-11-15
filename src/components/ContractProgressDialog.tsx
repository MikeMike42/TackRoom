import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Row } from '../lib/modules'
import { deleteById, upsertRow } from '../lib/api'
import { useStore } from '../lib/store'
import { Button, Icon, Modal, fmtDate } from './ui'
import { lessonSummary } from './LessonsDialog'

/** Checklist of a lesson-package contract: which lessons are done and when. */
export function ContractProgressDialog({ contract, onClose }: { contract: Row; onClose: () => void }) {
  const { tables, labelFor, reload } = useStore()
  const offering = (tables.offerings ?? []).find((o) => o.id === contract.offering_id)
  const lessons = (tables.lessons ?? []).filter((l) => l.offering_id === contract.offering_id).sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
  const completions = (tables.lesson_completions ?? []).filter((c) => c.contract_id === contract.id)
  const extras = completions.filter((c) => !c.lesson_id || !lessons.some((l) => l.id === c.lesson_id))
  const [busy, setBusy] = useState<string | null>(null)
  const [dateFor, setDateFor] = useState<string | null>(null)
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))

  const total = typeof offering?.lessons_included === 'number' ? offering.lessons_included : lessons.length || null

  const mark = async (lessonId: string) => {
    setBusy(lessonId)
    try {
      await upsertRow('lesson_completions', { contract_id: contract.id, client_id: contract.client_id, lesson_id: lessonId, completed_on: date })
      await reload('lesson_completions')
      setDateFor(null)
    } finally { setBusy(null) }
  }
  const unmark = async (c: Row) => {
    setBusy(c.id)
    try {
      await deleteById('lesson_completions', c.id)
      if (c.calendar_event_id) await upsertRow('calendar_events', { status: 'pending' }, String(c.calendar_event_id)).catch(() => undefined)
      await reload('lesson_completions'); await reload('calendar_events')
    } finally { setBusy(null) }
  }

  return (
    <Modal title={String(contract.title)} onClose={onClose} wide
      footer={<><span className="muted small">{completions.length}{total ? ` of ${total}` : ''} lessons done</span><span className="spacer" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <div className="preview-meta">
        <span className="muted">{labelFor('clients', contract.client_id)}</span>
        {offering && <span className="muted">· {String(offering.name)}</span>}
      </div>

      {total ? <div className="progress-bar" aria-hidden="true"><span style={{ width: `${Math.min(100, (completions.length / total) * 100)}%` }} /></div> : null}

      {lessons.length === 0 ? (
        <p className="muted" style={{ marginTop: 14 }}>
          This package has no lessons defined yet. <Link to="/offerings">Add them under Offerings → Lessons</Link>; until then, lessons logged from the calendar show below as unnamed sessions.
        </p>
      ) : (
        <ol className="lesson-list checklist">
          {lessons.map((l, i) => {
            const done = completions.filter((c) => c.lesson_id === l.id)
            return (
              <li key={l.id} className={done.length ? 'done' : ''}>
                <span className="lesson-num">{done.length ? <Icon name="check" size={14} /> : i + 1}</span>
                <div className="lesson-body">
                  <strong>{String(l.name)}</strong>
                  {done.length > 0 && <p className="small good-text">{done.map((d) => fmtDate(d.completed_on)).join(', ')}</p>}
                  {!done.length && lessonSummary(l, offering) ? <p className="muted small">{lessonSummary(l, offering)}</p> : null}
                </div>
                <div className="lesson-actions">
                  {done.length ? (
                    <Button variant="ghost" disabled={busy === done[done.length - 1].id} onClick={() => unmark(done[done.length - 1])}>Undo</Button>
                  ) : dateFor === l.id ? (
                    <span className="inline-date">
                      <input id={`date-${l.id}`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                      <Button variant="primary" disabled={busy === l.id} onClick={() => mark(l.id)}>Mark done</Button>
                      <Button variant="ghost" onClick={() => setDateFor(null)}>Cancel</Button>
                    </span>
                  ) : (
                    <Button onClick={() => setDateFor(l.id)}>Mark done</Button>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {extras.length > 0 && (
        <>
          <h3 style={{ marginTop: 18, marginBottom: 8 }}>Other sessions</h3>
          <ul className="list">
            {extras.map((c) => (
              <li key={c.id}>
                <span>{fmtDate(c.completed_on)}{c.notes ? <span className="muted"> · {String(c.notes)}</span> : null}</span>
                <Button variant="ghost" onClick={() => unmark(c)} disabled={busy === c.id}>Remove</Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  )
}
