import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { INTERNAL_TABLES, MODULES, moduleByKey, type ModuleKey, type Row } from './modules'
import { listProfiles, listTable, type Profile } from './api'
import { supabase } from './supabase'

type Tables = Record<ModuleKey, Row[] | undefined>

export type Settings = {
  calendar_ical_url: string | null
  calendar_last_synced_at: string | null
  calendar_last_error: string | null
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
    const { data } = await supabase.from('settings').select('calendar_ical_url, calendar_last_synced_at, calendar_last_error').eq('id', 1).maybeSingle()
    if (mounted.current) setSettings((data as Settings) ?? { calendar_ical_url: null, calendar_last_synced_at: null, calendar_last_error: null })
  }, [])

  const reload = useCallback(async (key?: ModuleKey | 'settings') => {
    if (key === 'settings') return loadSettings()
    const srcs = key ? [sourceByKey(key)] : SOURCES
    try {
      const results = await Promise.all(srcs.map((s) => listTable(s.table, s.orderBy)))
      if (!mounted.current) return
      setTables((t) => {
        const next = { ...t }
        srcs.forEach((s, i) => { next[s.key] = results[i] })
        return next
      })
      setError(null)
    } catch (e) {
      if (mounted.current) setError(e instanceof Error ? e.message : String(e))
    }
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
