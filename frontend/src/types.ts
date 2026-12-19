export type Side = 'bride' | 'groom' | 'both'
export type Age = 'elder' | 'adult' | 'teen' | 'child' | 'infant'
export type Need = 'wheelchair' | 'walker' | 'hearing' | 'smoke_sensitive' | 'cold_sensitive'
export type Diet = 'veg' | 'jain' | 'nonveg' | 'baby'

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

export interface Wind { fromDeg: number; kmh: number; label: string }

export interface VenueLocation { lat: number; lon: number; place: string }

export interface Venue {
  name: string
  ambientC: number
  nightOf: string
  wind: Wind
  width: number
  height: number
  tables: Table[]
  features: Feature[]
  location?: VenueLocation
}

// ---------- Night Watch (live forecast + hourly checks) ----------

/** Hours use a "night clock": 23 = 11 pm, 24 = midnight, 25 = 1 am. */
export interface ForecastHour {
  time: string
  hour: number
  tempC: number
  feelsC: number
  windKmh: number
  windFromDeg: number
  visibilityM: number | null
}

/** What the seating assumes: that hour's feels-like temperature and wind. */
export interface Conditions {
  hour: number
  time?: string
  ambientC: number
  wind: Wind
  visibilityM?: number | null
  /** set when the plan is based on a what-if drill, e.g. "What if it's 3°C colder at 11 pm" */
  drill?: string
}

export interface FogWarning { hour: number; visibilityM: number; text: string }

export interface EventWeather {
  date: string
  startHour: number
  endHour: number
  planHour?: number
  planned?: Conditions
  hours?: ForecastHour[]
  fog?: FogWarning | null
  fetchedAt?: string
  error?: string
}

export interface WatchLogEntry {
  at: string
  source: string
  hour: number
  changed: boolean
  jobId: string | null
  text: string
}

export interface WatchSchedule { name: string; from: string; to: string; every: string }

export interface WatchState {
  enabled: boolean
  schedule: WatchSchedule | null
  alertsTo: string | null
  alertsNote: string | null
  log: WatchLogEntry[] | null
}

export interface WeatherView {
  location: VenueLocation | null
  date: string | null
  startHour: number
  endHour: number
  planned: Conditions
  hours: ForecastHour[]
  fog: FogWarning | null
  watch?: WatchState
  error?: string
}

export interface WatchReason { kind: 'colder' | 'wind' | string; text: string }
export interface WatchImpact { kind: 'cold' | 'smoke' | string; table: string; guests: string[]; text: string }

export interface WatchCheck {
  changed: boolean
  hour: number
  reasons: WatchReason[]
  impact: WatchImpact[]
  conditions?: Conditions
  planned?: Conditions
  fog?: FogWarning | null
  summary?: string
  text?: string
  /** set for a what-if drill, e.g. "Drill (3°C colder than forecast)" */
  drill?: string
  jobId: string | null
  log?: WatchLogEntry[]
}

/** A labelled rehearsal: "what if it's 3°C colder than forecast / the wind swings round?" */
export interface WhatIf { deltaC?: number; windFromDeg?: number; windKmh?: number }

export interface PlanSummary {
  version: number
  createdAt: string
  mode: 'fresh' | 'repair' | 'manual'
  changeSummary: string | null
  status: string | null
  score: number
  moves: number
  newlySeated: number
  eventVersion?: number
  current: boolean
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
  diet?: Diet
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
  status: 'OPTIMAL' | 'FEASIBLE' | 'MANUAL' | 'RESTORED'
  assignment: Record<string, string>
  unitOfGuest: Record<string, string>
  moves: { guest: string; from: string; to: string }[]
  newlySeated: string[]
  gapPct: number
  solveMs: number
  stats: { families: number; tables: number; variables: number; constraints: number }
  evaluation: Evaluation
  narrative: string | null
  vsHandMade?: { label: string; score: number; rows: { key: string; label: string; handMade: number; baithak: number }[] }
  /** elders, babies and cold-sensitive guests whose table still isn't cozy */
  stillCold?: { guestId: string; name: string; table: string; feelsC: number }[]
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
  weather?: EventWeather
}

export interface EventView {
  event: EventDoc
  derived: { tableMetrics: Record<string, TableMetric>; heatGrid: HeatGrid }
  plan: Plan | null
  scenarios: Scenario[]
  watch?: WatchState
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
  /** people who match the name but have said they're not coming */
  notComing?: { name: string; relation: string }[]
}

export interface AiRuleResult {
  rule: Rule | null
  interpretation: string
  unresolved: string[]
  /** who the rule covers, by name */
  affects?: { a?: string[]; b?: string[]; who?: string[]; note?: string }
  /** when a name is ambiguous: pick one, and its text becomes the new rule text */
  options?: { label: string; text: string }[]
}

export interface AskResult {
  reply: string
  actions: { type: string; detail: string }[]
  jobId?: string
}

// ---------- Heater planner ----------

export interface HeaterOption {
  n: number
  positions: { x: number; y: number }[]
  cost: number
  vulnerableCozy: number
  vulnerableTotal: number
  chillyGuests: number
  cozyTables: number
  seated: number
}

export interface HeaterPlan {
  /** ambientC = forecastC − marginC: sized for a bit colder than the forecast */
  design: { hour: number; ambientC: number; forecastC?: number; marginC?: number; source: string }
  pricePerHeater: number
  current: HeaterOption
  options: HeaterOption[]
  recommended: number
  saving: number
  note: string
  candidates: { x: number; y: number }[]
}

// ---------- RSVP inbox ----------

export type InboxChange =
  | { remove: { match: string } }
  | { update: { match: string; addNeeds?: Need[]; removeNeeds?: Need[]; age?: Age } }
  | { addTo: { household: string; guests: Partial<Guest>[] } }
  | { add: { household: { label: string; side: Side }; guests: Partial<Guest>[] } }

export type InboxKind = 'cancel' | 'needs' | 'join_family' | 'new_family' | 'not_seating'

export interface InboxProposal {
  id: string
  kind: InboxKind | string
  title: string
  detail: string
  from: string
  evidence: string
  confidence: number | null
  change: InboxChange | null
}

export interface InboxResult { summary: string; proposals: InboxProposal[] }

// ---------- Venue from a photo ----------

export interface VenueFromPhoto {
  venue: Venue
  derived: { tableMetrics: Record<string, TableMetric>; heatGrid: HeatGrid }
  stats: { tables: number; seats: number; features: Record<string, number>; accessibleTables: number }
  notes: string
}

// ---------- Escort help on the night ----------

export type HelpKind = 'wheelchair' | 'walker' | 'elder' | 'other'
export type HelpStatus = 'open' | 'on_the_way' | 'done'

export interface HelpRequest {
  id: string
  guestId: string
  name: string
  relation: string
  needs: Need[]
  kind: HelpKind
  label: string
  note: string
  table: { id: string; label: string; x: number; y: number } | null
  status: HelpStatus
  createdAt: string
  updatedAt: string | null
  by: string | null
}

export interface HelpQueue {
  requests: HelpRequest[]
  expected: { guestId: string; name: string; relation: string; needs: Need[]; table: { id: string; label: string } | null }[]
  counts: Record<HelpStatus, number>
}

export const PIPELINE_STEPS = [
  'Check feasibility',
  'Optimise seating',
  'Score & explain',
  'Write host summary',
  'Publish plan',
] as const
