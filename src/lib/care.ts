import type { Row } from './modules'

export const CARE_KINDS = [
  { value: 'farrier', label: 'Farrier' },
  { value: 'deworming', label: 'Deworming' },
  { value: 'vet', label: 'Vet' },
  { value: 'vaccination', label: 'Vaccination' },
  { value: 'dental', label: 'Dental' },
  { value: 'other', label: 'Other' },
] as const
export type CareKind = typeof CARE_KINDS[number]['value']

/** Intervals in days: [earliest, latest]. */
export const INTERVALS: Partial<Record<CareKind, [number, number]>> = {
  farrier: [8 * 7, 12 * 7],
  deworming: [Math.round(6 * 30.44), Math.round(8 * 30.44)],
}

export type Attachment = { path: string; name: string; size: number; type: string }

const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) }

export type Prediction = {
  kind: CareKind
  last: string | null
  from: string | null   // earliest due
  to: string | null     // latest due
  /** 'none' = never done, 'ok' = not yet due, 'due' = inside window, 'overdue' = past latest */
  status: 'none' | 'ok' | 'due' | 'overdue'
  daysUntil: number | null  // days until `from` (negative = past)
}

export function predict(kind: CareKind, entries: Row[]): Prediction {
  const [lo, hi] = INTERVALS[kind] ?? [0, 0]
  const last = entries.filter((e) => e.kind === kind).map((e) => String(e.done_on)).sort().pop() ?? null
  if (!last || !lo) return { kind, last, from: null, to: null, status: 'none', daysUntil: null }
  const from = addDays(last, lo), to = addDays(last, hi)
  const t = today()
  const daysUntil = Math.round((new Date(from + 'T00:00:00').getTime() - new Date(t + 'T00:00:00').getTime()) / 86400000)
  const status = t > to ? 'overdue' : t >= from ? 'due' : 'ok'
  return { kind, last, from, to, status, daysUntil }
}

export const kindLabel = (k: unknown) => CARE_KINDS.find((c) => c.value === k)?.label ?? String(k ?? '')
