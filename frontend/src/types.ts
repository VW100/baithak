export type Side = 'bride' | 'groom' | 'both'
export type Age = 'elder' | 'adult' | 'teen' | 'child' | 'infant'
export type Need = 'wheelchair' | 'walker' | 'hearing' | 'smoke_sensitive' | 'cold_sensitive'

export interface Table {
  id: string
  label: string
  x: number
  y: number
  seats: number
  accessible: boolean
  wheelchairSlots: number
  vip: boolean
}

export interface RectFeature {
  id: string
  type: 'stage' | 'dj' | 'buffet' | 'washroom' | 'aisle' | 'ramp'
  label: string
  x: number
  y: number
  w: number
  h: number
  noiseRadius?: number
}
export interface PointFeature {
  id: string
  type: 'gate' | 'heater' | 'angithi'
  label: string
  x: number
  y: number
  radius: number
  strength: number
  smokeRadius?: number
}
export type Feature = RectFeature | PointFeature

export interface Venue {
  name: string
  ambientC: number
  nightOf: string
  wind: { fromDeg: number; kmh: number; label: string }
  width: number
  height: number
  tables: Table[]
  features: Feature[]
}

export interface Guest {
  id: string
  name: string
  household: string
  side: Side
  age: Age
  needs: Need[]
  relation: string
  rsvp: 'yes' | 'no'
  late?: boolean
}

export interface Household {
  id: string
  label: string
  side: Side
}

export type FeatureKind = 'stage' | 'washroom' | 'buffet' | 'dj' | 'ramp' | 'heater'

export type Rule =
  | { id: string; type: 'apart'; a: string[]; b: string[]; minMeters: number; hard: boolean; text: string; reason?: string; enabled?: boolean }
  | { id: string; type: 'together'; who: string[]; hard: boolean; text: string; reason?: string; enabled?: boolean }
  | { id: string; type: 'near' | 'far'; who: string[]; feature: FeatureKind; hard: boolean; text: string; reason?: string; enabled?: boolean }
  | { id: string; type: 'pin'; who: string[]; table: string; hard: boolean; text: string; reason?: string; enabled?: boolean }

export interface Policies {
  wheelchairAccess: boolean
  smokeFree: boolean
  keepWarm: boolean
  quietForHearing: boolean
  kidsAwayFromFire: boolean
  sideHarmony: boolean
}

export interface TableMetric {
  warmth: number
  feelsC: number
  band: 'cozy' | 'okay' | 'chilly'
  draught: number
  smoke: number
  noise: number
  nearestHeat: { id: string | null; m: number }
  nearestGate: { id: string | null; m: number }
  dist: { stage: number; buffet: number; washroom: number; dj: number; ramp: number }
}

export interface HeatGrid {
  step: number
  nx: number
  ny: number
  feelsC: number[]
  smoke: (0 | 1)[]
}

export type CardKey = 'seated' | 'warm' | 'feuds' | 'wheelchair' | 'smoke' | 'hearing' | 'wishes' | 'harmony'

export interface Evaluation {
  score: number
  cards: { key: CardKey; label: string; value: number; total: number; extra?: string }[]
  violations: { kind: string; text: string; table?: string; guest?: string; rule?: string; unit?: string }[]
  rules: Record<string, { ok: boolean; detail: string; meters?: number; tables?: string[]; na?: boolean }>
  tables: Record<string, { guests: string[]; used: number; seats: number; feelsC: number; band: string; smoke: boolean; sides: string[] }>
  reasons: Record<string, string[]>
  unseated: string[]
}

export interface Plan {
  version: number
  createdAt: string
  mode: 'fresh' | 'repair' | 'manual'
  eventVersion: number
  changeSummary: string | null
  status: 'OPTIMAL' | 'FEASIBLE' | 'MANUAL'
  assignment: Record<string, string>
  unitOfGuest: Record<string, string>
  moves: { guest: string; from: string; to: string }[]
  newlySeated: string[]
  gapPct: number
  solveMs: number
  stats: { families: number; tables: number; variables: number; constraints: number }
  evaluation: Evaluation
  narrative: string | null
  portfolio?: { seed: number; strategy: string; status: string; objective: number | null }[]
}

export interface ScenarioChange {
  add?: { household: { label: string; side: Side }; guests: Partial<Guest>[] }
  update?: { match: string; addNeeds?: Need[]; removeNeeds?: Need[]; age?: Age }
  remove?: { match: string }
}

export interface Scenario extends ScenarioChange {
  id: string
  title: string
  detail: string
}

export interface EventDoc {
  id: string
  name: string
  subtitle: string
  venue: Venue
  households: Household[]
  guests: Guest[]
  rules: Rule[]
  policies: Policies
  version: number
  isSample?: boolean
}

export interface EventView {
  event: EventDoc
  derived: { tableMetrics: Record<string, TableMetric>; heatGrid: HeatGrid }
  plan: Plan | null
  scenarios: Scenario[]
}

export type StepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface JobStatus {
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED'
  steps: { name: string; status: StepStatus; ms?: number }[]
  planVersion?: number
  conflicts?: { kind: string; text: string }[]
  error?: string
}

export interface SeatMatch {
  guestId: string
  name: string
  relation: string
  table: { id: string; label: string; x: number; y: number }
  feelsC: number
  band: string
  tablemates: string[]
}

export interface SeatLookup {
  event: { name: string; subtitle: string }
  venue: Pick<Venue, 'name' | 'width' | 'height' | 'tables' | 'features'>
  matches: SeatMatch[]
}

export interface AiRuleResult {
  rule: Rule | null
  interpretation: string
  unresolved: string[]
}

export interface AskResult {
  reply: string
  actions: { type: string; detail: string }[]
  jobId?: string
}

export const PIPELINE_STEPS = [
  'Check feasibility',
  'Optimise seating',
  'Score & explain',
  'Write host summary',
  'Publish plan',
] as const
