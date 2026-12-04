import { useMemo, useState } from 'react'
import type { Row } from '../lib/modules'
import { deleteById, documentUrl, removeDocument, upsertRow } from '../lib/api'
import { supabase, DOCUMENTS_BUCKET } from '../lib/supabase'
import { useStore } from '../lib/store'
import { CARE_KINDS, INTERVALS, kindLabel, predict, type Attachment, type CareKind } from '../lib/care'
import { Button, Icon, Modal, Pill, fmtDate, fmtMoney } from './ui'

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

/* ---------- Predictions summary (used in the horse log and on the dashboard) ---------- */
export function DueBadge({ p }: { p: ReturnType<typeof predict> }) {
  if (p.status === 'none') return <Pill tone="neutral">No {kindLabel(p.kind).toLowerCase()} logged</Pill>
  const tone = p.status === 'overdue' ? 'bad' : p.status === 'due' ? 'warn' : 'good'
  const text = p.status === 'overdue' ? `Overdue since ${fmtDate(p.to)}` : p.status === 'due' ? `Due now (by ${fmtDate(p.to)})` : `Next ${fmtDate(p.from)} – ${fmtDate(p.to)}`
  return <Pill tone={tone}>{text}</Pill>
}

/* ---------- The log inside a horse's record ---------- */
export function HorseLog({ horse }: { horse: Row }) {
  const { tables, reload, profiles } = useStore()
  const entries = useMemo(() => (tables.horse_care ?? []).filter((e) => e.horse_id === horse.id).sort((a, b) => String(b.done_on).localeCompare(String(a.done_on))), [tables.horse_care, horse.id])
  const providers = (tables.care_providers ?? []).filter((p) => p.active !== false)
  const [editing, setEditing] = useState<Row | 'new' | null>(null)
  const [filter, setFilter] = useState<string>('')
  const [manageProviders, setManageProviders] = useState(false)
  const [confirm, setConfirm] = useState<Row | null>(null)

  const farrier = predict('farrier', entries)
  const deworm = predict('deworming', entries)
  const shown = filter ? entries.filter((e) => e.kind === filter) : entries

  const who = (e: Row) => {
    if (e.done_by_me) { const p = e.created_by ? profiles[String(e.created_by)] : null; return p?.full_name || 'Me' }
    if (e.provider_id) { const p = providers.find((x) => x.id === e.provider_id) ?? (tables.care_providers ?? []).find((x) => x.id === e.provider_id); return p ? `${String(p.name)}${p.practice ? ` · ${String(p.practice)}` : ''}` : '' }
    return e.provider_other ? String(e.provider_other) : ''
  }

  return (
    <div className="horse-log">
      <div className="due-row">
        <div className="due-card"><span className="due-kind"><Icon name="horse" size={14} /> Farrier</span><DueBadge p={farrier} />{farrier.last && <span className="muted small">Last {fmtDate(farrier.last)}</span>}</div>
        <div className="due-card"><span className="due-kind"><Icon name="alert" size={14} /> Deworming</span><DueBadge p={deworm} />{deworm.last && <span className="muted small">Last {fmtDate(deworm.last)}</span>}</div>
      </div>

      <div className="log-toolbar">
        <select aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">All entries</option>
          {CARE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
        <span className="spacer" />
        <Button onClick={() => setManageProviders(true)}>Providers</Button>
        <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Log entry</Button>
      </div>

      {shown.length === 0 ? <p className="muted">No entries{filter ? ` for ${kindLabel(filter).toLowerCase()}` : ''} yet.</p> : (
        <ul className="log-list">
          {shown.map((e) => {
            const atts = (Array.isArray(e.attachments) ? e.attachments : []) as Attachment[]
            return (
              <li key={e.id} className="log-entry" onClick={() => setEditing(e)}>
                <div className="log-when"><span className="mono">{fmtDate(e.done_on)}</span></div>
                <div className="log-main">
                  <div className="log-line"><Pill tone={e.kind === 'vet' ? 'bad' : e.kind === 'farrier' ? 'info' : e.kind === 'deworming' ? 'warn' : 'neutral'}>{kindLabel(e.kind)}</Pill>{e.product ? <strong>{String(e.product)}</strong> : null}{who(e) && <span className="muted">{who(e)}</span>}{e.cost !== null && e.cost !== undefined ? <span className="num">{fmtMoney(e.cost)}</span> : null}</div>
                  {e.notes ? <p className="small log-notes">{String(e.notes)}</p> : null}
                  {atts.length > 0 && (
                    <div className="att-row" onClick={(ev) => ev.stopPropagation()}>
                      {atts.map((a) => <AttachmentLink key={a.path} a={a} />)}
                    </div>
                  )}
                </div>
                <button className="icon-btn danger" aria-label="Delete entry" onClick={(ev) => { ev.stopPropagation(); setConfirm(e) }}><Icon name="trash" size={15} /></button>
              </li>
            )
          })}
        </ul>
      )}

      {editing && <EntryDialog horse={horse} entry={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {manageProviders && <ProvidersDialog onClose={() => setManageProviders(false)} />}
      {confirm && (
        <Modal title="Delete this entry?" onClose={() => setConfirm(null)}
          footer={<><span className="spacer" /><Button onClick={() => setConfirm(null)}>Keep</Button><Button variant="danger" onClick={async () => {
            const atts = (Array.isArray(confirm.attachments) ? confirm.attachments : []) as Attachment[]
            for (const a of atts) await removeDocument(a.path).catch(() => undefined)
            await deleteById('horse_care', confirm.id); await reload('horse_care'); setConfirm(null)
          }}>Delete</Button></>}>
          <p>{kindLabel(confirm.kind)} on {fmtDate(confirm.done_on)}{Array.isArray(confirm.attachments) && (confirm.attachments as Attachment[]).length ? ', including its attachments' : ''}.</p>
        </Modal>
      )}
    </div>
  )
}

function AttachmentLink({ a }: { a: Attachment }) {
  return (
    <button type="button" className="att" onClick={async () => { try { window.open(await documentUrl(a.path), '_blank', 'noopener') } catch { /* ignore */ } }} title={a.name}>
      <Icon name={a.type.startsWith('image/') ? 'copy' : 'file-signature'} size={13} /> <span>{a.name}</span>
    </button>
  )
}

/* ---------- Add / edit entry ---------- */
function EntryDialog({ horse, entry, onClose }: { horse: Row; entry: Row | null; onClose: () => void }) {
  const { tables, reload } = useStore()
  const providers = (tables.care_providers ?? []).filter((p) => p.active !== false)
  const [kind, setKind] = useState<CareKind>((entry?.kind as CareKind) ?? 'farrier')
  const [date, setDate] = useState(entry ? String(entry.done_on) : today())
  const [whoSel, setWhoSel] = useState<string>(entry ? (entry.done_by_me ? 'me' : entry.provider_id ? String(entry.provider_id) : entry.provider_other ? 'other' : '') : '')
  const [other, setOther] = useState(entry ? String(entry.provider_other ?? '') : '')
  const [product, setProduct] = useState(entry ? String(entry.product ?? '') : '')
  const [cost, setCost] = useState(entry && entry.cost !== null && entry.cost !== undefined ? String(entry.cost) : '')
  const [notes, setNotes] = useState(entry ? String(entry.notes ?? '') : '')
  const [atts, setAtts] = useState<Attachment[]>(entry && Array.isArray(entry.attachments) ? (entry.attachments as Attachment[]) : [])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const relevant = providers.filter((p) => (kind === 'farrier' ? p.kind === 'farrier' : kind === 'vet' || kind === 'vaccination' || kind === 'dental' ? p.kind === 'vet' : true))
  const interval = INTERVALS[kind]

  const upload = async (files: FileList | null) => {
    if (!files?.length) return
    setUploading(true); setErr(null)
    try {
      const added: Attachment[] = []
      for (const f of Array.from(files)) {
        if (f.size > 25 * 1024 * 1024) { setErr(`${f.name} is over 25 MB.`); continue }
        const safe = f.name.replace(/[^\w.\-]+/g, '_')
        const path = `care/${horse.id}/${crypto.randomUUID()}-${safe}`
        const { error } = await supabase.storage.from(DOCUMENTS_BUCKET).upload(path, f, { contentType: f.type || 'application/octet-stream' })
        if (error) throw error
        added.push({ path, name: f.name, size: f.size, type: f.type })
      }
      setAtts((a) => [...a, ...added])
    } catch (e) { setErr(e instanceof Error ? e.message : 'Upload failed.') } finally { setUploading(false) }
  }
  const dropAtt = async (a: Attachment) => { await removeDocument(a.path).catch(() => undefined); setAtts((x) => x.filter((y) => y.path !== a.path)) }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true); setErr(null)
    try {
      await upsertRow('horse_care', {
        horse_id: horse.id, kind, done_on: date,
        done_by_me: whoSel === 'me', provider_id: whoSel && whoSel !== 'me' && whoSel !== 'other' ? whoSel : null, provider_other: whoSel === 'other' ? other.trim() || null : null,
        product: product.trim() || null, cost: cost === '' ? null : Number(cost), notes: notes.trim() || null, attachments: atts,
      }, entry?.id)
      await reload('horse_care'); onClose()
    } catch (e2) { setErr(e2 instanceof Error ? e2.message : 'Could not save.') } finally { setBusy(false) }
  }

  return (
    <Modal title={entry ? 'Edit entry' : `Log for ${String(horse.name)}`} onClose={onClose} wide
      footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button type="submit" form="care-form" variant="primary" disabled={busy || uploading}>{busy ? 'Saving…' : entry ? 'Save' : 'Add entry'}</Button></>}>
      <form id="care-form" className="form-grid" onSubmit={save}>
        <div className="form-field"><label htmlFor="care-kind">Type</label>
          <select id="care-kind" value={kind} onChange={(e) => { setKind(e.target.value as CareKind); setWhoSel('') }}>{CARE_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
          {interval && <small className="help">Next due {kind === 'farrier' ? '8–12 weeks' : '6–8 months'} after this date.</small>}
        </div>
        <div className="form-field"><label htmlFor="care-date">Date</label><input id="care-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
        <div className="form-field"><label htmlFor="care-who">Done by</label>
          <select id="care-who" value={whoSel} onChange={(e) => setWhoSel(e.target.value)}>
            <option value="">—</option>
            <option value="me">Me</option>
            {relevant.map((p) => <option key={p.id} value={p.id}>{String(p.name)}{p.practice ? ` · ${String(p.practice)}` : ''}</option>)}
            <option value="other">Other…</option>
          </select>
        </div>
        {whoSel === 'other' && <div className="form-field"><label htmlFor="care-other">Name</label><input id="care-other" type="text" value={other} onChange={(e) => setOther(e.target.value)} /></div>}
        <div className="form-field"><label htmlFor="care-product">{kind === 'deworming' ? 'Dewormer' : kind === 'vaccination' ? 'Vaccine' : kind === 'farrier' ? 'Work done' : 'What'}</label><input id="care-product" type="text" value={product} onChange={(e) => setProduct(e.target.value)} /></div>
        <div className="form-field"><label htmlFor="care-cost">Cost</label><div className="input-prefix"><span>$</span><input id="care-cost" type="number" inputMode="decimal" step="0.01" min="0" value={cost} onChange={(e) => setCost(e.target.value)} /></div></div>
        <div className="form-field wide"><label htmlFor="care-notes">Notes</label><textarea id="care-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="form-field wide"><label htmlFor="care-files">Attachments</label>
          <div className="file-field" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void upload(e.dataTransfer.files) }}>
            {atts.length > 0 && <div className="att-row att-edit">{atts.map((a) => <span key={a.path} className="att"><AttachmentLink a={a} /><button type="button" className="icon-btn" aria-label="Remove" onClick={() => dropAtt(a)}><Icon name="x" size={12} /></button></span>)}</div>}
            <label className="file-drop" htmlFor="care-files"><Icon name="upload" size={18} /><span>{uploading ? 'Uploading…' : 'Add invoice, photo or document'}</span></label>
            <input id="care-files" type="file" multiple hidden onChange={(e) => { void upload(e.target.files); e.target.value = '' }} />
          </div>
        </div>
        {err && <p className="field-error wide">{err}</p>}
      </form>
    </Modal>
  )
}

/* ---------- Providers ---------- */
function ProvidersDialog({ onClose }: { onClose: () => void }) {
  const { tables, reload } = useStore()
  const all = (tables.care_providers ?? []).slice().sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'farrier' | 'vet' | 'other'>('vet')
  const [practice, setPractice] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); if (!name.trim()) return
    setBusy(true)
    try { await upsertRow('care_providers', { name: name.trim(), kind, practice: practice.trim() || null, sort_order: all.length + 1 }); await reload('care_providers'); setName(''); setPractice('') } finally { setBusy(false) }
  }
  return (
    <Modal title="Providers" onClose={onClose} footer={<><span className="spacer" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      <ul className="list">
        {all.map((p) => (
          <li key={p.id} className={p.active === false ? 'inactive-row' : ''}>
            <span><span className="list-title">{String(p.name)}</span>{p.practice ? <span className="muted"> · {String(p.practice)}</span> : null} <Pill tone="neutral">{String(p.kind)}</Pill></span>
            <span>
              <Button variant="ghost" onClick={async () => { await upsertRow('care_providers', { active: p.active === false }, p.id); await reload('care_providers') }}>{p.active === false ? 'Restore' : 'Hide'}</Button>
            </span>
          </li>
        ))}
      </ul>
      <form className="provider-add" onSubmit={add}>
        <input id="prov-name" type="text" value={name} onChange={(e) => setName(e.target.value)} required />
        <select id="prov-kind" value={kind} onChange={(e) => setKind(e.target.value as 'farrier' | 'vet' | 'other')}><option value="vet">Vet</option><option value="farrier">Farrier</option><option value="other">Other</option></select>
        <input id="prov-practice" type="text" value={practice} onChange={(e) => setPractice(e.target.value)} />
        <Button type="submit" variant="primary" disabled={busy || !name.trim()}>Add</Button>
      </form>

    </Modal>
  )
}
