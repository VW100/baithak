// The backend's Night Watch rules (backend/src/baithak/watch.py, weather.py), run in the browser:
// who would be worse off at another hour if the seating stayed as it is.
import type { Conditions, EventView, ForecastHour, Guest, TableMetric } from '../types'
import { COZY_C, deriveClimate, SMOKE_LIMIT } from './climate'
import { windLabel } from './weather'

export const TEMP_DROP_C = 2      // re-seat only when it will feel this much colder than planned
export const WIND_VEER_DEG = 45   // ... or the wind (and the angithi smoke) swings this far
export const MIN_WIND_KMH = 1

export const isColdVulnerable = (g: Pick<Guest, 'age' | 'needs'>) =>
  g.age === 'elder' || g.age === 'infant' || g.needs.includes('cold_sensitive')

export interface HourImpact {
  kind: 'cold' | 'smoke'
  table: string
  label: string
  before: number
  after: number
  guests: Guest[]
}

export function conditionsOf(h: ForecastHour): Conditions {
  return { hour: h.hour, time: h.time, ambientC: h.feelsC, visibilityM: h.visibilityM,
    wind: { fromDeg: h.windFromDeg, kmh: h.windKmh, label: windLabel(h.windFromDeg, h.windKmh) } }
}

/** Table metrics for the venue under some hour's conditions. */
export function metricsAt(view: EventView, c: Pick<Conditions, 'ambientC' | 'wind'>): Record<string, TableMetric> {
  return deriveClimate({ ...view.event.venue, ambientC: c.ambientC, wind: { ...c.wind } }).tableMetrics
}

/** Elders/babies whose table stops being cozy, asthmatic guests the smoke newly reaches. */
export function impactAt(view: EventView, c: Pick<Conditions, 'ambientC' | 'wind'>): HourImpact[] {
  const plan = view.plan
  if (!plan) return []
  const before = view.derived.tableMetrics
  const after = metricsAt(view, c)
  const label = new Map(view.event.venue.tables.map((t) => [t.id, t.label]))
  const cold = new Map<string, Guest[]>()
  const smoke = new Map<string, Guest[]>()
  for (const g of view.event.guests) {
    const t = plan.assignment[g.id]
    if (!t || g.rsvp !== 'yes' || !before[t] || !after[t]) continue
    if (isColdVulnerable(g) && before[t].feelsC >= COZY_C && after[t].feelsC < COZY_C) cold.set(t, [...(cold.get(t) ?? []), g])
    if (g.needs.includes('smoke_sensitive') && after[t].smoke >= SMOKE_LIMIT && before[t].smoke < SMOKE_LIMIT) smoke.set(t, [...(smoke.get(t) ?? []), g])
  }
  const row = (kind: 'cold' | 'smoke') => ([t, guests]: [string, Guest[]]): HourImpact => ({
    kind, table: t, label: label.get(t) ?? t, before: before[t].feelsC, after: after[t].feelsC, guests,
  })
  return [...[...cold.entries()].sort().map(row('cold')), ...[...smoke.entries()].sort().map(row('smoke'))]
}

/** Would the hourly watch act? (colder by 2°C+, or the wind swung round) */
export function watchWouldAct(planned: Conditions, now: Conditions): boolean {
  const drop = planned.ambientC - now.ambientC
  const d = Math.abs(((planned.wind.fromDeg - now.wind.fromDeg) % 360 + 540) % 360 - 180)
  return drop >= TEMP_DROP_C || (now.wind.kmh >= MIN_WIND_KMH && (planned.wind.kmh < MIN_WIND_KMH || d >= WIND_VEER_DEG))
}

/** The coldest hour of the event window (what the heater planner and the shawl desk size for). */
export function coldestInWindow(view: EventView): ForecastHour | null {
  const w = view.event.weather
  if (!w?.hours?.length) return null
  const win = w.hours.filter((h) => h.hour >= (w.startHour ?? 19) && h.hour <= (w.endHour ?? 23))
  return win.length ? win.reduce((a, b) => (b.feelsC < a.feelsC ? b : a), win[0]) : null
}
