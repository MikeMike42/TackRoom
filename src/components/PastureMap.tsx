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
const COLORS = ['green', 'blue', 'amber', 'rose', 'violet', 'slate'] as const
type Color = typeof COLORS[number]
const UNASSIGNED = '__none__'

/** Where every horse is on a date: latest placement whose effective_from <= date. */
function layoutOn(date: string, placements: Row[], horses: Row[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const h of horses) out[h.id] = UNASSIGNED
  const sorted = [...placements].filter((p) => String(p.effective_from) <= date).sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
  for (const p of sorted) out[String(p.horse_id)] = p.area_id ? String(p.area_id) : UNASSIGNED
  return out
}

/* ---------- page ---------- */
export function PastureMap() {
  const { tables, reload, labelFor } = useStore()
  const horses = (tables.horses ?? []).filter((h) => h.lease_status !== 'retired')
  const allAreas = tables.pasture_areas ?? []
  const areas = allAreas.filter((a) => !a.parent_id)
  const subsOf = (parentId: string) => allAreas.filter((a) => a.parent_id === parentId).sort((a, b) => Number(a.sort_order) - Number(b.sort_order))
  const placements = tables.horse_placements ?? []
  const links = tables.horse_links ?? []

  const [date, setDate] = useState(todayIso)
  const [view, setView] = useState<'map' | 'list'>('map')
  const [pending, setPending] = useState<Record<string, string>>({})   // horseId -> areaId|UNASSIGNED (unsaved)
  const [menu, setMenu] = useState<{ horse: Row; x: number; y: number } | null>(null)
  const [attachFor, setAttachFor] = useState<Row | null>(null)
  const [condFor, setCondFor] = useState<Row | null>(null)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [lastAdded, setLastAdded] = useState<Row | null>(null)
  const [confirmHorse, setConfirmHorse] = useState<Row | null>(null)
  const quickAdd = async (e: React.FormEvent) => {
    e.preventDefault()
    const name = newName.trim()
    if (!name) return
    setBusy(true)
    try {
      const row = await upsertRow('horses', { name, lease_status: 'lesson_only' })
      await reload('horses'); setLastAdded(row); setNewName(''); setFlash(null)
    } finally { setBusy(false) }
  }
  const undoAdd = async () => { if (!lastAdded) return; await deleteById('horses', lastAdded.id); await reload('horses'); setLastAdded(null) }
  const removeHorse = async (h: Row) => { await deleteById('horses', h.id); await Promise.all([reload('horses'), reload('horse_placements'), reload('horse_links')]); setConfirmHorse(null) }
  const [editArea, setEditArea] = useState<Row | 'new' | null>(null)
  const [confirmArea, setConfirmArea] = useState<Row | null>(null)
  const [window_, setWindow] = useState(365)
  const [busy, setBusy] = useState(false)
  const [flash, setFlash] = useState<string | null>(null)

  const saved = useMemo(() => layoutOn(date, placements, horses), [date, placements, horses])
  const current = useMemo(() => ({ ...saved, ...pending }), [saved, pending])
  const unsavedCount = Object.keys(pending).filter((h) => pending[h] !== saved[h]).length
  const movingThisMonth = useMemo(() => new Set(placements.filter((p) => String(p.effective_from).slice(0, 7) === date.slice(0, 7)).map((p) => String(p.horse_id))), [placements, date])

  const buddies = (horseId: string) => links.flatMap((l) => (l.horse_a === horseId ? [String(l.horse_b)] : l.horse_b === horseId ? [String(l.horse_a)] : []))

  const moveHorse = (horseId: string, areaId: string) => {
    if (tl.active) { setFlash('Exit the timeline to move horses.'); return }
    if (current[horseId] === areaId) { setFlash(`${labelFor('horses', horseId)} is already in ${areaId === UNASSIGNED ? 'Unassigned' : areaName(areaId)}.`); return }
    setFlash(`${labelFor('horses', horseId)} to ${areaId === UNASSIGNED ? 'Unassigned' : areaName(areaId)}. Not saved yet; click Remember date to save.`)
    const group = [horseId, ...buddies(horseId)]
    setPending((p) => { const n = { ...p }; for (const id of group) n[id] = areaId; return n })
  }

  const remember = async () => {
    setBusy(true)
    try {
      for (const [horseId, areaId] of Object.entries(pending)) {
        if (areaId === saved[horseId]) continue
        const existing = placements.find((p) => p.horse_id === horseId && String(p.effective_from) === date)
        const values = { horse_id: horseId, area_id: areaId === UNASSIGNED ? null : areaId, effective_from: date }
        await upsertRow('horse_placements', values, existing?.id)
      }
      await reload('horse_placements')
      setPending({})
    } finally { setBusy(false) }
  }

  /* Moves list: placements in the window from the selected date forward. */
  const moves = useMemo(() => {
    const end = addDays(date, window_)
    const list = placements.filter((p) => String(p.effective_from) >= date && String(p.effective_from) <= end).sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
    const byDate = new Map<string, Row[]>()
    for (const p of list) byDate.set(String(p.effective_from), [...(byDate.get(String(p.effective_from)) ?? []), p])
    return [...byDate.entries()]
  }, [placements, date, window_])

  /* ---------- Timeline mode ---------- */
  const [tl, setTl] = useState<{ active: boolean; idx: number; playing: boolean; speed: number }>({ active: false, idx: 0, playing: false, speed: 1 })
  const months = useMemo(() => {
    const ym = (d: string) => d.slice(0, 7)
    const keys = [...placements.map((p) => ym(String(p.effective_from))), ...horses.map((h) => ym(String(h.created_at ?? todayIso()))), ym(todayIso())]
    const min = prevMonth(keys.reduce((a, b) => (a < b ? a : b))); const max = keys.reduce((a, b) => (a > b ? a : b))
    const out: string[] = []
    let [y, m] = min.split('-').map(Number)
    const [ey, em] = max.split('-').map(Number)
    while (y < ey || (y === ey && m <= em)) { out.push(`${y}-${String(m).padStart(2, '0')}`); m++; if (m > 12) { m = 1; y++ } }
    return out
  }, [placements, horses])
  const monthsWithMoves = useMemo(() => new Set(placements.map((p) => String(p.effective_from).slice(0, 7))), [placements])
  const returnDate = useRef(todayIso())
  const changeDate = (d: string) => { if (!d) return; if (unsavedCount) { setFlash('Save or discard your unsaved moves before changing the date.'); return } setFlash(null); setDate(d) }
  const gotoMonth = (idx: number) => { const i = Math.max(0, Math.min(months.length - 1, idx)); setTl((t) => ({ ...t, idx: i })); setDate(endOfMonth(months[i])) }
  const startTimeline = () => {
    if (unsavedCount) { setFlash('Save or discard your unsaved moves before playing the timeline.'); return }
    returnDate.current = date
    setTl({ active: true, idx: 0, playing: true, speed: 1 }); setDate(endOfMonth(months[0]))
  }
  const exitTimeline = () => { setTl({ active: false, idx: 0, playing: false, speed: 1 }); setDate(returnDate.current) }
  useEffect(() => {
    if (!tl.active || !tl.playing) return
    const t = setInterval(() => {
      setTl((cur) => {
        if (cur.idx >= months.length - 1) return { ...cur, playing: false }
        const next = cur.idx + 1; setDate(endOfMonth(months[next])); return { ...cur, idx: next }
      })
    }, 1200 / tl.speed)
    return () => clearInterval(t)
  }, [tl.active, tl.playing, tl.speed, months])

  const monthStart = date.slice(0, 7) + '-01'
  const monthMoves = placements.filter((p) => String(p.effective_from).startsWith(date.slice(0, 7))).sort((a, b) => String(a.effective_from).localeCompare(String(b.effective_from)))
  const monthAdded = horses.filter((h) => String(h.created_at ?? '').startsWith(date.slice(0, 7)))

  useEffect(() => { const close = () => setMenu(null); window.addEventListener('click', close); window.addEventListener('scroll', close, true); return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true) } }, [])

  /* Area geometry persistence */
  const saveGeom = async (a: Row, g: Partial<{ x: number; y: number; w: number; h: number }>) => {
    await upsertRow('pasture_areas', g, a.id); await reload('pasture_areas')
  }

  const canvasRef = useRef<HTMLDivElement>(null)
  const horsesIn = (areaId: string) => horses.filter((h) => current[h.id] === areaId)
  const unassigned = horsesIn(UNASSIGNED)
  const areaColor = (id: string) => { const a = allAreas.find((x) => x.id === id); const top = a?.parent_id ? allAreas.find((x) => x.id === a.parent_id) : a; return String(top?.color ?? 'slate') }
  const areaName = (id: unknown) => { if (!id) return 'Unassigned'; const a = allAreas.find((x) => x.id === id); if (!a) return '…'; return a.parent_id ? `${labelFor('pasture_areas', a.parent_id)} › ${String(a.name)}` : String(a.name) }
  const [subFor, setSubFor] = useState<Row | null>(null)
  const addSub = async (parent: Row, name: string) => {
    const n = subsOf(parent.id).length
    await upsertRow('pasture_areas', { name, parent_id: parent.id, color: parent.color, sort_order: n + 1 }); await reload('pasture_areas')
  }

  return (
    <section className="module pasture">
      <header className="module-head">
        <div>
          <h1>Pasture map</h1>
          <p className="blurb">See where every horse is on any date. Drag horses between areas, then click <strong>Remember date</strong> to save the layout from that date onward. Right-click a horse to attach a buddy or add conditions.</p>
        </div>
      </header>

      {/* Time selection / timeline */}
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
            {months.map((m, i) => <span key={m} className={`tl-tick ${monthsWithMoves.has(m) ? 'has' : ''} ${m.endsWith('-01') ? 'year' : ''}`} style={{ left: `${months.length > 1 ? (i / (months.length - 1)) * 100 : 0}%` }} title={m}>{m.endsWith('-01') ? <em>{m.slice(0, 4)}</em> : null}</span>)}
          </div>
          <div className="tl-foot">
            <span className="small tl-summary">
              {monthMoves.length === 0 && monthAdded.length === 0 ? `No moves in ${new Date(monthStart + 'T00:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}.` : (
                <>
                  {[...monthMoves.reduce((m, p) => { const k = String(p.area_id ?? UNASSIGNED); m.set(k, [...(m.get(k) ?? []), labelFor('horses', p.horse_id)]); return m }, new Map<string, string[]>()).entries()].map(([k, names]) => (
                    <span key={k} className="tl-line"><strong>{names.join(', ')}</strong> move{names.length === 1 ? 's' : ''} to <AreaDot color={k === UNASSIGNED ? 'slate' : areaColor(k)} /> {k === UNASSIGNED ? 'Unassigned' : areaName(k)}</span>
                  ))}
                  {monthAdded.map((h) => <span key={h.id} className="tl-line"><strong>{String(h.name)}</strong> joins <AreaDot color="slate" /> Unassigned</span>)}
                </>
              )}
            </span>
            <span className="muted small"><span className="tl-legend" /> Month with moves</span>
          </div>
        </div>
      ) : (
      <div className="panel time-panel">
        <div className="time-row">
          <label htmlFor="map-date" className="time-label">Showing</label>
          <input id="map-date" type="date" value={date} onChange={(e) => changeDate(e.target.value)} />
          <Button onClick={() => changeDate(todayIso())}>Today</Button>
          <Button variant="ghost" onClick={() => changeDate(addDays(date, -1))} aria-label="Previous day"><Icon name="chevron" size={16} /></Button>
          <Button variant="ghost" onClick={() => changeDate(addDays(date, 1))} aria-label="Next day"><Icon name="chevron" size={16} /></Button>
          <span className="spacer" />
          <Button variant="primary" onClick={remember} disabled={!unsavedCount || busy}>{busy ? 'Saving…' : 'Remember date'}</Button>
          <Button onClick={() => setPending({})} disabled={!unsavedCount}>Discard changes</Button>
          <span className="muted small">{unsavedCount ? `${unsavedCount} unsaved move${unsavedCount === 1 ? '' : 's'} from ${fmtDate(date)} onward` : 'No unsaved moves.'}</span>
        </div>
        {flash && <p className="muted small">{flash}</p>}
      </div>
      )}

      <div className="pasture-grid">
        <div className="panel map-panel">
          <div className="map-toolbar">
            <div className="md-tabs tabs" role="tablist">
              <button role="tab" aria-selected={view === 'map'} className={view === 'map' ? 'on' : ''} onClick={() => setView('map')}>Property view</button>
              <button role="tab" aria-selected={view === 'list'} className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>Horse list <span className="muted">{horses.length}</span></button>
            </div>
            <span className="spacer" />
            <Button icon="plus" onClick={() => setEditArea('new')} disabled={tl.active}>Add area</Button>
            <Button variant="primary" icon="plus" onClick={() => { setAdding(true); setLastAdded(null) }} disabled={tl.active}>Add horse</Button>
          </div>
          {adding && (
            <form className="quick-add" onSubmit={quickAdd}>
              <input id="quick-horse" type="text" placeholder="Horse name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
              <Button type="submit" variant="primary" disabled={busy || !newName.trim()}>Add</Button>
              <Button type="button" onClick={() => { setAdding(false); setLastAdded(null) }}>Done</Button>
              {lastAdded && <span className="muted small">Added <strong>{String(lastAdded.name)}</strong>. Drag the circle into an area. <button type="button" className="link-btn" onClick={undoAdd}>Undo</button> · <Link to="/horses" className="link-btn">Add details</Link></span>}
            </form>
          )}

          {view === 'map' ? (
            <>
              <div className="unassigned" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); moveHorse(e.dataTransfer.getData('horse'), UNASSIGNED) }}>
                <div className="unassigned-head"><span>Unassigned on {fmtDate(date)}</span><span className="muted">{unassigned.length}</span></div>
                <div className="chips">
                  {unassigned.length === 0 && <span className="muted small">New horses land here. Drag them into an area.</span>}
                  {unassigned.map((h) => <HorseChip key={h.id} horse={h} pending={tl.active ? movingThisMonth.has(h.id) : pending[h.id] !== undefined && pending[h.id] !== saved[h.id]} buddies={buddies(h.id)} onMenu={(x, y) => setMenu({ horse: h, x, y })} />)}
                </div>
              </div>

              <div className="canvas" ref={canvasRef}>
                {areas.length === 0 && <p className="muted canvas-empty">No areas yet. Click <strong>Add area</strong> to draw your first pasture, paddock or stall block.</p>}
                {areas.map((a) => (
                  <AreaBox key={a.id} area={a} horses={horsesIn(a.id)} subs={subsOf(a.id).map((sa) => ({ area: sa, horses: horsesIn(sa.id) }))}
                    pendingIds={tl.active ? movingThisMonth : new Set(Object.keys(pending).filter((h) => pending[h] !== saved[h]))} buddies={buddies}
                    onDrop={(horseId, target) => moveHorse(horseId, target ?? a.id)} onMenu={(h, x, y) => setMenu({ horse: h, x, y })}
                    onEdit={() => setEditArea(a)} onDelete={() => setConfirmArea(a)} onGeom={(g) => void saveGeom(a, g)}
                    onAddSub={() => setSubFor(a)} onEditSub={(sa) => setEditArea(sa)} onDeleteSub={(sa) => setConfirmArea(sa)} />
                ))}
              </div>
            </>
          ) : (
            <div className="horse-cards">
              {horses.map((h) => {
                const loc = current[h.id]
                const changed = pending[h.id] !== undefined && pending[h.id] !== saved[h.id]
                return (
                  <div key={h.id} className="horse-card" onContextMenu={(e) => { e.preventDefault(); setMenu({ horse: h, x: e.clientX, y: e.clientY }) }}>
                    <div className="horse-card-head">
                      <AreaDot color={loc === UNASSIGNED ? 'slate' : areaColor(loc)} />
                      <strong>{String(h.name)}</strong>
                      {buddies(h.id).length > 0 && <span className="muted small">with {buddies(h.id).map((b) => labelFor('horses', b)).join(', ')}</span>}
                      <span className="spacer" />
                      <button className="icon-btn danger" aria-label="Remove horse" onClick={() => setConfirmHorse(h)}><Icon name="trash" size={15} /></button>
                    </div>
                    <select aria-label="Area" value={loc} onChange={(e) => moveHorse(h.id, e.target.value)} className={changed ? 'unmatched' : ''}>
                      <option value={UNASSIGNED}>Unassigned</option>
                      {areas.map((a) => [<option key={a.id} value={a.id}>{String(a.name)}</option>, ...subsOf(a.id).map((sa) => <option key={sa.id} value={sa.id}>{'\u00a0\u00a0› '}{String(sa.name)}</option>)])}
                    </select>
                    {h.conditions ? <p className="small cond-text">{String(h.conditions)}</p> : null}
                    <button type="button" className="link-btn" onClick={() => setCondFor(h)}>{h.conditions ? 'Edit conditions' : 'Add conditions'}</button>
                  </div>
                )
              })}
            </div>
          )}

          <div className="period">
            <h2>Moves in {new Date(monthStart + 'T00:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
            {monthMoves.length === 0 && monthAdded.length === 0 && !unsavedCount ? <p className="muted">No moves recorded this month.</p> : (
              <ul className="list">
                {Object.entries(pending).filter(([h, a]) => a !== saved[h]).map(([h, a]) => (
                  <li key={'pending-' + h} className="pending-move">
                    <span><Pill tone="warn">Unsaved</Pill> <span className="list-title">{labelFor('horses', h)}</span> <span className="muted">→</span> <AreaDot color={a === UNASSIGNED ? 'slate' : areaColor(a)} /> {a === UNASSIGNED ? 'Unassigned' : areaName(a)}</span>
                    <span className="muted small num">{fmtDate(date)}</span>
                  </li>
                ))}
                {monthAdded.map((h) => (
                  <li key={'added-' + h.id}><span><span className="list-title">{String(h.name)}</span> <span className="muted">added</span></span><span className="muted small num">{fmtDate(String(h.created_at).slice(0, 10))}</span></li>
                ))}
                {monthMoves.map((p) => (
                  <li key={p.id}>
                    <span><span className="list-title">{labelFor('horses', p.horse_id)}</span> <span className="muted">→</span> <AreaDot color={p.area_id ? areaColor(String(p.area_id)) : 'slate'} /> {areaName(p.area_id)}</span>
                    <span className="muted small num">{fmtDate(p.effective_from)} <button className="icon-btn danger" aria-label="Remove move" onClick={async () => { await deleteById('horse_placements', p.id); await reload('horse_placements') }}><Icon name="trash" size={14} /></button></span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <aside className="panel moves-panel">
          <div className="moves-head">
            <h2>List of moves <span className="muted">{moves.reduce((n, [, ps]) => n + ps.length, 0)}</span></h2>
            <Button variant="primary" icon="chevron" onClick={tl.active ? exitTimeline : startTimeline}>{tl.active ? 'Exit timeline' : 'Play timeline'}</Button>
          </div>
          <label htmlFor="moves-window" className="small muted">Show</label>
          <select id="moves-window" value={window_} onChange={(e) => setWindow(Number(e.target.value))}>
            <option value={30}>Next 30 days</option><option value={90}>Next 90 days</option><option value={365}>Next 365 days</option><option value={3650}>Everything ahead</option>
          </select>
          {moves.length === 0 ? <p className="muted small">No moves scheduled from {fmtDate(date)}. Pick a future date, drag horses, and click Remember date.</p> : (
            <div className="moves">
              {moves.map(([d, ps]) => (
                <div key={d} className={`move-day ${d === date ? 'on' : ''}`}>
                  <div className="move-date"><span className="mono">{fmtDate(d)}</span><button className="link-btn small" onClick={() => { if (unsavedCount && !tl.active) { setFlash('Save or discard your unsaved moves first.'); return } setTl({ active: false, idx: 0, playing: false, speed: 1 }); setDate(d) }}>Show on map</button></div>
                  {ps.map((p) => <div key={p.id} className="move-line"><strong>{labelFor('horses', p.horse_id)}</strong> moved to <AreaDot color={p.area_id ? areaColor(String(p.area_id)) : 'slate'} /> {areaName(p.area_id)}</div>)}
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>

      {/* Context menu */}
      {menu && (
        <div className="ctx" style={{ left: Math.min(menu.x, window.innerWidth - 240), top: Math.min(menu.y, window.innerHeight - 200) }} onClick={(e) => e.stopPropagation()}>
          <div className="ctx-title">{String(menu.horse.name)}</div>
          {menu.horse.conditions ? <div className="ctx-note">{String(menu.horse.conditions)}</div> : null}
          <button onClick={() => { setCondFor(menu.horse); setMenu(null) }}>{menu.horse.conditions ? 'Edit conditions' : 'Add conditions'}</button>
          <button onClick={() => { setAttachFor(menu.horse); setMenu(null) }}>Attach…</button>
          {buddies(menu.horse.id).map((b) => (
            <button key={b} onClick={async () => { const l = links.find((x) => (x.horse_a === menu.horse.id && x.horse_b === b) || (x.horse_b === menu.horse.id && x.horse_a === b)); if (l) { await deleteById('horse_links', l.id); await reload('horse_links') } setMenu(null) }}>Detach from {labelFor('horses', b)}</button>
          ))}
          <hr />
          <button className="danger" onClick={() => { moveHorse(menu.horse.id, UNASSIGNED); setMenu(null) }}>Remove from area</button>
        </div>
      )}

      {attachFor && (
        <Modal title={`Attach ${String(attachFor.name)} to…`} onClose={() => setAttachFor(null)}>
          <p className="muted small">Attached horses move together: drag one and the other follows.</p>
          <ul className="list">
            {horses.filter((h) => h.id !== attachFor.id && !buddies(attachFor.id).includes(h.id)).map((h) => (
              <li key={h.id}><span className="list-title">{String(h.name)}</span><Button onClick={async () => { await upsertRow('horse_links', { horse_a: attachFor.id, horse_b: h.id }); await reload('horse_links'); setAttachFor(null) }}>Attach</Button></li>
            ))}
          </ul>
        </Modal>
      )}

      {condFor && <ConditionsDialog horse={condFor} onClose={() => setCondFor(null)} />}
      {subFor && <SubAreaDialog parent={subFor} onClose={() => setSubFor(null)} onAdd={(name) => addSub(subFor, name)} />}
      {confirmHorse && (
        <Modal title={`Remove ${String(confirmHorse.name)}?`} onClose={() => setConfirmHorse(null)}
          footer={<><span className="spacer" /><Button onClick={() => setConfirmHorse(null)}>Keep</Button><Button variant="danger" onClick={() => removeHorse(confirmHorse)}>Remove horse</Button></>}>
          <p>This deletes the horse from Tack Room entirely, including its placement history. To keep the record but take it off the map, set its status to <em>Retired</em> under Horses instead.</p>
        </Modal>
      )}
      {editArea && <AreaDialog area={editArea === 'new' ? null : editArea} onClose={() => setEditArea(null)} canvasWidth={canvasRef.current?.clientWidth ?? 900} />}
      {confirmArea && (
        <Modal title={`Delete ${String(confirmArea.name)}?`} onClose={() => setConfirmArea(null)}
          footer={<><span className="spacer" /><Button onClick={() => setConfirmArea(null)}>Keep it</Button><Button variant="danger" onClick={async () => { await deleteById('pasture_areas', confirmArea.id); await Promise.all([reload('pasture_areas'), reload('horse_placements')]); setConfirmArea(null) }}>Delete area</Button></>}>
          <p>{confirmArea.parent_id ? 'Horses in this pasture become unassigned on the dates they were in it.' : 'Its pastures are deleted too. Horses placed here become unassigned on the dates they were in it.'} Past records keep the dates but lose the name.</p>
        </Modal>
      )}
    </section>
  )
}

/* ---------- pieces ---------- */
function AreaDot({ color }: { color: string }) { return <span className={`area-dot c-${color}`} aria-hidden="true" /> }

/** Last known screen position of each chip, so a chip that re-mounts in another area can glide from where it was. */
const lastRect = new Map<string, DOMRect>()

function HorseChip({ horse, pending, buddies, onMenu }: { horse: Row; pending: boolean; buddies: string[]; onMenu: (x: number, y: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const now = el.getBoundingClientRect()
    const prev = lastRect.get(horse.id)
    lastRect.set(horse.id, now)
    if (prev && (Math.abs(prev.left - now.left) > 2 || Math.abs(prev.top - now.top) > 2) && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.animate([{ transform: `translate(${prev.left - now.left}px, ${prev.top - now.top}px)` }, { transform: 'translate(0,0)' }], { duration: 700, easing: 'cubic-bezier(.2,.8,.2,1)' })
    }
  })
  useEffect(() => () => { const el = ref.current; if (el) lastRect.set(horse.id, el.getBoundingClientRect()) }, [horse.id])
  return (
    <div
      ref={ref}
      className={`horse-chip ${pending ? 'pending' : ''} ${buddies.length ? 'linked' : ''}`}
      draggable
      title={[horse.conditions ? String(horse.conditions) : null, pending ? 'Unsaved move' : null].filter(Boolean).join('\n') || undefined}
      onDragStart={(e) => { e.dataTransfer.setData('horse', horse.id); e.dataTransfer.effectAllowed = 'move' }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(e.clientX, e.clientY) }}
    >
      <span>{String(horse.name)}</span>
      {horse.conditions ? <span className="chip-flag" aria-label="Has conditions"><Icon name="alert" size={11} /></span> : null}
      {buddies.length ? <span className="chip-link" aria-label="Attached"><Icon name="layers" size={11} /></span> : null}
    </div>
  )
}

function AreaBox({ area, horses, subs, pendingIds, buddies, onDrop, onMenu, onEdit, onDelete, onGeom, onAddSub, onEditSub, onDeleteSub }: {
  area: Row; horses: Row[]; subs: { area: Row; horses: Row[] }[]; pendingIds: Set<string>; buddies: (id: string) => string[]
  onDrop: (horseId: string, target?: string) => void; onMenu: (h: Row, x: number, y: number) => void; onEdit: () => void; onDelete: () => void
  onGeom: (g: Partial<{ x: number; y: number; w: number; h: number }>) => void
  onAddSub: () => void; onEditSub: (sa: Row) => void; onDeleteSub: (sa: Row) => void
}) {
  const total = horses.length + subs.reduce((n, s) => n + s.horses.length, 0)
  const [overSub, setOverSub] = useState<string | null>(null)
  const [geom, setGeom] = useState({ x: Number(area.x), y: Number(area.y), w: Number(area.w), h: Number(area.h) })
  useEffect(() => { setGeom({ x: Number(area.x), y: Number(area.y), w: Number(area.w), h: Number(area.h) }) }, [area.x, area.y, area.w, area.h])
  const drag = useRef<{ mode: 'move' | 'resize'; sx: number; sy: number; start: typeof geom } | null>(null)
  const [over, setOver] = useState(false)

  const down = (mode: 'move' | 'resize') => (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault(); e.stopPropagation()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    drag.current = { mode, sx: e.clientX, sy: e.clientY, start: geom }
  }
  const move = (e: React.PointerEvent) => {
    if (!drag.current) return
    const dx = e.clientX - drag.current.sx, dy = e.clientY - drag.current.sy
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
        <button className="icon-btn" aria-label="Add pasture inside this area" title="Add pasture" onPointerDown={(e) => e.stopPropagation()} onClick={onAddSub}><Icon name="plus" size={15} /></button>
        <button className="icon-btn" aria-label="Edit area" onPointerDown={(e) => e.stopPropagation()} onClick={onEdit}><Icon name="edit" size={15} /></button>
        <button className="icon-btn danger" aria-label="Delete area" onPointerDown={(e) => e.stopPropagation()} onClick={onDelete}><Icon name="trash" size={15} /></button>
      </div>
      <div className="area-body">
        <div className="chips">
          {horses.length === 0 && subs.length === 0 && <span className="muted small drop-hint">Drop horses here</span>}
          {horses.map((h) => <HorseChip key={h.id} horse={h} pending={pendingIds.has(h.id)} buddies={buddies(h.id)} onMenu={(x, y) => onMenu(h, x, y)} />)}
        </div>
        {subs.map(({ area: sa, horses: sh }) => (
          <div key={sa.id} className={`sub-area ${overSub === sa.id ? 'over' : ''}`}
            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOverSub(sa.id) }} onDragLeave={() => setOverSub(null)}
            onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOverSub(null); setOver(false); onDrop(e.dataTransfer.getData('horse'), sa.id) }}>
            <div className="sub-head" onDoubleClick={() => onEditSub(sa)}>
              <strong>{String(sa.name)}</strong>
              <Pill tone="neutral">{sh.length}</Pill>
              <span className="spacer" />
              <button className="icon-btn" aria-label="Edit pasture" onClick={() => onEditSub(sa)}><Icon name="edit" size={14} /></button>
              <button className="icon-btn danger" aria-label="Delete pasture" onClick={() => onDeleteSub(sa)}><Icon name="trash" size={14} /></button>
            </div>
            <div className="chips">
              {sh.length === 0 && <span className="muted small drop-hint">Drop horses here</span>}
              {sh.map((h) => <HorseChip key={h.id} horse={h} pending={pendingIds.has(h.id)} buddies={buddies(h.id)} onMenu={(x, y) => onMenu(h, x, y)} />)}
            </div>
          </div>
        ))}
      </div>
      {area.notes ? <div className="area-notes muted small">{String(area.notes)}</div> : null}
      <div className="resize" onPointerDown={down('resize')} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-hidden="true" />
    </div>
  )
}

/** First grid-aligned spot where a w×h box fits without overlapping existing top-level areas, wrapping rows. */
function findSpot(existing: Row[], w: number, h: number, canvasWidth: number) {
  const boxes = existing.filter((a) => !a.parent_id).map((a) => ({ x: Number(a.x), y: Number(a.y), w: Number(a.w), h: Number(a.h) }))
  const gap = 20
  const maxX = Math.max(gap, canvasWidth - w - gap)
  for (let y = gap; y < 20000; y += gap) {
    for (let x = gap; x <= maxX; x += gap) {
      const clash = boxes.some((b) => x < b.x + b.w + gap && x + w + gap > b.x && y < b.y + b.h + gap && y + h + gap > b.y)
      if (!clash) return { x, y }
    }
  }
  return { x: gap, y: gap }
}

function AreaDialog({ area, onClose, canvasWidth }: { area: Row | null; onClose: () => void; canvasWidth: number }) {
  const { tables, reload } = useStore()
  const [name, setName] = useState(area ? String(area.name) : '')
  const [color, setColor] = useState<Color>((area?.color as Color) ?? COLORS[(tables.pasture_areas?.length ?? 0) % COLORS.length])
  const [notes, setNotes] = useState(area ? String(area.notes ?? '') : '')
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true)
    try {
      const values = { name: name.trim(), color, notes: notes.trim() || null, ...(area ? {} : findSpot(tables.pasture_areas ?? [], 320, 220, canvasWidth)) }
      await upsertRow('pasture_areas', values, area?.id); await reload('pasture_areas'); onClose()
    } finally { setBusy(false) }
  }
  return (
    <Modal title={area ? 'Edit area' : 'New area'} onClose={onClose} footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button type="submit" form="area-form" variant="primary" disabled={busy || !name.trim()}>{area ? 'Save' : 'Add area'}</Button></>}>
      <form id="area-form" className="form-grid" onSubmit={save}>
        <div className="form-field wide"><label htmlFor="area-name">Name</label><input id="area-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. North pasture, Paddock 2, Barn stalls" autoFocus required /></div>
        <div className="form-field wide"><label>Color</label><div className="swatches">{COLORS.map((c) => <button key={c} type="button" className={`swatch c-${c} ${c === color ? 'on' : ''}`} aria-label={c} onClick={() => setColor(c)} />)}</div></div>
        <div className="form-field wide"><label htmlFor="area-notes">Notes</label><textarea id="area-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Water trough on the east fence; gate sticks in winter." /></div>
      </form>
    </Modal>
  )
}

function SubAreaDialog({ parent, onClose, onAdd }: { parent: Row; onClose: () => void; onAdd: (name: string) => Promise<void> }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (!name.trim()) return; setBusy(true); try { await onAdd(name.trim()); onClose() } finally { setBusy(false) } }
  return (
    <Modal title={`New pasture in ${String(parent.name)}`} onClose={onClose} footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button type="submit" form="sub-form" variant="primary" disabled={busy || !name.trim()}>Add pasture</Button></>}>
      <form id="sub-form" className="form-grid" onSubmit={save}>
        <div className="form-field wide"><label htmlFor="sub-name">Name</label><input id="sub-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pasture 1, Round pen, Dry lot" autoFocus required /></div>
        <p className="help wide">Pastures sit inside the area and share its color. Horses can be in the area itself or in one of its pastures.</p>
      </form>
    </Modal>
  )
}

function ConditionsDialog({ horse, onClose }: { horse: Row; onClose: () => void }) {
  const { reload } = useStore()
  const [text, setText] = useState(String(horse.conditions ?? ''))
  const [busy, setBusy] = useState(false)
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true)
    try { await upsertRow('horses', { conditions: text.trim() || null }, horse.id); await reload('horses'); onClose() } finally { setBusy(false) }
  }
  return (
    <Modal title={`Conditions for ${String(horse.name)}`} onClose={onClose} footer={<><span className="spacer" /><Button onClick={onClose}>Cancel</Button><Button type="submit" form="cond-form" variant="primary" disabled={busy}>Save</Button></>}>
      <form id="cond-form" className="form-grid" onSubmit={save}>
        <div className="form-field wide">
          <label htmlFor="cond">Anything staff must know when moving or turning out this horse</label>
          <textarea id="cond" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder={'Not with geldings\nNo grass after 10am (laminitis)\nNeeds trailer with ramp'} autoFocus />
          <small className="help">Shown when hovering the horse on the map and in the horse list.</small>
        </div>
      </form>
    </Modal>
  )
}
