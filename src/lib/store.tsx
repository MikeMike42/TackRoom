import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { INTERNAL_TABLES, MODULES, moduleByKey, type ModuleKey, type Row } from './modules'
import { listProfiles, listTable, type Profile } from './api'
import { supabase } from './supabase'

type Tables = Record<ModuleKey, Row[] | undefined>

export type Settings = {
  calendar_ical_url: string | null
  calendar_last_synced_at: string | null
  calendar_last_error: string | null
  calendar_ignore_patterns?: string[]
  availability?: { dow: number; start: string; end: string }[]
  slot_minutes?: number
  booking_lead_hours?: number
  default_waiver_template_id?: string | null
  business_name?: string | null
  hourly_rate?: number
  planned_days_per_week?: number
  planned_hours_per_day?: number
  pay_period_start?: string
}

type Store = {
  tables: Tables
  settings: Settings | null
  profiles: Record<string, Profile>
  loading: boolean
  error: string | null
  reload: (key?: ModuleKey | 'settings') => Promise<void>
  /** Display label for a referenced row, e.g. a client's name. */
  labelFor: (key: ModuleKey, id: unknown) => string
}

const Ctx = createContext<Store | null>(null)

/** Supabase errors are plain objects, not Error instances. */
export function errMessage(e: unknown): string {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; details?: unknown; hint?: unknown; code?: unknown }
    const parts = [o.message, o.details, o.hint].filter((x): x is string => typeof x === 'string' && x.length > 0)
    if (parts.length) return parts.join(' — ')
    try { return JSON.stringify(e) } catch { /* fall through */ }
  }
  return String(e)
}

type Source = { key: ModuleKey; table: string; titleKey: string; orderBy: { column: string; ascending: boolean } }
const SOURCES: Source[] = [...MODULES, ...INTERNAL_TABLES]
const sourceByKey = (key: ModuleKey) => SOURCES.find((s) => s.key === key)!

export function StoreProvider({ children }: { children: ReactNode }) {
  const [tables, setTables] = useState<Tables>({} as Tables)
  const [settings, setSettings] = useState<Settings | null>(null)
  const [profiles, setProfiles] = useState<Record<string, Profile>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)

  const loadSettings = useCallback(async () => {
    const { data } = await supabase.from('settings').select('*').eq('id', 1).maybeSingle()
    if (mounted.current) setSettings((data as Settings) ?? { calendar_ical_url: null, calendar_last_synced_at: null, calendar_last_error: null })
  }, [])

  const reload = useCallback(async (key?: ModuleKey | 'settings') => {
    if (key === 'settings') return loadSettings()
    const srcs = key ? [sourceByKey(key)] : SOURCES
    // Load each table on its own so one failure (e.g. a migration not run yet) doesn't blank the rest.
    const results = await Promise.allSettled(srcs.map((s) => listTable(s.table, s.orderBy)))
    if (!mounted.current) return
    const failures = results.flatMap((r, i) => (r.status === 'rejected' ? [`${srcs[i].table}: ${errMessage(r.reason)}`] : []))
    setTables((t) => {
      const next = { ...t }
      results.forEach((r, i) => { if (r.status === 'fulfilled') next[srcs[i].key] = r.value })
      return next
    })
    setError(failures.length ? failures.join(' · ') : null)
  }, [loadSettings])

  useEffect(() => {
    mounted.current = true
    ;(async () => {
      await Promise.all([
        reload(),
        loadSettings(),
        listProfiles().then((ps) => {
          if (mounted.current) setProfiles(Object.fromEntries(ps.map((p) => [p.id, p])))
        }),
      ])
      if (mounted.current) setLoading(false)
    })()

    // Live updates: when a teammate changes a table, refetch just that table.
    const channel = supabase
      .channel('tack-room-live')
      .on('postgres_changes', { event: '*', schema: 'public' }, (payload) => {
        if (payload.table === 'settings') { void loadSettings(); return }
        const src = SOURCES.find((s) => s.table === payload.table)
        if (src) void reload(src.key)
      })
      .subscribe()

    return () => {
      mounted.current = false
      void supabase.removeChannel(channel)
    }
  }, [reload, loadSettings])

  const labelFor = useCallback(
    (key: ModuleKey, id: unknown) => {
      if (!id) return ''
      const titleKey = moduleByKey(key)?.titleKey ?? sourceByKey(key).titleKey
      const row = tables[key]?.find((r) => r.id === id)
      return row ? String(row[titleKey] ?? '') : '…'
    },
    [tables],
  )

  const value = useMemo(
    () => ({ tables, settings, profiles, loading, error, reload, labelFor }),
    [tables, settings, profiles, loading, error, reload, labelFor],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useStore() {
  const s = useContext(Ctx)
  if (!s) throw new Error('useStore outside StoreProvider')
  return s
}
