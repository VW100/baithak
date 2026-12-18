// The lawn's micro-climate, same model as the backend (backend/src/baithak/venue.py):
// heaters and angithis radiate warmth, gates let in draughts, angithi smoke drifts
// downwind, the DJ is loud. Used to preview heater layouts on the map and to keep the
// offline demo honest.
import type { EventView, Feature, HeatGrid, PointFeature, RectFeature, TableMetric, Venue } from '../types'

const BASE_WARMTH = 0.3
const FEELS_SPAN_C = 15
export const COZY_C = 17
export const CHILLY_C = 14
export const SMOKE_LIMIT = 0.25
const RECT = new Set(['stage', 'buffet', 'washroom', 'dj', 'aisle', 'ramp'])

/** A patio heater as the planner places it. */
export const PLANNED_HEATER = { radius: 11, strength: 0.75 }

const r1 = (x: number) => Math.round(x * 10) / 10
const r3 = (x: number) => Math.round(x * 1000) / 1000

function distRect(px: number, py: number, f: RectFeature) {
  const dx = Math.max(f.x - px, 0, px - (f.x + f.w))
  const dy = Math.max(f.y - py, 0, py - (f.y + f.h))
  return Math.hypot(dx, dy)
}

function featureDistance(px: number, py: number, f: Feature) {
  return RECT.has(f.type) ? distRect(px, py, f as RectFeature) : Math.hypot(px - f.x, py - f.y)
}

function windOffset(venue: Venue): [number, number] {
  const kmh = venue.wind?.kmh ?? 0
  if (kmh < 1) return [0, 0]
  const rad = ((venue.wind?.fromDeg ?? 0) * Math.PI) / 180
  const shift = Math.min(5, 1.5 + 0.4 * kmh)
  return [-Math.sin(rad) * shift, Math.cos(rad) * shift]
}

function sample(venue: Venue, px: number, py: number, wx: number, wy: number) {
  let keep = 1, draught = 0, smoke = 0, noise = 0
  for (const f of venue.features) {
    if (f.type === 'heater' || f.type === 'angithi') {
      const p = f as PointFeature
      const d = Math.hypot(px - p.x, py - p.y)
      const h = (p.strength ?? 0.5) * Math.exp(-((d / (0.55 * (p.radius ?? 7))) ** 2))
      keep *= 1 - Math.min(h, 0.95)
      if (f.type === 'angithi') {
        const ds = Math.hypot(px - (p.x + wx), py - (p.y + wy))
        smoke = Math.max(smoke, Math.exp(-((ds / (0.6 * (p.smokeRadius ?? 6))) ** 2)))
      }
    } else if (f.type === 'gate') {
      const p = f as PointFeature
      const d = Math.hypot(px - p.x, py - p.y)
      draught += (p.strength ?? 0.4) * Math.exp(-((d / (0.6 * (p.radius ?? 12))) ** 2))
    } else if (f.type === 'dj') {
      const d = distRect(px, py, f as RectFeature)
      noise = Math.max(noise, Math.exp(-((d / (0.6 * ((f as RectFeature).noiseRadius ?? 12))) ** 2)))
    }
  }
  const warmth = Math.max(0, Math.min(1, BASE_WARMTH + (1 - keep) * (1 - BASE_WARMTH) - draught))
  return { warmth, draught: Math.min(1, draught), smoke, noise }
}

export const band = (c: number): TableMetric['band'] => (c >= COZY_C ? 'cozy' : c >= CHILLY_C ? 'okay' : 'chilly')

function nearest(venue: Venue, px: number, py: number, types: string[]): { id: string | null; m: number } {
  let best = Infinity, id: string | null = null
  for (const f of venue.features) {
    if (!types.includes(f.type)) continue
    const d = featureDistance(px, py, f)
    if (d < best) { best = d; id = f.id }
  }
  return { id, m: best === Infinity ? 999 : r1(best) }
}

/** Table metrics + heat-map grid for a venue, exactly as the API derives them. */
export function deriveClimate(venue: Venue): EventView['derived'] {
  const [wx, wy] = windOffset(venue)
  const amb = venue.ambientC ?? 9
  const tableMetrics: Record<string, TableMetric> = {}
  for (const t of venue.tables) {
    const s = sample(venue, t.x, t.y, wx, wy)
    const feelsC = r1(amb + s.warmth * FEELS_SPAN_C)
    tableMetrics[t.id] = {
      warmth: r3(s.warmth), feelsC, band: band(feelsC), draught: r3(s.draught), smoke: r3(s.smoke), noise: r3(s.noise),
      nearestHeat: nearest(venue, t.x, t.y, ['heater', 'angithi']),
      nearestGate: nearest(venue, t.x, t.y, ['gate']),
      dist: {
        stage: nearest(venue, t.x, t.y, ['stage']).m, buffet: nearest(venue, t.x, t.y, ['buffet']).m,
        washroom: nearest(venue, t.x, t.y, ['washroom']).m, dj: nearest(venue, t.x, t.y, ['dj']).m, ramp: nearest(venue, t.x, t.y, ['ramp']).m,
      },
    }
  }
  const step = 1
  const nx = Math.floor(venue.width / step) + 1, ny = Math.floor(venue.height / step) + 1
  const feelsC: number[] = [], smoke: (0 | 1)[] = []
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const s = sample(venue, i * step, j * step, wx, wy)
      feelsC.push(r1(amb + s.warmth * FEELS_SPAN_C))
      smoke.push(s.smoke >= SMOKE_LIMIT ? 1 : 0)
    }
  }
  const heatGrid: HeatGrid = { step, nx, ny, feelsC, smoke }
  return { tableMetrics, heatGrid }
}

/** The venue with exactly these patio heaters (angithis, gates and everything else kept). */
export function withHeaters(venue: Venue, positions: { x: number; y: number }[], ambientC?: number): Venue {
  const features: Feature[] = venue.features.filter((f) => f.type !== 'heater')
  positions.forEach((p, i) => {
    features.push({ id: `H${i + 1}`, type: 'heater', label: `Patio heater ${i + 1}`, x: p.x, y: p.y, ...PLANNED_HEATER })
  })
  return { ...venue, features, ambientC: ambientC ?? venue.ambientC }
}
