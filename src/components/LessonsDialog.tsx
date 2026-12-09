import { useMemo, useState, type ReactNode } from 'react'
import type { Row } from '../lib/modules'
import { deleteById, swapOrder, upsertRow } from '../lib/api'
import { useStore } from '../lib/store'
import { Button, Icon, Modal } from './ui'

type Extra = Record<string, string>
/** Spreadsheet exports sometimes carry literal <br> and other tags inside cells. */
export const cleanCell = (v: string) => v.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+\n/g, '\n').trim()
const extraOf = (l: Row): Extra => (l.extra && typeof l.extra === 'object' ? (l.extra as Extra) : {})
export const columnsOf = (offering: Row | undefined): string[] => (Array.isArray(offering?.lesson_columns) ? (offering!.lesson_columns as string[]) : [])

/**
 * Lesson plan for one package. The columns come from whatever spreadsheet she
 * pastes in (first row = headers); one column is the lesson name, the rest are
 * kept as-is and shown in the table.
 */
export function LessonsDialog({ offering: initial, onClose }: { offering: Row; onClose: () => void }) {
  const { tables, reload } = useStore()
  // Always read the live row: the one passed in is a snapshot from before any import.
  const offering = (tables.offerings ?? []).find((o) => o.id === initial.id) ?? initial
  const lessons = (tables.lessons ?? []).filter((l) => l.offering_id === offering.id).sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
  const columns = columnsOf(offering)
  const [mode, setMode] = useState<'view' | 'import' | 'edit' | 'new'>(lessons.length ? 'view' : 'import')
  const [editRow, setEditRow] = useState<Row | null>(null)
  const [draft, setDraft] = useState<{ name: string; extra: Extra }>({ name: '', extra: {} })
  const [paste, setPaste] = useState('')
  const [nameCol, setNameCol] = useState<number>(0)
  const [replace, setReplace] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const expected = typeof offering.lessons_included === 'number' ? offering.lessons_included : null

  /* ---------- Paste parsing: first row = column names ---------- */
  const delimiter = useMemo<'\t' | '|' | ',' | null>(() => {
    const lines = paste.split(/\r?\n/).filter((l) => l.trim())
    if (!lines.length) return null
    const count = (d: string) => lines.reduce((n, l) => n + l.split(d).length - 1, 0)
    if (count('\t') >= lines.length) return '\t'
    if (count('|') >= lines.length) return '|'
    if (count(',') >= lines.length) return ','
    return null
  }, [paste])

  const grid = useMemo(() => {
    if (!delimiter) return null
    const rows = paste.split(/\r?\n/).map((line) => (delimiter === '|' ? line.replace(/^\s*\|/, '').replace(/\|\s*$/, '') : line).split(delimiter).map((c) => cleanCell(c.trim().replace(/^"(.*)"$/, '$1'))))
    while (rows.length && rows[rows.length - 1].every((c) => !c)) rows.pop()
    if (!rows.length) return null
    const width = Math.max(...rows.map((r) => r.length))
    const padded = rows.map((r) => [...r, ...Array(width - r.length).fill('')])
    let header = padded[0]
    let body = padded.slice(1)
    // Drop a leading numbering column (blank header, numeric cells).
    const drop = new Set<number>()
    header.forEach((h, i) => {
      if (!h.trim() && body.every((r) => /^\d*$/.test(r[i] ?? ''))) drop.add(i)
      else if (!h.trim()) header[i] = `Column ${i + 1}`
    })
    header = header.filter((_, i) => !drop.has(i))
    body = body.filter((r) => r.some(Boolean)).map((r) => r.filter((_, i) => !drop.has(i)))
    // Duplicate header names would overwrite each other's cells; number them.
    const seen = new Map<string, number>()
    header = header.map((h) => {
      const key = h.toLowerCase()
      const n = (seen.get(key) ?? 0) + 1
      seen.set(key, n)
      return n === 1 ? h : `${h} (${n})`
    })
    return { header, body }
  }, [paste, delimiter])

  const guessedNameCol = useMemo(() => {
    if (!grid) return 0
    const i = grid.header.findIndex((h) => /topic|lesson|name|title/i.test(h))
    return i >= 0 ? i : 0
  }, [grid])
  const effectiveNameCol = grid && nameCol < grid.header.length ? nameCol : guessedNameCol

  const importRows = async () => {
    if (!grid || !grid.body.length) return
    setBusy(true); setErr(null)
    try {
      const nameHeader = grid.header[effectiveNameCol]
      const otherCols = grid.header.filter((_, i) => i !== effectiveNameCol)
      if (replace) {
        for (const l of lessons) await deleteById('lessons', l.id)
      }
      let order = replace ? 1 : lessons.reduce((m, l) => Math.max(m, Number(l.sort_order ?? 0)), 0) + 1
      for (const r of grid.body) {
        const name = r[effectiveNameCol] || `Lesson ${order}`
        const extra: Extra = {}
        grid.header.forEach((h, i) => { if (i !== effectiveNameCol && r[i]) extra[h] = r[i] })
        await upsertRow('lessons', { offering_id: offering.id, sort_order: order++, name, extra })
      }
      const mergedCols = replace ? otherCols : Array.from(new Set([...columns, ...otherCols]))
      await upsertRow('offerings', { lesson_columns: mergedCols, lessons_included: offering.lessons_included ?? (replace ? grid.body.length : null) }, offering.id)
      await Promise.all([reload('lessons'), reload('offerings')])
      setPaste(''); setMode('view')
      void nameHeader
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Import failed.') } finally { setBusy(false) }
  }

  /* ---------- Single-row edit / add ---------- */
  const startEdit = (l: Row) => { setEditRow(l); setDraft({ name: String(l.name ?? ''), extra: { ...extraOf(l) } }); setMode('edit'); setErr(null) }
  const startNew = () => { setEditRow(null); setDraft({ name: '', extra: {} }); setMode('new'); setErr(null) }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!draft.name.trim()) return
    setBusy(true); setErr(null)
    const extra: Extra = {}
    for (const [k, v] of Object.entries(draft.extra)) if (v.trim()) extra[k] = v.trim()
    try {
      if (mode === 'new') {
        const order = lessons.reduce((m, l) => Math.max(m, Number(l.sort_order ?? 0)), 0) + 1
        await upsertRow('lessons', { offering_id: offering.id, sort_order: order, name: draft.name.trim(), extra })
      } else if (editRow) {
        await upsertRow('lessons', { name: draft.name.trim(), extra }, editRow.id)
      }
      await reload('lessons'); setMode('view')
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not save.') } finally { setBusy(false) }
  }
  const move = async (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= lessons.length) return
    await swapOrder('lessons', lessons[i], lessons[j]); await reload('lessons')
  }
  const remove = async (l: Row) => {
    setBusy(true)
    try { await deleteById('lessons', l.id); await reload('lessons') } finally { setBusy(false); setConfirmId(null) }
  }

  const form = (
    <form className="lesson-new" onSubmit={save}>
      <div className="form-grid">
        <div className="form-field wide"><label htmlFor="lesson-name">Lesson</label><input id="lesson-name" type="text" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus required /></div>
        {columns.map((c) => (
          <div key={c} className="form-field wide"><label htmlFor={`col-${c}`}>{c}</label><textarea id={`col-${c}`} rows={2} value={draft.extra[c] ?? ''} onChange={(e) => setDraft({ ...draft, extra: { ...draft.extra, [c]: e.target.value } })} /></div>
        ))}
      </div>
      {err && <p className="field-error">{err}</p>}
      <div className="lesson-form-actions">
        {mode === 'edit' && editRow && <Button type="button" variant="danger" icon="trash" onClick={() => remove(editRow).then(() => setMode('view'))} disabled={busy}>Remove</Button>}
        <span className="spacer" />
        <Button type="button" onClick={() => setMode('view')}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || !draft.name.trim()}>Save</Button>
      </div>
    </form>
  )

  return (
    <Modal title={<>Lesson plan · <em>{String(offering.name)}</em></>} onClose={onClose} wide full
      footer={<><span className="muted small">{lessons.length}{expected ? ` of ${expected}` : ''} lesson{lessons.length === 1 ? '' : 's'}</span><span className="spacer" /><Button variant="primary" onClick={onClose}>Done</Button></>}>

      {mode === 'import' && (
        <div className="lesson-new">
          <p className="small">Copy the table from your spreadsheet <strong>including the header row</strong> and paste below.</p>
          <textarea id="lesson-paste" rows={5} className="mono paste-box" value={paste} onChange={(e) => { setPaste(e.target.value); setNameCol(-1) }} />
          {paste.trim() && !delimiter && <p className="field-error">Couldn't find columns. Copy the cells from the spreadsheet itself (not a screenshot or PDF) so each column is separated by a tab.</p>}
          {grid && <p className="muted small">Found <strong>{grid.header.length} columns</strong> ({grid.header.join(', ')}) and <strong>{grid.body.length} rows</strong>{delimiter !== '\t' ? `, separated by "${delimiter}"` : ''}.</p>}
          {grid && grid.body.length > 0 && (
            <>
              <div className="import-opts">
                <label htmlFor="name-col">Which column is the lesson name?</label>
                <select id="name-col" value={effectiveNameCol} onChange={(e) => setNameCol(Number(e.target.value))}>
                  {grid.header.map((h, i) => <option key={i} value={i}>{h}</option>)}
                </select>
                {lessons.length > 0 && (
                  <label className="check small"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /><span>Replace the {lessons.length} existing lesson{lessons.length === 1 ? '' : 's'}</span></label>
                )}
              </div>
              <div className="table-wrap plan preview">
                <table>
                  <thead><tr><th>#</th>{grid.header.map((h, i) => <th key={i} className={i === effectiveNameCol ? 'name-col' : ''}>{h}{i === effectiveNameCol ? ' (name)' : ''}</th>)}</tr></thead>
                  <tbody>{grid.body.slice(0, 5).map((r, ri) => <tr key={ri} className="static"><td className="num">{ri + 1}</td>{r.map((c, ci) => <td key={ci} className="wrap">{c}</td>)}</tr>)}</tbody>
                </table>
                {grid.body.length > 5 && <p className="muted small" style={{ padding: '6px 12px' }}>…and {grid.body.length - 5} more</p>}
              </div>
            </>
          )}
          {grid && grid.body.length === 0 && paste.trim() && <p className="muted small">Only a header row found. Include the lesson rows under it.</p>}
          {err && <p className="field-error">{err}</p>}
          <div className="lesson-form-actions">
            <span className="spacer" />
            {lessons.length > 0 && <Button type="button" onClick={() => setMode('view')}>Cancel</Button>}
            <Button variant="primary" onClick={importRows} disabled={busy || !grid?.body.length}>{busy ? 'Importing…' : `Import ${grid?.body.length || ''} lesson${grid?.body.length === 1 ? '' : 's'}`}</Button>
          </div>
        </div>
      )}

      {(mode === 'edit' || mode === 'new') && form}

      {mode === 'view' && lessons.length > 0 && (
        <div className="table-wrap plan">
          <table>
            <thead><tr><th>#</th><th>Lesson</th>{columns.map((c) => <th key={c}>{c}</th>)}<th /></tr></thead>
            <tbody>
              {lessons.map((l, i) => {
                const ex = extraOf(l)
                return (
                  <tr key={l.id} className="static">
                    <td className="num">{i + 1}</td>
                    <td className="title-cell">{String(l.name)}</td>
                    {columns.map((c) => <td key={c} className="wrap">{linkify(cleanCell(ex[c] ?? ''))}</td>)}
                    <td className="row-actions">
                      {confirmId === l.id ? (
                        <span className="confirm-row small"><span>Remove?</span><Button variant="danger" disabled={busy} onClick={() => remove(l)}>Yes</Button><Button variant="ghost" onClick={() => setConfirmId(null)}>No</Button></span>
                      ) : (
                        <span className="lesson-actions">
                          <button className="icon-btn" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="up" size={16} /></button>
                          <button className="icon-btn" aria-label="Move down" disabled={i === lessons.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={16} /></button>
                          <button className="icon-btn" aria-label="Edit" onClick={() => startEdit(l)}><Icon name="edit" size={16} /></button>
                          <button className="icon-btn danger" aria-label="Remove" onClick={() => setConfirmId(l.id)}><Icon name="trash" size={16} /></button>
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {mode === 'view' && (
        <div className="lesson-form-actions" style={{ marginTop: 12 }}>
          <Button icon="copy" onClick={() => { setMode('import'); setErr(null) }}>Import from spreadsheet</Button>
          <Button icon="plus" onClick={startNew}>Add a row</Button>
          {columns.length > 0 && <span className="muted small">Columns: {columns.join(', ')}</span>}
        </div>
      )}
    </Modal>
  )
}

/** One-line summary of a lesson's extra columns, for the progress and log views. */
export function lessonSummary(l: Row, offering?: Row): string {
  const ex = extraOf(l)
  const cols = columnsOf(offering).filter((c) => ex[c])
  const keys = cols.length ? cols : Object.keys(ex)
  return keys.map((k) => cleanCell(ex[k])).join('\n')
}

/** Turn bare URLs into links and keep line breaks. */
export function linkify(text: string): ReactNode {
  if (!text) return <span className="muted">—</span>
  return text.split('\n').map((line, li) => (
    <span key={li} className="line">
      {line.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
        /^https?:\/\//.test(part)
          ? <a key={i} href={part} target="_blank" rel="noopener noreferrer">{part.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40)}{part.length > 48 ? '…' : ''}</a>
          : <span key={i}>{part}</span>,
      )}
    </span>
  ))
}
