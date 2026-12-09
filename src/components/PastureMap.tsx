import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Row } from '../lib/modules'
import { deleteById, upsertRow } from '../lib/api'
import { useStore } from '../lib/store'
import { Button, Icon, Modal, Pill, fmtDate } from './ui'

/* ---------- helpers ---------- */
const todayIso = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }
const endOfMonth = (ym: string) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m, 0); return `${ym}-${String(d.getDate()).padStart(2, '0')}` }
const prevMonth = (ym: string) => { let [y, m] = ym.split('-').map(Number); m--; if (m < 1) { m = 12; y-- } return `${y}-${String(m).padStart(2, '0')}` }
const monthLabel = (iso: string) => new Date(iso.slice(0, 7) + '-01T00:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
const COLORS = ['green', 'blue', 'amber', 'rose', 'violet', 'slate'] as const
type Color = typeof COLORS[number]
const UNASSIGNED = '__none__'
const CHIP = 64 // px, fixed chip size

/** Where every horse is on a date: latest placement whose effective_from <= date. */
function layoutOn(date: string, placements: Row[], horses: Row[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const h of horses) out[h.id] = UNASSIGNED
  const sorted = [...placements].filter((p) => String(p.effective_from) <= date).sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
  for (const p of sorted) out[String(p.horse_id)] = p.area_id ? String(p.area_id) : UNASSIGNED
  return out
}

/** Attached horses form groups (connected components of horse_links). */
function buildGroups(links: Row[], horseIds: string[]): Map<string, string[]> {
  const parent = new Map<string, string>()
  const find = (x: string): string => { const p = parent.get(x) ?? x; if (p === x) return x; const r = find(p); parent.set(x, r); return r }
  const union = (a: string, b: string) => { const ra = find(a), rb = find(b); if (ra !== rb) parent.set(ra, rb) }
  for (const l of links) union(String(l.horse_a), String(l.horse_b))
  const groups = new Map<string, string[]>()
  for (const id of horseIds) { const r = find(id); groups.set(r, [...(groups.get(r) ?? []), id]) }
  const out = new Map<string, string[]>()
  for (const members of groups.values()) for (const id of members) out.set(id, members)
  return out
}

/* ====================================================================== */
export function PastureMap() {
  const { tables, reload, labelFor } = useStore()
  const horses = (tables.horses ?? []).filter((h) => h.lease_status !== 'retired')
  const allAreas = tables.pasture_areas ?? []
  const areas = allAreas.filter((a) => !a.parent_id)
  const subsOf = (parentId: string) => allAreas.filter((a) => a.parent_id === parentId).sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
  const placements = tables.horse_placements ?? []
  const links = tables.horse_links ?? []
  const conditionItems = (tables.condition_items ?? []).slice().sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
  const groups = useMemo(() => buildGroups(links, horses.map((h) => h.id)), [links, horses])
  const groupOf = (id: string) => groups.get(id) ?? [id]

  const [date, setDate] = useState(todayIso)
  const [view, setView] = useState<'map' | 'list'>('map')
  const [pending, setPending] = useState<Record<string, string>>({})
  const [menu, setMenu] = useState<{ horse: Row; x: number; y: number; attach?: boolean } | null>(null)
  const [condFor, setCondFor] = useState<Row | null>(null)
  const [manageConditions, setManageConditions] = useState(false)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [lastAdded, setLastAdded] = useState<Row | null>(null)
  const [confirmHorse, setConfirmHorse] = useState<Row | null>(null)
  const [editArea, setEditArea] = useState<Row | 'new' | null>(null)
  const [subFor, setSubFor] = useState<Row | null>(null)
  const [confirmArea, setConfirmArea] = useState<Row | null>(null)
  const [window_, setWindow] = useState(365)
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)
  const [dragging, setDragging] = useState<string[] | null>(null)

  const saved = useMemo(() => layoutOn(date, placements, horses), [date, placements, horses])
  const current = useMemo(() => ({ ...saved, ...pending }), [saved, pending])
  const unsavedIds = useMemo(() => new Set(Object.keys(pending).filter((h) => pending[h] !== saved[h])), [pending, saved])
  const unsavedCount = unsavedIds.size

  const areaColor = (id: string) => { const a = allAreas.find((x) => x.id === id); const top = a?.parent_id ? allAreas.find((x) => x.id === a.parent_id) : a; return String(top?.color ?? 'slate') }
  const areaName = (id: unknown) => { if (!id || id === UNASSIGNED) return 'Unassigned'; const a = allAreas.find((x) => x.id === id); if (!a) return '…'; return a.parent_id ? `${labelFor('pasture_areas', a.parent_id)} › ${String(a.name)}` : String(a.name) }
  const horsesIn = (areaId: string) => horses.filter((h) => current[h.id] === areaId)
  const condLabels = (h: Row) => (Array.isArray(h.condition_ids) ? (h.condition_ids as string[]) : []).map((id) => conditionItems.find((c) => c.id === id)).filter(Boolean).map((c) => String(c!.label))

  /* ---------- Timeline ---------- */
  const [tl, setTl] = useState<{ active: boolean; idx: number; playing: boolean; speed: number }>({ active: false, idx: 0, playing: false, speed: 1 })
  const months = useMemo(() => {
    const ym = (d: string) => d.slice(0, 7)
    const keys = [...placements.map((p) => ym(String(p.effective_from))), ...horses.map((h) => ym(String(h.created_at ?? todayIso()))), ym(todayIso())]
    const min = prevMonth(keys.reduce((a, b) => (a < b ? a : b))); const max = keys.reduce((a, b) => (a > b ? a : b))
    const out: string[] = []
    let [y, m] = min.split('-').map(Number); const [ey, em] = max.split('-').map(Number)
    while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++ } }
    return out
  }, [placements, horses])
  const monthsWithMoves = useMemo(() => new Set(placements.map((p) => String(p.effective_from).slice(0, 7))), [placements])
  const returnDate = useRef(todayIso())
  const changeDate = (d: string) => { if (!d) return; if (unsavedCount) { setFlash('Save or discard your unsaved moves before changing the date.'); return } setFlash(null); setDate(d) }
  const gotoMonth = (idx: number) => { const i = Math.max(0, Math.min(months.length - 1, idx)); setTl((t) => ({ ...t, idx: i })); setDate(endOfMonth(months[i])) }
  const startTimeline = () => { if (unsavedCount) { setFlash('Save or discard your unsaved moves before playing the timeline.'); return } returnDate.current = date; setTl({ active: true, idx: 0, playing: true, speed: 1 }); setDate(endOfMonth(months[0])) }
  const exitTimeline = () => { setTl({ active: false, idx: 0, playing: false, speed: 1 }); setDate(returnDate.current) }
  useEffect(() => {
    if (!tl.active || !tl.playing) return
    const t = setInterval(() => setTl((cur) => { if (cur.idx >= months.length - 1) return { ...cur, playing: false }; const next = cur.idx + 1; setDate(endOfMonth(months[next])); return { ...cur, idx: next } }), 1200 / tl.speed)
    return () => clearInterval(t)
  }, [tl.active, tl.playing, tl.speed, months])
  const movingThisMonth = useMemo(() => new Set(placements.filter((p) => String(p.effective_from).slice(0, 7) === date.slice(0, 7)).map((p) => String(p.horse_id))), [placements, date])

  /* ---------- Moves ---------- */
  const moveHorse = (horseId: string, areaId: string) => {
    if (tl.active) { setFlash('Exit the timeline to move horses.'); return }
    if (current[horseId] === areaId) return
    const group = groupOf(horseId)
    setFlash(`${group.map((g) => labelFor('horses', g)).join(', ')} to ${areaName(areaId)}. Not saved yet.`)
    setPending((p) => { const n = { ...p }; for (const id of group) n[id] = areaId; return n })
  }
  const remember = async () => {
    setBusy(true)
    try {
      for (const [horseId, areaId] of Object.entries(pending)) {
        if (areaId === saved[horseId]) continue
        const existing = placements.find((p) => p.horse_id === horseId && String(p.effective_from) === date)
        await upsertRow('horse_placements', { horse_id: horseId, area_id: areaId === UNASSIGNED ? null : areaId, effective_from: date }, existing?.id)
      }
      await reload('horse_placements'); setPending({}); setFlash(null)
    } finally { setBusy(false) }
  }
  const moves = useMemo(() => {
    const end = addDays(date, window_)
    const list = placements.filter((p) => String(p.effective_from) >= date && String(p.effective_from) <= end).sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
    const byDate = new Map<string, Row[]>()
    for (const p of list) byDate.set(String(p.effective_from), [...(byDate.get(String(p.effective_from)) ?? []), p])
    return [...byDate.entries()]
  }, [placements, date, window_])
  const monthMoves = placements.filter((p) => String(p.effective_from).startsWith(date.slice(0, 7))).sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
  const monthAdded = horses.filter((h) => String(h.created_at ?? '').startsWith(date.slice(0, 7)))

  /* ---------- Horses / groups ---------- */
  const quickAdd = async (e: React.FormEvent) => {
    e.preventDefault(); const name = newName.trim(); if (!name) return
    setBusy(true)
    try { const row = await upsertRow('horses', { name, lease_status: 'lesson_only' }); await reload('horses'); setLastAdded(row); setNewName('') } finally { setBusy(false) }
  }
  const undoAdd = async () => { if (!lastAdded) return; await deleteById('horses', lastAdded.id); await reload('horses'); setLastAdded(null) }
  const removeHorse = async (h: Row) => { await deleteById('horses', h.id); await Promise.all([reload('horses'), reload('horse_placements'), reload('horse_links')]); setConfirmHorse(null) }
  const attach = async (a: string, b: string) => { await upsertRow('horse_links', { horse_a: a, horse_b: b }); await reload('horse_links') }
  const detach = async (id: string) => {
    for (const l of links.filter((x) => x.horse_a === id || x.horse_b === id)) await deleteById('horse_links', l.id)
    await reload('horse_links')
  }
  const addSub = async (parent: Row, name: string) => { await upsertRow('pasture_areas', { name, parent_id: parent.id, color: parent.color, sort_order: subsOf(parent.id).length + 1 }); await reload('pasture_areas') }
  const saveGeom = async (a: Row, g: Partial<{ x: number; y: number; w: number; h: number }>) => { await upsertRow('pasture_areas', g, a.id); await reload('pasture_areas') }

  useEffect(() => { const close = () => setMenu(null); window.addEventListener('click', close); window.addEventListener('scroll', close, true); return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true) } }, [])

  /* ---------- Scale-to-fit canvas ---------- */
  const canvasRef = useRef<HTMLDivElement>(null)
  const [canvasW, setCanvasW] = useState(1000)
  useLayoutEffect(() => {
    const el = canvasRef.current; if (!el) return
    const ro = new ResizeObserver(() => setCanvasW(el.clientWidth))
    ro.observe(el); setCanvasW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  const bounds = useMemo(() => {
    const right = Math.max(640, ...areas.map((a) => Number(a.x) + Number(a.w) + 20))
    const bottom = Math.max(360, ...areas.map((a) => Number(a.y) + Number(a.h) + 20))
    return { w: right, h: bottom }
  }, [areas])
  const scale = Math.min(1, canvasW / bounds.w)

  const chipProps = (h: Row) => ({
    horse: h,
    pending: tl.active ? movingThisMonth.has(h.id) : unsavedIds.has(h.id),
    group: groupOf(h.id),
    conditions: condLabels(h),
    ghost: dragging?.includes(h.id) ?? false,
    onDragStart: (e: React.DragEvent) => { const g = groupOf(h.id); e.dataTransfer.setData('horse', h.id); e.dataTransfer.effectAllowed = 'move'; setDragImage(e, String(h.name), g.length - 1); setDragging(g) },
    onDragEnd: () => setDragging(null),
    onMenu: (x: number, y: number) => setMenu({ horse: h, x, y }),
  })

  /** Render the horses of one container as stacked groups. */
  const renderChips = (list: Row[]) => {
    const done = new Set<string>()
    const out: JSX.Element[] = []
    for (const h of list) {
      if (done.has(h.id)) continue
      const g = groupOf(h.id).filter((id) => list.some((x) => x.id === id))
      g.forEach((id) => done.add(id))
      const members = g.map((id) => list.find((x) => x.id === id)!)
      out.push(<div key={h.id} className={`stack ${members.length > 1 ? 'grouped' : ''}`}>{members.map((m) => <HorseChip key={m.id} {...chipProps(m)} />)}</div>)
    }
    return out
  }

  return (
    <section className="module pasture">
      {/* Time / timeline */}
      {tl.active ? (
        <div className="panel timeline">
          <div className="tl-head">
            <h2 className="tl-month">{new Date(months[tl.idx] + '-01T00:00:00').toLocaleDateString(undefined, { month: 'long' })} <span className="mono muted">{months[tl.idx].slice(0, 4)}</span></h2>
            <span className="spacer" />
            <Button variant="ghost" aria-label="Previous month" onClick={() => gotoMonth(tl.idx - 1)} disabled={tl.idx === 0}><Icon name="chevron" size={16} /></Button>
            <Button variant="primary" onClick={() => setTl((t) => ({ ...t, playing: !t.playing, idx: !t.playing && t.idx >= months.length - 1 ? 0 : t.idx }))}>{tl.playing ? 'Pause' : tl.idx >= months.length - 1 ? 'Replay' : 'Play'}</Button>
            <Button variant="ghost" aria-label="Next month" onClick={() => gotoMonth(tl.idx + 1)} disabled={tl.idx >= months.length - 1}><Icon name="chevron" size={16} /></Button>
            <select aria-label="Speed" value={tl.speed} onChange={(e) => setTl((t) => ({ ...t, speed: Number(e.target.value) }))}><option value={0.5}>½×</option><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select>
            <Button onClick={exitTimeline}>Exit timeline</Button>
          </div>
          <input id="tl-slider" type="range" min={0} max={Math.max(0, months.length - 1)} value={tl.idx} onChange={(e) => gotoMonth(Number(e.target.value))} aria-label="Month" />
          <div className="tl-ticks">
            {months.map((m, i) => <span key={m} className={`tl-tick ${monthsWithMoves.has(m) ? 'has' : ''} ${m.endsWith('-01') ? 'year' : ''}`} style={{ left: `${months.length > 1 ? (i / (months.length - 1)) * 100 : 0}%` }}>{m.endsWith('-01') ? <em>{m.slice(0, 4)}</em> : null}</span>)}
          </div>
          <div className="tl-foot">
            <span className="small tl-summary">
              {monthMoves.length === 0 && monthAdded.length === 0 ? `No moves in ${monthLabel(date)}.` : (
                <>
                  {[...monthMoves.reduce((m, p) => { const k = String(p.area_id ?? UNASSIGNED); m.set(k, [...(m.get(k) ?? []), labelFor('horses', p.horse_id)]); return m }, new Map<string, string[]>()).entries()].map(([k, names]) => (
                    <span key={k} className="tl-line"><strong>{names.join(', ')}</strong> move{names.length === 1 ? 's' : ''} to <AreaDot color={k === UNASSIGNED ? 'slate' : areaColor(k)} /> {areaName(k)}</span>
                  ))}
                  {monthAdded.map((h) => <span key={h.id} className="tl-line"><strong>{String(h.name)}</strong> joins <AreaDot color="slate" /> Unassigned</span>)}
                </>
              )}
            </span>
          </div>
        </div>
      ) : (
        <div className="panel time-panel">
          <div className="time-row">
            <input id="map-date" type="date" value={date} onChange={(e) => changeDate(e.target.value)} aria-label="Date" />
            <Button onClick={() => changeDate(todayIso())}>Today</Button>
            <Button variant="ghost" onClick={() => changeDate(addDays(date, -1))} aria-label="Previous day"><Icon name="chevron-left" size={16} /></Button>
            <Button variant="ghost" onClick={() => changeDate(addDays(date, 1))} aria-label="Next day"><Icon name="chevron" size={16} /></Button>
            <span className="spacer" />
            <Button variant="primary" onClick={remember} disabled={!unsavedCount || busy}>{busy ? 'Saving…' : 'Remember date'}</Button>
            <Button onClick={() => { setPending({}); setFlash(null) }} disabled={!unsavedCount}>Discard</Button>
            {unsavedCount > 0 && <span className="small">{unsavedCount} unsaved</span>}
          </div>
          {flash && <p className="muted small">{flash}</p>}
        </div>
      )}

      <div className="pasture-grid">
        <div className="panel map-panel">
          <div className="map-toolbar">
            <div className="md-tabs tabs" role="tablist">
              <button role="tab" aria-selected={view === 'map'} className={view === 'map' ? 'on' : ''} onClick={() => setView('map')}>Property</button>
              <button role="tab" aria-selected={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>Horses <span className="muted">{horses.length}</span></button>
            </div>
            <span className="spacer" />
            <Button onClick={() => setManageConditions(true)} disabled={tl.active}>Conditions</Button>
            <Button icon="plus" onClick={() => setEditArea('new')} disabled={tl.active}>Add area</Button>
            <Button variant="primary" icon="plus" onClick={() => { setAdding(true); setLastAdded(null) }} disabled={tl.active}>Add horse</Button>
          </div>
          {adding && (
            <form className="quick-add" onSubmit={quickAdd}>
              <input id="quick-horse" type="text" placeholder="Horse name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
              <Button type="submit" variant="primary" disabled={busy || !newName.trim()}>Add</Button>
              <Button type="button" onClick={() => { setAdding(false); setLastAdded(null) }}>Done</Button>
              {lastAdded && <span className="muted small">Added <strong>{String(lastAdded.name)}</strong>. <button type="button" className="link-btn" onClick={undoAdd}>Undo</button> · <Link to="/horses" className="link-btn">Details</Link></span>}
            </form>
          )}

          {view === 'map' ? (
            <>
              <div className="unassigned" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); moveHorse(e.dataTransfer.getData('horse'), UNASSIGNED) }}>
                <div className="unassigned-head"><span>Unassigned · {fmtDate(date)}</span><span className="muted">{horsesIn(UNASSIGNED).length}</span></div>
                <div className="chips">{renderChips(horsesIn(UNASSIGNED))}</div>
              </div>
              <div className="canvas" ref={canvasRef} style={{ height: Math.round(bounds.h * scale) }}>
                <div className="canvas-layer" style={{ width: bounds.w, height: bounds.h, transform: `scale(${scale})` }}>
                  {areas.map((a) => (
                    <AreaBox key={a.id} area={a} scale={scale} horses={horsesIn(a.id)} subs={subsOf(a.id).map((sa) => ({ area: sa, horses: horsesIn(sa.id) }))} renderChips={renderChips}
                      onDrop={(horseId, target) => moveHorse(horseId, target ?? a.id)} onEdit={() => setEditArea(a)} onDelete={() => setConfirmArea(a)} onGeom={(g) => void saveGeom(a, g)}
                      onAddSub={() => setSubFor(a)} onEditSub={(sa) => setEditArea(sa)} onDeleteSub={(sa) => setConfirmArea(sa)} />
                  ))}
                </div>
              </div>
            </>
          ) : (
            <div className="horse-cards">
              {horses.map((h) => {
                const loc = current[h.id]
                const g = groupOf(h.id).filter((id) => id !== h.id)
                return (
                  <div key={h.id} className="horse-card" onContextMenu={(e) => { e.preventDefault(); setMenu({ horse: h, x: e.clientX, y: e.clientY }) }}>
                    <div className="horse-card-head">
                      <AreaDot color={loc === UNASSIGNED ? 'slate' : areaColor(loc)} />
                      <strong>{String(h.name)}</strong>
                      {g.length > 0 && <span className="muted small">with {g.map((b) => labelFor('horses', b)).join(', ')}</span>}
                      <span className="spacer" />
                      <button className="icon-btn" aria-label="Options" onClick={(e) => { e.stopPropagation(); setMenu({ horse: h, x: e.clientX, y: e.clientY }) }}><Icon name="menu" size={15} /></button>
                    </div>
                    <select aria-label="Area" value={loc} onChange={(e) => moveHorse(h.id, e.target.value)} className={unsavedIds.has(h.id) ? 'unmatched' : ''}>
                      <option value={UNASSIGNED}>Unassigned</option>
                      {areas.map((a) => [<option key={a.id} value={a.id}>{String(a.name)}</option>, ...subsOf(a.id).map((sa) => <option key={sa.id} value={sa.id}>{'  › '}{String(sa.name)}</option>)])}
                    </select>
                    {condLabels(h).length > 0 && <div className="tags-row">{condLabels(h).map((c) => <span key={c} className="tag">{c}</span>)}</div>}
                  </div>
                )
              })}
            </div>
          )}

          <div className="period">
            <h2>{monthLabel(date)}</h2>
            {monthMoves.length === 0 && monthAdded.length === 0 && !unsavedCount ? <p className="muted">No moves.</p> : (
              <ul className="list compact">
                {[...unsavedIds].map((h) => (
                  <li key={'p' + h}><span><Pill tone="warn">Unsaved</Pill> <strong>{labelFor('horses', h)}</strong> <span className="muted">→</span> <AreaDot color={pending[h] === UNASSIGNED ? 'slate' : areaColor(pending[h])} /> {areaName(pending[h])}</span><span className="muted small num">{fmtDate(date)}</span></li>
                ))}
                {monthAdded.map((h) => <li key={'a' + h.id}><span><strong>{String(h.name)}</strong> <span className="muted">added</span></span><span className="muted small num">{fmtDate(String(h.created_at).slice(0, 10))}</span></li>)}
                {monthMoves.map((p) => (
                  <li key={p.id}>
                    <span><strong>{labelFor('horses', p.horse_id)}</strong> <span className="muted">→</span> <AreaDot color={p.area_id ? areaColor(String(p.area_id)) : 'slate'} /> {areaName(p.area_id)}</span>
                    <span className="muted small num">{fmtDate(p.effective_from)} <button className="icon-btn danger" aria-label="Remove move" onClick={async () => { await deleteById('horse_placements', p.id); await reload('horse_placements') }}><Icon name="trash" size={13} /></button></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <aside className="panel moves-panel">
          <div className="moves-head">
            <h2>Moves <span className="muted">{moves.reduce((n, [, ps]) => n + ps.length, 0)}</span></h2>
            <Button variant="primary" onClick={tl.active ? exitTimeline : startTimeline}>{tl.active ? 'Exit' : 'Play'}</Button>
          </div>
          <select id="moves-window" value={window_} onChange={(e) => setWindow(Number(e.target.value))} aria-label="Range">
            <option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>365 days</option><option value={3650}>All ahead</option>
          </select>
          {moves.length === 0 ? <p className="muted small">None from {fmtDate(date)}.</p> : (
            <div className="moves">
              {moves.map(([d, ps]) => (
                <div key={d} className={`move-day ${d === date ? 'on' : ''}`}>
                  <div className="move-date"><span className="mono">{fmtDate(d)}</span><button className="link-btn small" onClick={() => { if (unsavedCount && !tl.active) { setFlash('Save or discard your unsaved moves first.'); return } setTl({ active: false, idx: 0, playing: false, speed: 1 }); setDate(d) }}>Show</button></div>
                  {ps.map((p) => <div key={p.id} className="move-line"><strong>{labelFor('horses', p.horse_id)}</strong> → <AreaDot color={p.area_id ? areaColor(String(p.area_id)) : 'slate'} /> {areaName(p.area_id)}</div>)}
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Context menu */}
      {menu && (
        <div className="ctx" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 260) }} onClick={(e) => e.stopPropagation()}>
          {menu.attach ? (
            <>
              <div className="ctx-title">Attach to {String(menu.horse.name)}</div>
              {horses.filter((h) => !groupOf(menu.horse.id).includes(h.id)).map((h) => (
                <button key={h.id} className="ctx-indent" onClick={async () => { await attach(menu.horse.id, h.id) }}>{String(h.name)}</button>
              ))}
              {horses.filter((h) => !groupOf(menu.horse.id).includes(h.id)).length === 0 && <div className="ctx-note">Everyone is already attached.</div>}
              <hr />
              <button onClick={() => setMenu(null)}>Done</button>
            </>
          ) : (
            <>
              <div className="ctx-title">{String(menu.horse.name)}</div>
              {condLabels(menu.horse).length > 0 && <div className="ctx-note">{condLabels(menu.horse).join(' · ')}</div>}
              <button onClick={() => { setCondFor(menu.horse); setMenu(null) }}>Conditions</button>
              <button onClick={() => setMenu({ ...menu, attach: true })}>Attach{groupOf(menu.horse.id).length > 1 ? ` (${groupOf(menu.horse.id).length - 1} attached)` : ''}</button>
              {groupOf(menu.horse.id).length > 1 && <button onClick={async () => { await detach(menu.horse.id); setMenu(null) }}>Detach from group</button>}
              <hr />
              <button className="danger" onClick={() => { setConfirmHorse(menu.horse); setMenu(null) }}>Remove horse</button>
            </>
          )}
        </div>
      )}

      {condFor && <HorseConditionsDialog horse={condFor} items={conditionItems} onManage={() => { setCondFor(null); setManageConditions(true) }} onClose={() => setCondFor(null)} />}
      {manageConditions && <ConditionItemsDialog items={conditionItems} onClose={() => setManageConditions(false)} />}
      {subFor && <SubAreaDialog parent={subFor} onClose={() => setSubFor(null)} onAdd={(name) => addSub(subFor, name)} />}
      {editArea && <AreaDialog area={editArea === 'new' ? null : editArea} onClose={() => setEditArea(null)} canvasWidth={bounds.w} />}
      {confirmHorse && (
        <Modal title={`Remove ${String(confirmHorse.name)}?`} onClose={() => setConfirmHorse(null)}
          footer={<><span className="spacer" /><Button onClick={() => setConfirmHorse(null)}>Keep</Button><Button variant="danger" onClick={() => removeHorse(confirmHorse)}>Remove</Button></>}>
          <p>Deletes the horse and its history. To keep the record but take it off the map, set its status to Retired instead.</p>
        </Modal>
      )}
      {confirmArea && (
        <Modal title={`Delete ${String(confirmArea.name)}?`} onClose={() => setConfirmArea(null)}
          footer={<><span className="spacer" /><Button onClick={() => setConfirmArea(null)}>Keep</Button><Button variant="danger" onClick={async () => { await deleteById('pasture_areas', confirmArea.id); await Promise.all([reload('pasture_areas'), reload('horse_placements')]); setConfirmArea(null) }}>Delete</Button></>}>
          <p>Horses placed here become unassigned on those dates.{confirmArea.parent_id ? '' : ' Its pastures are deleted too.'}</p>
        </Modal>
      )}
    </section>
  )
}

/* ---------- drag image with +N badge ---------- */
function setDragImage(e: React.DragEvent, name: string, extra: number) {
  const el = document.createElement('div')
  el.className = 'drag-ghost'
  el.innerHTML = `<span>${name.replace(/[<>&]/g, '')}</span>${extra > 0 ? `<b>+${extra}</b>` : ''}`
  document.body.appendChild(el)
  e.dataTransfer.setDragImage(el, CHIP / 2, CHIP / 2)
  setTimeout(() => el.remove(), 0)
}

/* ---------- pieces ---------- */
function AreaDot({ color }: { color: string }) { return <span className={`area-dot c-${color}`} aria-hidden="true" /> }

const lastRect = new Map<string, DOMRect>()
function HorseChip({ horse, pending, group, conditions, ghost, onDragStart, onDragEnd, onMenu }: {
  horse: Row; pending: boolean; group: string[]; conditions: string[]; ghost: boolean
  onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void; onMenu: (x: number, y: number) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current; if (!el) return
    const now = el.getBoundingClientRect(); const prev = lastRect.get(horse.id); lastRect.set(horse.id, now)
    if (prev && (Math.abs(prev.left - now.left) > 2 || Math.abs(prev.top - now.top) > 2) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.animate([{ transform: `translate(${prev.left - now.left}px, ${prev.top - now.top}px)` }, { transform: 'translate(0,0)' }], { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)' })
    }
  })
  useEffect(() => () => { const el = ref.current; if (el) lastRect.set(horse.id, el.getBoundingClientRect()) }, [horse.id])
  return (
    <div ref={ref} className={`horse-chip ${pending ? 'pending' : ''} ${ghost ? 'ghost' : ''}`} draggable
      title={[String(horse.name), group.length > 1 ? `Attached: ${group.length - 1}` : null, ...conditions].filter(Boolean).join('\n')}
      onDragStart={onDragStart} onDragEnd={onDragEnd} onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY) }}>
      <span className="chip-name">{String(horse.name)}</span>
      {conditions.length > 0 && <span className="chip-flag" aria-hidden="true"><Icon name="alert" size={10} /></span>}
    </div>
  )
}

function AreaBox({ area, scale, horses, subs, renderChips, onDrop, onEdit, onDelete, onGeom, onAddSub, onEditSub, onDeleteSub }: {
  area: Row; scale: number; horses: Row[]; subs: { area: Row; horses: Row[] }[]; renderChips: (list: Row[]) => JSX.Element[]
  onDrop: (horseId: string, target?: string) => void; onEdit: () => void; onDelete: () => void
  onGeom: (g: Partial<{ x: number; y: number; w: number; h: number }>) => void
  onAddSub: () => void; onEditSub: (sa: Row) => void; onDeleteSub: (sa: Row) => void
}) {
  const total = horses.length + subs.reduce((n, s) => n + s.horses.length, 0)
  const [geom, setGeom] = useState({ x: Number(area.x), y: Number(area.y), w: Number(area.w), h: Number(area.h) })
  useEffect(() => { setGeom({ x: Number(area.x), y: Number(area.y), w: Number(area.w), h: Number(area.h) }) }, [area.x, area.y, area.w, area.h])
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; start: typeof geom } | null>(null)
  const [over, setOver] = useState(false)
  const [overSub, setOverSub] = useState<string | null>(null)

  const down = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode, sx: e.clientX, sy: e.clientY, start: geom }
  }
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return
    const dx = (e.clientX - drag.current.sx) / scale, dy = (e.clientY - drag.current.sy) / scale
    const s = drag.current.start
    const snap = (v: number) => Math.max(0, Math.round(v / 20) * 20)
    setGeom(drag.current.mode === 'move' ? { ...s, x: snap(s.x + dx), y: snap(s.y + dy) } : { ...s, w: Math.max(200, snap(s.w + dx)), h: Math.max(140, snap(s.h + dy)) })
  }
  const up = () => {
    if (!drag.current) return
    drag.current = null
    if (geom.x !== Number(area.x) || geom.y !== Number(area.y) || geom.w !== Number(area.w) || geom.h !== Number(area.h)) onGeom(geom)
  }

  return (
    <div className={`area c-${String(area.color)} ${over ? 'over' : ''}`} style={{ left: geom.x, top: geom.y, width: geom.w, height: geom.h }}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); if (!overSub) onDrop(e.dataTransfer.getData('horse')) }}>
      <div className="area-head" onPointerDown={down('move')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={onEdit}>
        <AreaDot color={String(area.color)} />
        <strong>{String(area.name)}</strong>
        <Pill tone="neutral">{total}</Pill>
        <span className="spacer" />
        <button className="icon-btn" aria-label="Add pasture" onPointerDown={(e) => e.stopPropagation()} onClick={onAddSub}><Icon name="plus" size={15} /></button>
        <button className="icon-btn" aria-label="Edit area" onPointerDown={(e) => e.stopPropagation()} onClick={onEdit}><Icon name="edit" size={15} /></button>
        <button className="icon-btn danger" aria-label="Delete area" onPointerDown={(e) => e.stopPropagation()} onClick={onDelete}><Icon name="trash" size={15} /></button>
      </div>
      <div className="area-body">
        <div className="chips">{renderChips(horses)}</div>
        {subs.map(({ area: sa, horses: sh }) => (
          <div key={sa.id} className={`sub-area ${overSub === sa.id ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOverSub(sa.id) }} onDragLeave={() => setOverSub(null)}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOverSub(null); setOver(false); onDrop(e.dataTransfer.getData('horse'), sa.id) }}>
            <div className="sub-head" onDoubleClick={() => onEditSub(sa)}>
              <strong>{String(sa.name)}</strong><Pill tone="neutral">{sh.length}</Pill><span className="spacer" />
              <button className="icon-btn" aria-label="Edit pasture" onClick={() => onEditSub(sa)}><Icon name="edit" size={14} /></button>
              <button className="icon-btn danger" aria-label="Delete pasture" onClick={() => onDeleteSub(sa)}><Icon name="trash" size={14} /></button>
            </div>
            <div className="chips">{renderChips(sh)}</div>
          </div>
        ))}
      </div>
      <div className="resize" onPointerDown={down('resize')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-hidden="true" />
    </div>
  )
}

function findSpot(existing: Row[], w: number, h: number, canvasWidth: number) {
  const boxes = existing.filter((a) => !a.parent_id).map((a) => ({ x: Number(a.x), y: Number(a.y), w: Number(a.w), h: Number(a.h) }))
  const gap = 20
  const maxX = Math.max(gap, Math.max(canvasWidth, 1000) - w - gap)
  for (let y = gap; y < 20000; y += gap) for (let x = gap; x <= maxX; x += gap) {
    if (!boxes.some((b) => x < b.x + b.w + gap && x + w + gap > b.x && y < b.y + b.h + gap && y + h + gap > b.y)) return { x, y }
  }
  return { x: gap, y: gap }
}

function AreaDialog({ area, onClose, canvasWidth }: { area: Row | null; onClose: () => void; canvasWidth: number }) {
  const { tables, reload } = useStore()
  const [name, setName] = useState(area ? String(area.name) : '')
  const [color, setColor] = useState<Color>((area?.color as Color) ?? COLORS[(tables.pasture_areas?.filter((a) => !a.parent_id).length ?? 0) % COLORS.length])
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true)
    try { await upsertRow('pasture_areas', { name: name.trim(), color, ...(area ? {} : findSpot(tables.pasture_areas ?? [], 320, 220, canvasWidth)) }, area?.id); await reload('pasture_areas'); onClose() } finally { setBusy(false) }
  }
  return (
    <Modal title={area ? 'Edit area' : 'New area'} onClose={onClose} footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button type="submit" form="area-form" variant="primary" disabled={busy || !name.trim()}>{area ? 'Save' : 'Add'}</Button></>}>
      <form id="area-form" className="form-grid" onSubmit={save}>
        <div className="form-field wide"><label htmlFor="area-name">Name</label><input id="area-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus required /></div>
        {!area?.parent_id && <div className="form-field wide"><label>Color</label><div className="swatches">{COLORS.map((c) => <button key={c} type="button" className={`swatch c-${c} ${c === color ? 'on' : ''}`} aria-label={c} onClick={() => setColor(c)} />)}</div></div>}
      </form>
    </Modal>
  )
}

function SubAreaDialog({ parent, onClose, onAdd }: { parent: Row; onClose: () => void; onAdd: (name: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (!name.trim()) return; setBusy(true); try { await onAdd(name.trim()); onClose() } finally { setBusy(false) } }
  return (
    <Modal title={`New pasture in ${String(parent.name)}`} onClose={onClose} footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button type="submit" form="sub-form" variant="primary" disabled={busy || !name.trim()}>Add</Button></>}>
      <form id="sub-form" className="form-grid" onSubmit={save}>
        <div className="form-field wide"><label htmlFor="sub-name">Name</label><input id="sub-name" type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus required /></div>
      </form>
    </Modal>
  )
}

/* ---------- Conditions ---------- */
function HorseConditionsDialog({ horse, items, onManage, onClose }: { horse: Row; items: Row[]; onManage: () => void; onClose: () => void }) {
  const { reload } = useStore()
  const [sel, setSel] = useState<Set<string>>(new Set(Array.isArray(horse.condition_ids) ? (horse.condition_ids as string[]) : []))
  const [busy, setBusy] = useState(false)
  const save = async () => { setBusy(true); try { await upsertRow('horses', { condition_ids: [...sel] }, horse.id); await reload('horses'); onClose() } finally { setBusy(false) } }
  return (
    <Modal title={`${String(horse.name)} · conditions`} onClose={onClose}
      footer={<><Button variant="ghost" onClick={onManage}>Edit list</Button><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={save} disabled={busy}>Save</Button></>}>
      {items.length === 0 ? <p className="muted">No conditions defined yet. Use Edit list to add some.</p> : (
        <div className="checklist-grid">
          {items.map((c) => (
            <label key={c.id} className="check">
              <input type="checkbox" checked={sel.has(c.id)} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n })} />
              <span>{String(c.label)}</span>
            </label>
          ))}
        </div>
      )}
    </Modal>
  )
}

function ConditionItemsDialog({ items, onClose }: { items: Row[]; onClose: () => void }) {
  const { reload } = useStore()
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); if (!label.trim()) return
    setBusy(true)
    try { await upsertRow('condition_items', { label: label.trim(), sort_order: items.length + 1 }); await reload('condition_items'); setLabel('') } finally { setBusy(false) }
  }
  const remove = async (c: Row) => { setBusy(true); try { await deleteById('condition_items', c.id); await reload('condition_items') } finally { setBusy(false) } }
  return (
    <Modal title="Condition list" onClose={onClose} footer={<><span className="spacer" /><Button variant="primary" onClick={onClose}>Done</Button></>}>
      {items.length > 0 && (
        <ul className="list">
          {items.map((c) => <li key={c.id}><span className="list-title">{String(c.label)}</span><button className="icon-btn danger" aria-label="Remove" disabled={busy} onClick={() => remove(c)}><Icon name="trash" size={14} /></button></li>)}
        </ul>
      )}
      <form className="quick-add" onSubmit={add} style={{ marginTop: 12 }}>
        <input id="cond-new" type="text" placeholder="New condition" value={label} onChange={(e) => setLabel(e.target.value)} autoFocus />
        <Button type="submit" variant="primary" disabled={busy || !label.trim()}>Add</Button>
      </form>
    </Modal>
  )
}
