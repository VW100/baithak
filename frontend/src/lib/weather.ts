import type { Conditions, EventView, ForecastHour } from '../types'

/** Night-clock hour → "9 pm", "11 pm", "12 am", "1 am" (24 = midnight, 25 = 1 am). */
/** "Drill (5°C colder than forecast)" -> "5°C colder than forecast"; other labels pass through */
export function drillText(label: string): string {
  const m = label.match(/^drill\s*\((.*)\)\s*$/i)
  return (m ? m[1] : label.replace(/^drill:?\s*/i, '')).trim()
}

export function hourLabel(hour: number): string {
  const h = ((hour % 24) + 24) % 24
  return `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`
}

/** "2026-12-23" → "Wed 23 Dec" (no timezone drift: the date is the venue's local date). */
export function dayLabel(date: string | null | undefined, withWeekday = true): string {
  if (!date) return ''
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return date
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', ...(withWeekday ? { weekday: 'short' } : {}) })
    .replace(',', '')
}

/** Clock time straight from an ISO string with an offset ("2026-12-23T17:00+05:30" → "5 pm"), as the venue sees it. */
export function clockFromIso(iso: string | null | undefined): string {
  const m = iso?.match(/T(\d{2}):(\d{2})/)
  if (!m) return ''
  const h = Number(m[1]); const min = Number(m[2])
  const base = hourLabel(h)
  return min ? base.replace(' ', `:${String(min).padStart(2, '0')} `) : base
}

/** "Checks every hour, 5 pm → 2 am on 23 Dec" */
export function scheduleText(s: { from: string; to: string; every: string }): string {
  const every = /^1 hour$/i.test(s.every) ? 'every hour' : `every ${s.every}`
  const day = dayLabel(s.from?.slice(0, 10), false)
  return `Checks ${every}, ${clockFromIso(s.from)} → ${clockFromIso(s.to)}${day ? ` on ${day}` : ''}`
}

/** Watch-log timestamp ("2026-12-18T15:02+05:30") → "18 Dec, 3:02 pm". */
export function logTime(iso: string): string {
  const day = dayLabel(iso.slice(0, 10), false)
  const t = clockFromIso(iso)
  return [day, t].filter(Boolean).join(', ')
}

const POINTS = ['northerly', 'north-easterly', 'easterly', 'south-easterly', 'southerly', 'south-westerly', 'westerly', 'north-westerly']

export function windLabel(fromDeg: number, kmh: number): string {
  if (kmh < 1) return 'calm'
  const strength = kmh < 6 ? 'light' : kmh < 15 ? 'moderate' : 'strong'
  return `${strength} ${POINTS[Math.floor((((fromDeg % 360) + 360) % 360 + 22.5) / 45) % 8]}`
}

export function conditionsAt(h: ForecastHour): Conditions {
  return {
    hour: h.hour, time: h.time, ambientC: h.feelsC,
    wind: { fromDeg: h.windFromDeg, kmh: h.windKmh, label: windLabel(h.windFromDeg, h.windKmh) },
    visibilityM: h.visibilityM,
  }
}

export const FOG_M = 500        // below this: real fog (the drive home is the worry)
export const MIST_M = 1000      // below this: hazy, worth a small icon

/** The night-watch features need a forecast: a venue location and a date. */
export function hasForecast(view: EventView): boolean {
  return !!(view.event.weather?.date && view.event.venue.location)
}

export function fmtKmh(kmh: number): string {
  return `${kmh < 10 ? kmh.toFixed(1).replace(/\.0$/, '') : Math.round(kmh)} km/h`
}

export function fmtVis(m: number | null | undefined): string {
  if (m == null) return 'n/a'
  return m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1).replace(/\.0$/, '')} km` : `${Math.round(m)} m`
}
