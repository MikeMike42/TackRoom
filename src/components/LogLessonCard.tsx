import { useState } from 'react'
import type { Row } from '../lib/modules'
import { upsertRow } from '../lib/api'
import { useStore } from '../lib/store'
import { Button, Icon } from './ui'
import { lessonSummary, linkify } from './LessonsDialog'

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
  const OTHER = '__other__'
  const effectiveLesson = lessonId === OTHER ? '' : lessonId || nextUndone?.id || ''
  const selectValue = lessonId === OTHER ? OTHER : effectiveLesson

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

  // Horse used: approved horses first, then the rest.
  const client = (tables.clients ?? []).find((c) => c.id === clientId)
  const approved = new Set(Array.isArray(client?.approved_horse_ids) ? (client!.approved_horse_ids as string[]) : [])
  const horses = (tables.horses ?? []).filter((h) => h.lease_status !== 'retired').sort((a, b) => Number(approved.has(b.id)) - Number(approved.has(a.id)) || String(a.name).localeCompare(String(b.name)))
  const [horseId, setHorseId] = useState('')
  const [showAll, setShowAll] = useState(false)
  const minutes = event.ends_at ? Math.max(15, Math.round((new Date(String(event.ends_at)).getTime() - new Date(String(event.starts_at)).getTime()) / 60000)) : 60
  const isIntro = /intro|trial|first lesson/i.test(String(event.title))

  const date = new Date(String(event.starts_at))
  const dateLabel = date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
  const dateIso = new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10)

  const log = async (kind: 'package' | 'intro' | 'other') => {
    if (kind === 'package' && !contractId) return
    setBusy(true); setErr(null)
    try {
      await upsertRow('lesson_completions', {
        contract_id: kind === 'package' ? contractId : null, client_id: clientId, lesson_id: kind === 'package' ? effectiveLesson || null : null,
        kind, horse_id: horseId || null, minutes,
        calendar_event_id: event.id, completed_on: dateIso, notes: kind === 'package' && effectiveLesson ? null : String(event.title),
      })
      await upsertRow('calendar_events', { status: 'logged' }, event.id)
      await Promise.all([reload('lesson_completions'), reload('calendar_events')])
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not log.'); setBusy(false) }
  }
  const mark = async (status: 'skipped' | 'no_show') => {
    setBusy(true)
    try { await upsertRow('calendar_events', { status }, event.id); await reload('calendar_events') } finally { setBusy(false) }
  }
  const skip = () => mark('skipped')
  const assign = async () => {
    if (!assignTo) return
    setBusy(true)
    try { await upsertRow('calendar_events', { client_id: assignTo, matched_how: 'manual' }, event.id); await reload('calendar_events') } finally { setBusy(false) }
  }

  // Unmatched: ask who it was, or create them.
  const guessName = (title: string) => {
    const m = title.match(/^\s*([A-Za-z][A-Za-z'.-]+(?:\s+[A-Za-z][A-Za-z'.-]+){0,3})\s*[:\-–—|]/)
    if (m) return m[1].trim()
    if (/intro|new rider|first lesson|trial/i.test(title)) { const w = title.match(/^\s*([A-Z][a-z'.-]+(?:\s+[A-Z][a-z'.-]+){1,2})/); if (w) return w[1] }
    return ''
  }
  const [newRider, setNewRider] = useState(() => guessName(String(event.title)))
  const createRider = async () => {
    const name = newRider.trim(); if (!name) return
    setBusy(true); setErr(null)
    try {
      const c = await upsertRow('clients', { full_name: name, rider_level: 'beginner' })
      await upsertRow('calendar_events', { client_id: c.id, matched_how: 'manual' }, event.id)
      await Promise.all([reload('clients'), reload('calendar_events')])
    } catch (e) { setErr(e instanceof Error ? e.message : 'Could not add rider.') } finally { setBusy(false) }
  }
  if (!clientId) {
    return (
      <div className="log-card">
        <div className="log-head">
          <span className="log-date">{dateLabel}</span>
          <strong>{String(event.title)}</strong>
        </div>
        {newRider && (
          <div className="log-row new-rider">
            <span className="small">Looks like a new rider.</span>
            <div className="log-inline">
              <input aria-label="New rider name" type="text" value={newRider} onChange={(e) => setNewRider(e.target.value)} />
              <Button variant="primary" onClick={createRider} disabled={busy || !newRider.trim()}>Add as rider</Button>
            </div>
          </div>
        )}
        <div className="log-row">
          <span className="small muted">{newRider ? 'Or an existing rider:' : 'Who was this for?'}</span>
          <div className="log-inline">
            <select aria-label="Rider" value={assignTo} onChange={(e) => setAssignTo(e.target.value)}>
              <option value="">Choose rider…</option>
              {(tables.clients ?? []).map((c) => <option key={c.id} value={c.id}>{String(c.full_name)}</option>)}
            </select>
            <Button onClick={assign} disabled={!assignTo || busy}>Assign</Button>
          </div>
          {!newRider && (
            <div className="log-inline">
              <input aria-label="New rider name" type="text" value={newRider} onChange={(e) => setNewRider(e.target.value)} placeholder="New rider's name" />
              <Button onClick={createRider} disabled={busy || !newRider.trim()}>Add as rider</Button>
            </div>
          )}
          {err && <p className="field-error">{err}</p>}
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
        <p className="muted small">No package on file{isIntro ? '' : ' — log as an intro or other session'}.</p>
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
            <select aria-label="Lesson completed" value={selectValue} onChange={(e) => setLessonId(e.target.value)}>
              {lessons.length === 0 && <option value="">Unnamed session — "{String(pkgName)}" has no lessons defined yet</option>}
              {lessons.map((l, i) => <option key={l.id} value={l.id}>{i + 1}. {String(l.name)}{doneIds.has(l.id) ? ' ✓' : ''}</option>)}
              {lessons.length > 0 && <option value={OTHER}>Other / unnamed session</option>}
            </select>
          )}
          {Boolean(contract?.offering_id) && lessons.length === 0 && (
            <p className="muted small">Lessons are defined per package under Offerings → <strong>{String(pkgName)}</strong> → Lessons. If the lessons are on a different package, edit the contract and change its Package.</p>
          )}
        </div>
      )}
      {(() => {
        const l = lessons.find((x) => x.id === effectiveLesson)
        const sum = l ? lessonSummary(l, (tables.offerings ?? []).find((o) => o.id === contract?.offering_id)) : ''
        if (!sum) return null
        const short = sum.length > 160 && !showAll ? sum.slice(0, 160).replace(/\s+\S*$/, '') + '…' : sum
        return <div className="muted small log-concepts">{linkify(short)}{sum.length > 160 && <button type="button" className="link-btn" onClick={() => setShowAll(!showAll)}>{showAll ? ' less' : ' more'}</button>}</div>
      })()}
      <div className="log-row">
        <select aria-label="Horse used" value={horseId} onChange={(e) => setHorseId(e.target.value)}>
          <option value="">Horse used…</option>
          {horses.map((h) => <option key={h.id} value={h.id}>{String(h.name)}{approved.has(h.id) ? ' ✓' : ''}</option>)}
        </select>
        <span className="muted small">{minutes} min</span>
      </div>
      {err && <p className="field-error">{err}</p>}
      <div className="log-actions">
        <Button variant="ghost" onClick={() => mark('no_show')} disabled={busy}>No show</Button>
        <Button variant="ghost" onClick={skip} disabled={busy}>Skip</Button>
        {contracts.length === 0 || isIntro ? (
          <>
            {!isIntro && <Button onClick={() => log('other')} disabled={busy}>Log session</Button>}
            <Button variant="primary" icon="check" onClick={() => log('intro')} disabled={busy}>Log intro lesson</Button>
          </>
        ) : null}
        {contracts.length > 0 && <Button variant={isIntro ? 'subtle' : 'primary'} icon="check" onClick={() => log('package')} disabled={busy || !contractId}>Log lesson</Button>}
      </div>
    </div>
  )
}
