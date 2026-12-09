import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Field, Module, Row } from '../lib/modules'
import { useStore } from '../lib/store'
import { documentUrl } from '../lib/api'
import { buildSignedPdf, downloadBytes } from '../lib/signing'
import { Button, Empty, Icon, Modal, OptionPill, Pill, daysUntil, fmtDate, fmtMoney } from './ui'
import { RecordForm } from './RecordForm'
import { Markdown } from './Markdown'
import { SendWaiverDialog } from './SendWaiverDialog'
import { LessonsDialog } from './LessonsDialog'
import { ContractProgressDialog } from './ContractProgressDialog'
import { RiderHistoryDialog } from './RiderHistoryDialog'
import { PaymentsDialog, paidFor } from './PaymentsDialog'
import { swapOrder } from '../lib/api'

export function RecordsModule({ mod }: { mod: Module }) {
  const { tables, loading, labelFor } = useStore()
  const rows = tables[mod.key] ?? []
  const [q, setQ] = useState('')
  const [filters, setFilters] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<Row | null | 'new'>(null)
  const [openTab, setOpenTab] = useState<'details' | 'history' | undefined>(undefined)
  const [preview, setPreview] = useState<Row | null>(null)
  const [sending, setSending] = useState<Row | null>(null)
  const [lessonsFor, setLessonsFor] = useState<Row | null>(null)
  const [progressFor, setProgressFor] = useState<Row | null>(null)
  const [historyFor, setHistoryFor] = useState<Row | null>(null)
  const [payFor, setPayFor] = useState<Row | null>(null)
  const { reload } = useStore()

  const reorder = async (r: Row, dir: -1 | 1) => {
    const ordered = [...rows].sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
    const i = ordered.findIndex((x) => x.id === r.id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= ordered.length) return
    await swapOrder(mod.table, ordered[i], ordered[j])
    await reload(mod.key)
  }
  const [pdfBusy, setPdfBusy] = useState<string | null>(null)

  const downloadPdf = async (r: Row, e: React.MouseEvent) => {
    e.stopPropagation()
    setPdfBusy(r.id)
    try {
      const bytes = await buildSignedPdf(r, labelFor('clients', r.client_id))
      downloadBytes(bytes, `${String(r.title).replace(/[^\w-]+/g, '_')}.pdf`)
    } finally {
      setPdfBusy(null)
    }
  }

  // Deep link: /<module>?open=<id>&tab=history
  useEffect(() => {
    const q = new URLSearchParams(window.location.search)
    const id = q.get('open')
    if (!id || !rows.length) return
    const r = rows.find((x) => x.id === id)
    if (r) { setOpenTab(q.get('tab') === 'history' ? 'history' : 'details'); setEditing(r); window.history.replaceState(null, '', window.location.pathname) }
  }, [rows])

  const filterFields = (mod.filters ?? []).map((k) => mod.fields.find((f) => f.key === k)!).filter(Boolean)

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return rows.filter((r) => {
      for (const [k, v] of Object.entries(filters)) if (v && String(r[k] ?? '') !== v) return false
      if (!needle) return true
      const hay = mod.fields
        .map((f) => (f.type === 'ref' ? labelFor(f.ref!, r[f.key]) : f.type === 'tags' ? (r[f.key] as string[] | null)?.join(' ') : r[f.key]))
        .join(' ')
        .toLowerCase()
      return hay.includes(needle)
    })
  }, [rows, q, filters, mod, labelFor])

  const cell = (f: Field, r: Row) => {
    const v = r[f.key]
    switch (f.type) {
      case 'select': {
        if (mod.key === 'contracts' && f.key === 'status') {
          const today = new Date().toISOString().slice(0, 10)
          const derived = r.signed_at ? (typeof r.end_date === 'string' && r.end_date < today ? 'expired' : 'signed') : r.sent_at ? 'sent' : 'draft'
          return <OptionPill options={f.options} value={derived} />
        }
        return <OptionPill options={f.options} value={v} />
      }
      case 'ref': return labelFor(f.ref!, v) || <span className="muted">—</span>
      case 'date': {
        const d = daysUntil(v)
        const text = fmtDate(v)
        if (f.key === mod.expiryKey && d !== null && d <= 30) {
          return <span className={d < 0 ? 'date-bad' : 'date-warn'}>{text}{d < 0 ? ' · expired' : d === 0 ? ' · today' : ` · ${d}d`}</span>
        }
        return text || <span className="muted">—</span>
      }
      case 'money': return <span className="num">{fmtMoney(v)}</span>
      case 'number': return <span className="num">{v === null || v === undefined ? '' : String(v)}</span>
      case 'boolean': return v === false ? <Pill tone="neutral">No</Pill> : <Pill tone="good">Yes</Pill>
      default: return v ? String(v) : <span className="muted">—</span>
    }
  }

  const listFields = mod.fields.filter((f) => f.list)
  const hasFile = mod.fields.some((f) => f.type === 'file')

  return (
    <section className="module">
      <header className="module-head">
        <div>
          <h1>{mod.label}</h1>
          {mod.blurb && <p className="blurb">{mod.blurb}</p>}
        </div>
        <div className="head-actions">
          {mod.key === 'waivers' && <Link to="/waiver_templates" className="btn btn-subtle"><Icon name="edit" size={16} /> Templates</Link>}
          {mod.key === 'contracts' && <Link to="/contract_templates" className="btn btn-subtle"><Icon name="edit" size={16} /> Templates</Link>}
          {mod.key === 'contract_templates' && <Link to="/contracts" className="btn btn-subtle"><Icon name="chevron" size={16} /> Back to contracts</Link>}
          {mod.key === 'waiver_templates' && <Link to="/waivers" className="btn btn-subtle"><Icon name="chevron" size={16} /> Back to waivers</Link>}
          <Button variant="primary" icon="plus" onClick={() => setEditing('new')}>New {mod.singular.toLowerCase()}</Button>
        </div>
      </header>

      <div className="toolbar">
        <label className="search">
          <Icon name="search" size={16} />
          <input type="search" placeholder={`Search ${mod.label.toLowerCase()}…`} value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        {filterFields.map((f) => (
          <select key={f.key} value={filters[f.key] ?? ''} onChange={(e) => setFilters((s) => ({ ...s, [f.key]: e.target.value }))} aria-label={f.label}>
            <option value="">All {plural(f.label.toLowerCase())}</option>
            {f.type === 'ref'
              ? (tables[f.ref!] ?? []).map((r) => <option key={r.id} value={r.id}>{labelFor(f.ref!, r.id)}</option>)
              : f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        ))}
        <span className="count">{filtered.length} of {rows.length}</span>
      </div>

      {loading && rows.length === 0 ? (
        <p className="muted">Loading…</p>
      ) : rows.length === 0 ? (
        <Empty icon={mod.icon} title={`No ${mod.label.toLowerCase()} yet`} body="" action={<Button variant="primary" icon="plus" onClick={() => setEditing('new')}>Add the first {mod.singular.toLowerCase()}</Button>} />
      ) : filtered.length === 0 ? (
        <Empty icon="search" title="Nothing matches" body="" action={<Button onClick={() => { setQ(''); setFilters({}) }}>Clear</Button>} />
      ) : mod.view === 'table' ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {listFields.map((f) => <th key={f.key} className={f.type === 'money' || f.type === 'number' ? 'num' : ''}>{f.label}</th>)}
                {hasFile && <th>File</th>}
                {mod.key === 'clients' && <th>History</th>}
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => (
                <tr key={r.id} onClick={() => setEditing(r)} tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setEditing(r) }}>
                  {listFields.map((f, i) => <td key={f.key} className={`${i === 0 ? 'title-cell' : ''} ${f.type === 'money' || f.type === 'number' ? 'num' : ''}`}>{cell(f, r)}</td>)}
                  {hasFile && (
                    <td>
                      {mod.key === 'waivers' && r.signed_at ? (
                        <button type="button" className="link-btn" disabled={pdfBusy === r.id} onClick={(e) => void downloadPdf(r, e)}>
                          <Icon name="file-signature" size={14} /> {pdfBusy === r.id ? 'Building…' : 'Signed PDF'}
                        </button>
                      ) : mod.key === 'waivers' && !r.signed_at ? (
                        <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); setSending(r) }}>
                          <Icon name="message" size={14} /> {r.sent_at ? 'Resend' : 'Send for signature'}
                        </button>
                      ) : mod.key === 'contracts' ? (
                        <span className="cell-stack">
                          {r.signed_at ? (
                            <button type="button" className="link-btn" disabled={pdfBusy === r.id} onClick={(e) => void downloadPdf(r, e)}>
                              <Icon name="file-signature" size={14} /> {pdfBusy === r.id ? 'Building…' : 'Signed PDF'}
                            </button>
                          ) : (
                            <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); setSending(r) }}>
                              <Icon name="message" size={14} /> {r.sent_at ? 'Resend' : 'Send for signature'}
                            </button>
                          )}
                          <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); setPayFor(r) }}>
                            <Icon name="money" size={14} /> <Paid contract={r} />
                          </button>
                          {r.contract_type === 'lesson_package' && (
                            <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); setProgressFor(r) }}>
                              <Icon name="list" size={14} /> <Progress contract={r} />
                            </button>
                          )}
                          <FileLink path={r.file_path} />
                        </span>
                      ) : <FileLink path={r.file_path} />}
                    </td>
                  )}
                  {mod.key === 'clients' && (
                    <td>
                      <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); setHistoryFor(r) }}>
                        <Icon name="list" size={14} /> {(() => { const n = (tables.contracts ?? []).filter((c) => c.client_id === r.id).length; return n ? `${n} purchase${n === 1 ? '' : 's'}` : 'History' })()}
                      </button>
                    </td>
                  )}
                  <td className="row-actions"><Icon name="chevron" size={16} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="cards">
          {filtered.map((r, i) => (
            <Card key={r.id} mod={mod} row={r} onEdit={() => setEditing(r)} onPreview={() => setPreview(r)}
              onLessons={mod.key === 'offerings' ? () => setLessonsFor(r) : undefined}
              onMove={mod.key === 'offerings' && !q && !Object.values(filters).some(Boolean) ? (dir) => void reorder(r, dir) : undefined}
              isFirst={i === 0} isLast={i === filtered.length - 1} />
          ))}
        </div>
      )}

      {editing && <RecordForm mod={mod} row={editing === 'new' ? null : editing} initialTab={openTab} onClose={() => { setEditing(null); setOpenTab(undefined) }} />}
      {sending && <SendWaiverDialog waiver={sending} kind={mod.key === 'contracts' ? 'contract' : 'waiver'} onClose={() => setSending(null)} />}
      {lessonsFor && <LessonsDialog offering={lessonsFor} onClose={() => setLessonsFor(null)} />}
      {progressFor && <ContractProgressDialog contract={progressFor} onClose={() => setProgressFor(null)} />}
      {historyFor && <RiderHistoryDialog rider={historyFor} onClose={() => setHistoryFor(null)} />}
      {payFor && <PaymentsDialog contract={payFor} onClose={() => setPayFor(null)} />}
      {preview && (
        <Modal title={String(preview[mod.titleKey])} onClose={() => setPreview(null)} wide
          footer={<><span className="spacer" /><Button icon="edit" onClick={() => { setEditing(preview); setPreview(null) }}>Edit</Button></>}>
          <div className="preview-meta">
            {mod.statusKey && <OptionPill options={mod.fields.find((f) => f.key === mod.statusKey)?.options} value={preview[mod.statusKey]} />}
            {typeof preview.offering_id === 'string' && preview.offering_id && <span className="muted">{labelFor('offerings', preview.offering_id)}</span>}
            {typeof preview.estimated_minutes === 'number' && <span className="muted">~{preview.estimated_minutes} min</span>}
          </div>
          <Markdown source={String(preview.body ?? preview.description ?? preview.body_snapshot ?? '')} />
          {typeof preview.file_path === 'string' && preview.file_path && <p><FileLink path={preview.file_path} label="Open attached PDF" /></p>}
        </Modal>
      )}
    </section>
  )
}

function FileLink({ path, label = 'Open PDF' }: { path: unknown; label?: string }) {
  if (typeof path !== 'string' || !path) return <span className="muted">—</span>
  return (
    <button
      type="button"
      className="link-btn"
      onClick={async (e) => {
        e.stopPropagation()
        try { window.open(await documentUrl(path), '_blank', 'noopener') } catch { /* surfaced via UI elsewhere */ }
      }}
    >
      <Icon name="external" size={14} /> {label}
    </button>
  )
}

function Card({ mod, row, onEdit, onPreview, onLessons, onMove, isFirst, isLast }: {
  mod: Module; row: Row; onEdit: () => void; onPreview: () => void
  onLessons?: () => void; onMove?: (dir: -1 | 1) => void; isFirst?: boolean; isLast?: boolean
}) {
  const { labelFor, tables } = useStore()
  const statusField = mod.fields.find((f) => f.key === mod.statusKey)
  const [copied, setCopied] = useState(false)

  const copy = async (e: React.MouseEvent) => {
    e.stopPropagation()
    const text = [row.subject ? `Subject: ${row.subject}` : null, row.body].filter(Boolean).join('\n\n')
    try { await navigator.clipboard.writeText(String(text)); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard blocked */ }
  }

  if (mod.key === 'scripts') {
    const body = String(row.body ?? '')
    return (
      <article className="card script-card" onClick={onEdit}>
        <header>
          <OptionPill options={statusField?.options} value={row[mod.statusKey!]} />
          {typeof row.purpose === 'string' && row.purpose && <span className="muted small">{row.purpose}</span>}
        </header>
        <h3>{String(row.title)}</h3>
        {typeof row.subject === 'string' && row.subject && <p className="subject">{row.subject}</p>}
        <pre className="script-body">{highlight(body)}</pre>
        <footer>
          <div className="tags-row">{(row.tags as string[] | null)?.map((t) => <span key={t} className="tag">{t}</span>)}</div>
          <Button icon={copied ? 'check' : 'copy'} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
        </footer>
      </article>
    )
  }

  if (mod.key === 'homework') {
    return (
      <article className="card" onClick={onPreview}>
        <header>
          <OptionPill options={statusField?.options} value={row[mod.statusKey!]} />
          {typeof row.offering_id === 'string' && row.offering_id && <span className="muted small">{labelFor('offerings', row.offering_id)}</span>}
        </header>
        <h3>{String(row.title)}</h3>
        <p className="excerpt">{excerpt(String(row.body ?? ''))}</p>
        <footer>
          <span className="muted small">
            {typeof row.level === 'string' && row.level ? cap(row.level) : ''}
            {typeof row.estimated_minutes === 'number' ? ` · ~${row.estimated_minutes} min` : ''}
            {typeof row.file_path === 'string' && row.file_path ? ' · PDF attached' : ''}
          </span>
          <Button icon="edit" onClick={(e) => { e.stopPropagation(); onEdit() }}>Edit</Button>
        </footer>
      </article>
    )
  }

  if (mod.key === 'waiver_templates' || mod.key === 'contract_templates') {
    return (
      <article className={`card ${row.active === false ? 'inactive' : ''}`} onClick={onPreview}>
        <header>
          <OptionPill options={statusField?.options} value={row[mod.statusKey!]} />
          {row.active === false && <Pill tone="neutral">Not in use</Pill>}
          {mod.key === 'waiver_templates' && row.requires_guardian_for_minors !== false && <span className="muted small">Guardian signs for minors</span>}
        </header>
        <h3>{String(row.name)}</h3>
        <p className="excerpt">{excerpt(String(row.body ?? ''), 220)}</p>
        <footer>
          <span className="muted small">{mod.key === 'waiver_templates' ? (typeof row.valid_days === 'number' ? `Valid ${row.valid_days} days after signing` : 'Never expires') : ''}</span>
          <Button icon="edit" onClick={(e) => { e.stopPropagation(); onEdit() }}>Edit</Button>
        </footer>
      </article>
    )
  }

  // offerings
  return (
    <article className={`card offering-card ${row.active === false ? 'inactive' : ''}`} onClick={onEdit}>
      <header>
        <OptionPill options={statusField?.options} value={row[mod.statusKey!]} />
        {row.active === false && <Pill tone="neutral">Not offered</Pill>}
      </header>
      <h3>{String(row.name)}</h3>
      <div className="offering-facts">
        {row.price !== null && row.price !== undefined && <strong className="price">{fmtMoney(row.price)}</strong>}
        <span className="muted small">
          {[
            typeof row.level === 'string' && row.level ? cap(row.level) : null,
            typeof row.lessons_included === 'number' ? `${row.lessons_included} lessons` : null,
            typeof row.duration_minutes === 'number' ? `${row.duration_minutes} min` : null,
            typeof row.validity_days === 'number' ? `use within ${row.validity_days}d` : null,
          ].filter(Boolean).join(' · ')}
        </span>
      </div>
      <p className="excerpt">{excerpt(String(row.description ?? ''))}</p>
      <footer>
        {onLessons ? (
          <Button icon="list" onClick={(e) => { e.stopPropagation(); onLessons() }}>
            Lessons{(() => { const n = (tables.lessons ?? []).filter((l) => l.offering_id === row.id).length; return n ? ` (${n})` : '' })()}
          </Button>
        ) : <span />}
        {onMove && (
          <span className="reorder" onClick={(e) => e.stopPropagation()}>
            <button className="icon-btn" aria-label="Move up" disabled={isFirst} onClick={() => onMove(-1)}><Icon name="up" size={16} /></button>
            <button className="icon-btn" aria-label="Move down" disabled={isLast} onClick={() => onMove(1)}><Icon name="down" size={16} /></button>
          </span>
        )}
      </footer>
    </article>
  )
}

function Paid({ contract }: { contract: Row }) {
  const { tables } = useStore()
  const { paid, due } = paidFor(contract, tables.payments ?? [])
  if (due !== null && due <= 0) return <span className="good-text">Paid in full</span>
  if (due !== null) return <span className="num">{fmtMoney(paid) || '$0'} paid · <span className="date-warn">{fmtMoney(due)} due</span></span>
  return <span className="num">{fmtMoney(paid) || '$0'} paid</span>
}

function Progress({ contract }: { contract: Row }) {
  const { tables } = useStore()
  const done = (tables.lesson_completions ?? []).filter((c) => c.contract_id === contract.id).length
  const offering = (tables.offerings ?? []).find((o) => o.id === contract.offering_id)
  const defined = (tables.lessons ?? []).filter((l) => l.offering_id === contract.offering_id).length
  const total = typeof offering?.lessons_included === 'number' ? offering.lessons_included : defined || null
  return <span className="num">{done}{total ? ` of ${total}` : ''} done</span>
}

const plural = (s: string) => (/(s|x|ch|sh)$/.test(s) ? s + 'es' : /[^aeiou]y$/.test(s) ? s.slice(0, -1) + 'ies' : s + 's')
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ')
const excerpt = (s: string, n = 180) => {
  const t = s.replace(/[#*_>`\-\[\]]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n).trimEnd() + '…' : t
}

/** Render {{placeholders}} in a script body with emphasis. */
function highlight(body: string) {
  const parts = body.split(/(\{\{[^}]+\}\})/g)
  return parts.map((p, i) => (/^\{\{[^}]+\}\}$/.test(p) ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>))
}
