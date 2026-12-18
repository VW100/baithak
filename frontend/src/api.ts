import type {
  AiRuleResult, AskResult, Conditions, EventDoc, EventView, Evaluation, JobStatus, Plan, Rule, Scenario, ScenarioChange,
  SeatLookup, StepStatus, WatchCheck, WatchImpact, WatchLogEntry, WatchState, WeatherView,
} from './types'
import { PIPELINE_STEPS } from './types'
import { conditionsAt, hourLabel } from './lib/weather'

const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || ''

function wantsMock(): boolean {
  if (!API_URL) return true
  const q = window.location.search + window.location.hash
  return /[?&]mock=1/.test(q)
}

export const MOCK = wantsMock()

export class ApiError extends Error {
  status: number
  body: unknown
  constructor(status: number, message: string, body?: unknown) {
    super(message)
    this.status = status
    this.body = body
  }
}

async function http<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : null)
      || (data && typeof data === 'object' && 'message' in data ? String((data as { message: unknown }).message) : null)
      || `Request failed (${res.status})`
    throw new ApiError(res.status, msg, data)
  }
  return data as T
}

// ---------------------------------------------------------------------------
// Mock mode: an offline, convincing stand-in for the AWS backend (demo fallback)
// ---------------------------------------------------------------------------

const BASE = import.meta.env.BASE_URL || './'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x)) as T

let mockView: EventView | null = null
let mockAfterGuptas: EventView | null = null
let mockPlan0: Plan | null = null

async function loadJson<T>(name: string): Promise<T> {
  const res = await fetch(`${BASE}mock/${name}`)
  if (!res.ok) throw new ApiError(res.status, `Could not load demo data (${name})`)
  return (await res.json()) as T
}

async function mockState(): Promise<EventView> {
  if (!mockView) {
    mockView = await loadJson<EventView>('event.json')
    mockPlan0 = clone(mockView.plan)
  }
  return mockView
}

interface MockJob {
  started: number
  durations: number[]
  finish: () => void
  finished: boolean
  conflicts?: { kind: string; text: string }[]
}
const mockJobs = new Map<string, MockJob>()
let jobCounter = 0

function mockStartJob(kind: 'fresh' | 'repair', finish: () => void): string {
  jobCounter += 1
  const id = `mock-${Date.now().toString(36)}-${jobCounter}`
  const durations = kind === 'fresh' ? [650, 2600, 900, 1500, 500] : [600, 1300, 800, 1300, 450]
  mockJobs.set(id, { started: Date.now(), durations, finish, finished: false })
  return id
}

function mockJobStatus(id: string): JobStatus {
  const job = mockJobs.get(id)
  if (!job) throw new ApiError(404, 'Unknown job')
  const elapsed = Date.now() - job.started
  let acc = 0
  const steps = PIPELINE_STEPS.map((name, i) => {
    const d = job.durations[i]
    let status: StepStatus = 'pending'
    let ms: number | undefined
    if (elapsed >= acc + d) { status = 'done'; ms = d } else if (elapsed >= acc) { status = 'running' }
    acc += d
    return { name, status, ms }
  })
  const done = elapsed >= acc
  if (done && !job.finished) { job.finished = true; job.finish() }
  return { status: done ? 'SUCCEEDED' : 'RUNNING', steps, planVersion: done ? mockView?.plan?.version : undefined }
}

// --- Night Watch (mock) ------------------------------------------------------

let mockWeather: WeatherView | null = null
let mockAfterWatch: EventView | null = null
let mockWatch: WatchState = { enabled: false, schedule: null, alertsTo: null, alertsNote: null, log: [] }

async function mockForecast(): Promise<WeatherView> {
  if (!mockWeather) mockWeather = await loadJson<WeatherView>('weather.json')
  return mockWeather
}

/** Every view the mock hands out carries the current watch state, like the real API. */
function mockOut(v: EventView): EventView {
  const out = clone(v)
  out.watch = clone(mockWatch)
  return out
}

function istNow(): string {
  const d = new Date(Date.now() + 5.5 * 3600_000)
  return `${d.toISOString().slice(0, 16)}+05:30`
}

const r1 = (x: number) => Math.round(x * 10) / 10
const COZY_C = 17
const isColdVulnerable = (g: { age: string; needs: string[] }) => g.age === 'elder' || g.age === 'infant' || g.needs.includes('cold_sensitive')

/** Point the venue at new conditions. The heat-map shifts by the change in feels-like (good enough offline). */
function mockApplyConditions(v: EventView, cond: Conditions) {
  const delta = cond.ambientC - v.event.venue.ambientC
  const band = (c: number) => (c >= COZY_C ? 'cozy' : c >= 14 ? 'okay' : 'chilly')
  v.event.venue.ambientC = cond.ambientC
  v.event.venue.wind = { ...cond.wind }
  for (const m of Object.values(v.derived.tableMetrics)) { m.feelsC = r1(m.feelsC + delta); m.band = band(m.feelsC) }
  v.derived.heatGrid.feelsC = v.derived.heatGrid.feelsC.map((c) => r1(c + delta))
  for (const t of Object.values(v.plan?.evaluation.tables ?? {})) { t.feelsC = r1(t.feelsC + delta); t.band = band(t.feelsC) }
  if (v.event.weather) v.event.weather.planned = clone(cond)
  v.event.version += 1
}

/** Same rule as the backend: an elder or baby whose table stops being cozy once it gets colder. */
function mockColdImpact(v: EventView, delta: number): WatchImpact[] {
  const plan = v.plan
  if (!plan) return []
  const m = v.derived.tableMetrics
  const label = new Map(v.event.venue.tables.map((t) => [t.id, t.label]))
  const cold: Record<string, string[]> = {}
  for (const g of v.event.guests) {
    const t = plan.assignment[g.id]
    if (!t || g.rsvp !== 'yes' || !m[t] || !isColdVulnerable(g)) continue
    if (m[t].feelsC >= COZY_C && r1(m[t].feelsC + delta) < COZY_C) (cold[t] ||= []).push(g.name)
  }
  const names = (n: string[]) => n.slice(0, 3).join(', ') + (n.length > 3 ? ` and ${n.length - 3} more` : '')
  return Object.keys(cold).sort().map((t) => ({
    kind: 'cold', table: t, guests: cold[t],
    text: `Table ${label.get(t)} drops from ${m[t].feelsC}°C to ${r1(m[t].feelsC + delta)}°C: ${names(cold[t])} would feel the cold.`,
  }))
}

function angleBetween(a: number, b: number) { const d = Math.abs((a - b) % 360); return Math.min(d, 360 - d) }
const COMPASS = ['northerly', 'north-easterly', 'easterly', 'south-easterly', 'southerly', 'south-westerly', 'westerly', 'north-westerly']

function mockReasons(planned: Conditions, now: Conditions) {
  const out: { kind: string; text: string }[] = []
  const drop = planned.ambientC - now.ambientC
  if (drop >= 2) out.push({ kind: 'colder', text: `It will feel ${drop.toFixed(1)}°C colder than planned (${now.ambientC}°C outside by ${hourLabel(now.hour)}).` })
  const pw = planned.wind, nw = now.wind
  if (nw.kmh >= 1 && (pw.kmh < 1 || angleBetween(pw.fromDeg, nw.fromDeg) >= 45)) {
    out.push({ kind: 'wind', text: `The wind turns ${COMPASS[Math.floor((((nw.fromDeg % 360) + 360) % 360 + 22.5) / 45) % 8]} (${nw.kmh} km/h), so angithi smoke will drift somewhere new.` })
  }
  return out
}

async function mockWatchCheck(hour: number): Promise<WatchCheck> {
  const v = await mockState()
  const wx = await mockForecast()
  const planned = v.event.weather?.planned ?? wx.planned
  const h = wx.hours.find((x) => x.hour === hour)
  await sleep(1300)
  if (!h) return { changed: false, hour, reasons: [], impact: [], text: `No forecast for ${hourLabel(hour)} yet.`, jobId: null, log: mockWatch.log ?? [] }
  const now = conditionsAt(h)
  const reasons = mockReasons(planned, now)
  const impact = mockColdImpact(v, now.ambientC - planned.ambientC)
  const changed = reasons.length > 0 && impact.length > 0
  // the recorded responses give the shape (fog etc.); who is affected is worked out on the current plan
  const res = clone(await loadJson<WatchCheck>(hour <= 22 ? 'watch_check_22.json' : 'watch_check_23.json'))
  Object.assign(res, { changed, hour, reasons, impact, conditions: now, planned: clone(planned), fog: wx.fog, jobId: null })
  delete res.summary; delete res.text
  const when = hourLabel(hour)
  if (changed) {
    const n = impact.reduce((k, x) => k + x.guests.length, 0)
    res.summary = `${when} check: ${reasons.map((r) => r.text).join(' ')} ${n} guest${n === 1 ? '' : 's'} affected, re-seating them.`
    if (!mockAfterWatch) mockAfterWatch = await loadJson<EventView>('event_after_night_watch.json')
    // the venue now assumes the colder hour (plan goes stale) and a minimal-move re-seat starts
    const drop = planned.ambientC - now.ambientC
    mockApplyConditions(v, now)
    const summary = res.summary
    res.jobId = mockStartJob('repair', () => mockFinishWatch(v, impact, summary, drop, when))
  } else if (reasons.length) {
    res.text = `${when}: ${reasons.map((r) => r.text).join(' ')} Nobody vulnerable is affected, so the plan stays.`
  } else {
    res.text = `${when}: feels like ${now.ambientC}°C, wind ${now.wind.label}. The plan still holds.`
  }
  const entry: WatchLogEntry = { at: istNow(), source: 'manual check', hour, changed, jobId: res.jobId, text: res.summary || res.text || '' }
  mockWatch = { ...mockWatch, log: [...(mockWatch.log ?? []), entry] }
  res.log = clone(mockWatch.log ?? [])
  return res
}

/**
 * The offline stand-in for the minimal-move repair: swap each affected family with a same-size family
 * (no elders, babies, special needs or rules) at a table that is still cozy. The recorded live run
 * (event_after_night_watch.json) did exactly that, so its families are tried first.
 */
function mockFinishWatch(v: EventView, impact: WatchImpact[], summary: string, drop: number, when: string) {
  const plan = v.plan
  if (!plan) return
  const ev = v.event
  const m = v.derived.tableMetrics
  const gm = new Map(ev.guests.map((g) => [g.id, g]))
  const tables = new Map(ev.venue.tables.map((t) => [t.id, t]))
  const inRule = new Set<string>()
  for (const r of ev.rules) for (const k of ['who', 'a', 'b'] as const) for (const id of ((r as Record<string, unknown>)[k] as string[] | undefined) ?? []) inRule.add(id)
  const recorded = new Set((mockAfterWatch?.plan?.moves ?? []).map((x) => gm.get(x.guest)?.household).filter(Boolean) as string[])
  const byHH = new Map<string, string[]>()
  for (const [gid, t] of Object.entries(plan.assignment)) {
    const g = gm.get(gid)
    if (!g || g.rsvp !== 'yes' || !t) continue
    byHH.set(g.household, [...(byHH.get(g.household) ?? []), gid])
  }
  const hit = new Set(impact.flatMap((x) => x.guests))
  const hitHH = [...new Set(ev.guests.filter((g) => hit.has(g.name) && plan.assignment[g.id]).map((g) => g.household))]
  const taken = new Set<string>()
  const moves: { guest: string; from: string; to: string }[] = []
  const swapped: { hh: string; partner: string; from: string; to: string }[] = []
  for (const hh of hitHH) {
    const mem = byHH.get(hh) ?? []
    const from = plan.assignment[mem[0]]
    if (!mem.length || mem.some((id) => plan.assignment[id] !== from)) continue
    const needsWheel = mem.some((id) => gm.get(id)!.needs.includes('wheelchair'))
    const kids = mem.some((id) => ['child', 'infant'].includes(gm.get(id)!.age))
    let best: { partner: string; to: string; score: number; mem2: string[] } | null = null
    for (const [h2, mem2] of byHH) {
      if (h2 === hh || taken.has(h2) || mem2.length !== mem.length) continue
      const to = plan.assignment[mem2[0]]
      const t2 = tables.get(to)
      if (!t2 || to === from || t2.vip || mem2.some((id) => plan.assignment[id] !== to)) continue
      if (!m[to] || m[to].feelsC < COZY_C || m[to].smoke >= 0.25 || (needsWheel && !t2.wheelchairSlots)) continue
      if (kids && m[to].nearestHeat.id && /^A/i.test(m[to].nearestHeat.id) && m[to].nearestHeat.m < 4) continue
      if (mem2.some((id) => { const g = gm.get(id)!; return isColdVulnerable(g) || g.needs.length > 0 || inRule.has(id) })) continue
      const score = (recorded.has(h2) ? 100 : 0) + m[to].feelsC
      if (!best || score > best.score) best = { partner: h2, to, score, mem2 }
    }
    if (!best) continue
    taken.add(hh); taken.add(best.partner)
    for (const id of mem) moves.push({ guest: id, from, to: best.to })
    for (const id of best.mem2) moves.push({ guest: id, from: best.to, to: from })
    swapped.push({ hh, partner: best.partner, from, to: best.to })
  }
  const assignment = { ...plan.assignment }
  for (const mv of moves) assignment[mv.guest] = mv.to
  const evaluation = clone(plan.evaluation)
  for (const mv of moves) {
    const a = evaluation.tables[mv.from], b = evaluation.tables[mv.to]
    if (a) a.guests = a.guests.filter((id) => id !== mv.guest)
    if (b && !b.guests.includes(mv.guest)) b.guests.push(mv.guest)
  }
  // elders & infants still somewhere cozy, at the colder hour
  const seated = ev.guests.filter((g) => g.rsvp === 'yes' && assignment[g.id] && m[assignment[g.id]])
  const vul = seated.filter(isColdVulnerable)
  const avg = (xs: number[]) => (xs.length ? r1(xs.reduce((s, x) => s + x, 0) / xs.length) : 0)
  const warm = evaluation.cards.find((c) => c.key === 'warm')
  if (warm) {
    warm.value = vul.filter((g) => m[assignment[g.id]].feelsC >= COZY_C).length
    warm.total = vul.length
    warm.extra = `avg feels-like ${avg(vul.map((g) => m[assignment[g.id]].feelsC))}°C vs ${avg(seated.map((g) => m[assignment[g.id]].feelsC))}°C overall`
  }
  const hhLabel = new Map(ev.households.map((h) => [h.id, h.label]))
  const tl = (id: string) => tables.get(id)?.label ?? id
  const story = swapped.map((s) => `${hhLabel.get(s.hh) ?? 'one family'} moves to the warmer Table ${tl(s.to)} and ${hhLabel.get(s.partner) ?? 'another family'} takes Table ${tl(s.from)}`).join('; ')
  v.plan = {
    ...plan, assignment, evaluation, moves, newlySeated: [], mode: 'repair', status: 'OPTIMAL', gapPct: 0,
    version: plan.version + 1, eventVersion: ev.version, changeSummary: summary, createdAt: new Date().toISOString(),
    solveMs: mockAfterWatch?.plan?.solveMs ?? 1380,
    narrative: story
      ? `It will feel ${drop.toFixed(1)}°C colder by ${when}, so ${story}. ${warm ? `${warm.value === warm.total ? `All ${warm.total}` : `${warm.value} of ${warm.total}`} elders and infants stay at cozy tables, and everyone` : 'Everyone'} else keeps their seat.`
      : plan.narrative,
  }
}

function applyMockChange(view: EventView, change: ScenarioChange): string {
  const ev = view.event
  const plan = view.plan
  if (change.remove) {
    const m = change.remove.match.toLowerCase()
    const g = ev.guests.find((x) => x.name.toLowerCase().includes(m))
    if (g) {
      g.rsvp = 'no'
      if (plan) delete plan.assignment[g.id]
      return `${g.name} can't make it`
    }
  }
  if (change.update) {
    const m = change.update.match.toLowerCase()
    const g = ev.guests.find((x) => x.name.toLowerCase().includes(m))
    if (g) {
      for (const n of change.update.addNeeds || []) if (!g.needs.includes(n)) g.needs.push(n)
      return `Updated ${g.name}: needs now ${g.needs.join(', ') || 'none'}`
    }
  }
  return 'Change applied'
}

function rid(rules: Rule[]): string {
  const n = rules.reduce((mx, r) => Math.max(mx, parseInt(r.id.replace(/\D/g, ''), 10) || 0), 0)
  return `R${n + 1}`
}

const FEATURE_WORDS: [RegExp, 'stage' | 'washroom' | 'buffet' | 'dj' | 'ramp' | 'heater'][] = [
  [/stage|couple|mandap/i, 'stage'],
  [/washroom|toilet|loo|bathroom/i, 'washroom'],
  [/buffet|food|chaat|dinner/i, 'buffet'],
  [/\bdj\b|music|dance|speaker/i, 'dj'],
  [/ramp|entrance|gate/i, 'ramp'],
  [/heater|warm|angithi|fire/i, 'heater'],
]

async function mockAiRule(text: string): Promise<AiRuleResult> {
  const view = await mockState()
  await sleep(900)
  const lower = text.toLowerCase()
  const tokens = lower.split(/[^a-z']+/).filter((t) => t.length >= 3)
  const stop = new Set(['the', 'and', 'keep', 'with', 'near', 'far', 'from', 'away', 'apart', 'sit', 'together', 'should',
    'not', 'must', 'want', 'wants', 'table', 'next', 'they', 'their', 'family', 'uncle', 'aunty', 'aunt', 'ji', 'two',
    'please', 'brothers', 'sisters', 'all', 'each', 'other', 'same', 'seat', 'seated', 'close', 'closer', 'mrs', 'shri'])
  const hits: string[] = []
  const names: string[] = []
  for (const t of tokens) {
    if (stop.has(t)) continue
    const g = view.event.guests.find((x) => x.rsvp === 'yes' && x.name.toLowerCase().split(/[\s']+/).includes(t) && !hits.includes(x.id))
    if (g) { hits.push(g.id); names.push(g.name) }
  }
  const id = rid(view.event.rules)
  const hard = /must|never|definitely|strictly|at all costs/.test(lower)
  if (/apart|away from|separate|not .*(with|near|next)|far from|fight|feud|don't|dont/.test(lower) && hits.length >= 2) {
    return {
      rule: { id, type: 'apart', a: [hits[0]], b: [hits[1]], minMeters: 12, hard: true, text: text.trim() },
      interpretation: `Keep ${names[0]}'s family and ${names[1]}'s family at least 12 m apart (hard rule).`,
      unresolved: [],
    }
  }
  const feat = FEATURE_WORDS.find(([re]) => re.test(lower))
  if (/near|close to|next to|by the/.test(lower) && feat && hits.length >= 1) {
    return {
      rule: { id, type: 'near', who: hits, feature: feat[1], hard, text: text.trim() },
      interpretation: `Seat ${names.join(', ')} close to the ${feat[1]}${hard ? ' (hard)' : ' (a wish, not a must)'}.`,
      unresolved: [],
    }
  }
  if (hits.length >= 2) {
    return {
      rule: { id, type: 'together', who: hits, hard, text: text.trim() },
      interpretation: `Try to seat ${names.join(', ')} at the same table.`,
      unresolved: [],
    }
  }
  return {
    rule: null,
    interpretation: hits.length === 1
      ? `I found ${names[0]}, but I'm not sure what you want for them. Try "keep X and Y apart" or "seat X near the stage".`
      : "I couldn't match any guest names. Try using names from the guest list, e.g. \"Keep Mehta ji and Khanna ji apart\".",
    unresolved: [],
  }
}

async function mockAsk(message: string): Promise<AskResult> {
  const view = await mockState()
  await sleep(1100)
  const m = message.toLowerCase()
  const plan = view.plan
  const metrics = view.derived.tableMetrics
  const tables = view.event.venue.tables
  if (/cold|chilly|draught|gate|freez/.test(m)) {
    const chilly = tables.filter((t) => metrics[t.id].band === 'chilly')
      .sort((a, b) => metrics[a.id].feelsC - metrics[b.id].feelsC).slice(0, 4)
    const lines = chilly.map((t) => {
      const used = plan?.evaluation.tables[t.id]?.used ?? 0
      return `Table ${t.label} (${metrics[t.id].feelsC.toFixed(1)}°C, ${used} guests)`
    })
    const vulnerableCold = chilly.slice(0, 2).flatMap((t) => plan?.evaluation.tables[t.id]?.guests ?? [])
      .map((gid) => view.event.guests.find((x) => x.id === gid)).filter((g) => g && (g.age === 'elder' || g.age === 'infant'))
    const note = vulnerableCold.length === 0
      ? 'No elders or infants are seated at the two coldest tables.'
      : `${vulnerableCold.length} elder(s)/infant(s) sit there; consider a shawl station or one more heater.`
    return {
      reply: `The coldest spots tonight are by the side gate: ${lines.join(', ')}. ${note} Want me to ask the tent-wala for one more heater near Table ${chilly[0]?.label}?`,
      actions: [{ type: 'query', detail: 'Looked up feels-like °C for 42 tables' }],
    }
  }
  const g = view.event.guests.find((x) => x.rsvp === 'yes' && x.name.toLowerCase().split(/\s+/).some((p) => p.length > 3 && m.includes(p.toLowerCase())))
  if (g && plan) {
    const tid = plan.assignment[g.id]
    const t = tables.find((x) => x.id === tid)
    const reasons = plan.evaluation.reasons[plan.unitOfGuest[g.id]] || []
    return {
      reply: `${g.name} (${g.relation}) is at Table ${t?.label ?? '?'}. ${reasons.slice(0, 2).join(' ')}`,
      actions: [{ type: 'explain', detail: `Explained seat for ${g.name}` }],
    }
  }
  if (/score|how.*doing|summary|overall/.test(m) && plan) {
    const e = plan.evaluation
    const warm = e.cards.find((c) => c.key === 'warm')
    return {
      reply: `Plan score is ${e.score}/100. Every feud is kept apart, all wheelchair users are on the paved aisle, and ${warm?.value}/${warm?.total} elders & infants are somewhere cozy.`,
      actions: [{ type: 'query', detail: 'Read the latest plan evaluation' }],
    }
  }
  return {
    reply: "I can answer questions about the plan (\"who is sitting near the side gate?\", \"why is Dadi at table 4?\"), add rules in plain words, or re-seat after a last-minute change.",
    actions: [],
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export const api = {
  async createSample(): Promise<{ id: string }> {
    if (MOCK) {
      mockView = clone(await loadJson<EventView>('event.json'))
      mockPlan0 = clone(mockView.plan)
      mockView.plan = null   // a brand-new wedding starts unseated
      mockWatch = { enabled: false, schedule: null, alertsTo: null, alertsNote: null, log: [] }
      await sleep(400)
      return { id: mockView.event.id }
    }
    return http('POST', '/events', { sample: true })
  },

  async getEvent(id: string): Promise<EventView> {
    if (MOCK) return mockOut(await mockState())
    return http('GET', `/events/${encodeURIComponent(id)}`)
  },

  async updateEvent(id: string, patch: Partial<Pick<EventDoc, 'name' | 'guests' | 'households' | 'rules' | 'policies'>>): Promise<EventView> {
    if (MOCK) {
      const v = await mockState()
      Object.assign(v.event, clone(patch))
      v.event.version += 1
      await sleep(250)
      return mockOut(v)
    }
    return http('PUT', `/events/${encodeURIComponent(id)}`, patch)
  },

  async solve(id: string, body: { mode: 'fresh' } | { mode: 'repair'; change?: Scenario | ScenarioChange }): Promise<{ jobId: string }> {
    if (MOCK) {
      const v = await mockState()
      if (body.mode === 'repair' && body.change && 'id' in body.change && body.change.id === 'late-guptas') {
        if (!mockAfterGuptas) mockAfterGuptas = await loadJson<EventView>('event_after_guptas.json')
        const after = clone(mockAfterGuptas)
        return { jobId: mockStartJob('repair', () => {
          after.event.rules = v.event.rules
          after.event.policies = v.event.policies
          after.event.version = v.event.version + 1
          if (after.plan) { after.plan.version = (v.plan?.version ?? 1) + 1; after.plan.eventVersion = after.event.version }
          after.scenarios = v.scenarios.filter((s) => s.id !== 'late-guptas')
          mockView = after
        }) }
      }
      if (body.mode === 'repair' && body.change) {
        const change = body.change
        return { jobId: mockStartJob('repair', () => {
          const summary = applyMockChange(v, change)
          v.event.version += 1
          if (v.plan) {
            v.plan = { ...v.plan, version: v.plan.version + 1, mode: 'repair', changeSummary: summary, moves: [], newlySeated: [],
              eventVersion: v.event.version, solveMs: 1380, status: 'OPTIMAL', gapPct: 0, createdAt: new Date().toISOString() }
          }
          if ('id' in change) v.scenarios = v.scenarios.filter((s) => s.id !== (change as Scenario).id)
        }) }
      }
      return { jobId: mockStartJob('fresh', () => {
        if (!v.plan && mockPlan0) {
          v.plan = { ...clone(mockPlan0), version: 1, eventVersion: v.event.version, createdAt: new Date().toISOString() }
        } else if (v.plan) {
          v.plan = { ...v.plan, version: v.plan.version + 1, mode: 'fresh', changeSummary: null, moves: [], newlySeated: [],
            eventVersion: v.event.version, createdAt: new Date().toISOString() }
        }
      }) }
    }
    return http('POST', `/events/${encodeURIComponent(id)}/solve`, body)
  },

  async job(jobId: string): Promise<JobStatus> {
    if (MOCK) return mockJobStatus(jobId)
    return http('GET', `/jobs/${encodeURIComponent(jobId)}`)
  },

  async check(id: string, assignment: Record<string, string>): Promise<Evaluation> {
    if (MOCK) {
      const v = await mockState()
      return clone(v.plan!.evaluation)
    }
    return http('POST', `/events/${encodeURIComponent(id)}/check`, { assignment })
  },

  async savePlan(id: string, assignment: Record<string, string>): Promise<Plan> {
    if (MOCK) {
      const v = await mockState()
      v.plan = { ...v.plan!, assignment: clone(assignment), mode: 'manual', status: 'MANUAL', version: v.plan!.version + 1, moves: [], newlySeated: [], changeSummary: 'Saved by hand' }
      return clone(v.plan)
    }
    return http('PUT', `/events/${encodeURIComponent(id)}/plan`, { assignment })
  },

  async seat(id: string, q: string): Promise<SeatLookup> {
    if (MOCK) {
      const v = await mockState()
      const { event, plan, derived } = v
      const out: SeatLookup = {
        event: { name: event.name, subtitle: event.subtitle },
        venue: { name: event.venue.name, width: event.venue.width, height: event.venue.height, tables: event.venue.tables, features: event.venue.features },
        matches: [],
      }
      const needle = q.trim().toLowerCase()
      if (needle.length < 2 || !plan) return out
      const byTable: Record<string, string[]> = {}
      for (const [gid, tid] of Object.entries(plan.assignment)) (byTable[tid] ||= []).push(gid)
      const gmap = new Map(event.guests.map((g) => [g.id, g]))
      for (const g of event.guests) {
        if (g.rsvp !== 'yes' || !g.name.toLowerCase().includes(needle) || !plan.assignment[g.id]) continue
        const tid = plan.assignment[g.id]
        const t = event.venue.tables.find((x) => x.id === tid)!
        out.matches.push({
          guestId: g.id, name: g.name, relation: g.relation,
          table: { id: t.id, label: t.label, x: t.x, y: t.y },
          feelsC: derived.tableMetrics[tid].feelsC, band: derived.tableMetrics[tid].band,
          tablemates: (byTable[tid] || []).filter((o) => o !== g.id).map((o) => gmap.get(o)?.name || o).slice(0, 11),
        })
        if (out.matches.length >= 8) break
      }
      await sleep(250)
      return out
    }
    return http('GET', `/events/${encodeURIComponent(id)}/seat?q=${encodeURIComponent(q)}`)
  },

  async aiRule(eventId: string, text: string): Promise<AiRuleResult> {
    if (MOCK) return mockAiRule(text)
    return http('POST', '/ai/rule', { eventId, text })
  },

  async ask(id: string, message: string, history: { role: 'user' | 'assistant'; text: string }[]): Promise<AskResult> {
    if (MOCK) return mockAsk(message)
    return http('POST', `/events/${encodeURIComponent(id)}/ask`, { message, history })
  },

  // --- Night Watch ---------------------------------------------------------

  /** Live forecast for the venue, 5 pm to 2 am (hour 25 = 1 am), plus what the plan assumes and the watch state. */
  async weather(id: string): Promise<WeatherView> {
    if (MOCK) {
      const v = await mockState()
      const wx = clone(await mockForecast())
      if (v.event.weather?.planned) wx.planned = clone(v.event.weather.planned)
      wx.watch = clone(mockWatch)
      await sleep(500)
      return wx
    }
    return http('GET', `/events/${encodeURIComponent(id)}/weather`)
  },

  /** Make the venue assume a different hour's forecast. The plan goes stale until it is re-seated. */
  async planForHour(id: string, hour: number): Promise<EventView> {
    if (MOCK) {
      const v = await mockState()
      const h = (await mockForecast()).hours.find((x) => x.hour === hour)
      if (!h) throw new ApiError(400, `No forecast for ${hourLabel(hour)}`)
      await sleep(450)
      mockApplyConditions(v, conditionsAt(h))
      return mockOut(v)
    }
    return http('POST', `/events/${encodeURIComponent(id)}/weather/plan`, { hour })
  },

  /** Turn the hourly watch on (EventBridge Scheduler, optional SNS email alerts) or off. */
  async setWatch(id: string, enabled: boolean, email?: string): Promise<WatchState> {
    if (MOCK) {
      await sleep(600)
      if (!enabled) {
        mockWatch = { ...mockWatch, enabled: false, schedule: null }
        return clone(mockWatch)
      }
      const wx = await mockForecast()
      const date = wx.date || '2026-12-23'
      const next = new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10) + 1)).toISOString().slice(0, 10)
      const from = String(Math.max(0, (wx.startHour ?? 19) - 2)).padStart(2, '0')
      mockWatch = {
        ...mockWatch, enabled: true,
        schedule: { name: `baithak-watch-${id}`, from: `${date}T${from}:00+05:30`, to: `${next}T02:00+05:30`, every: '1 hour' },
      }
      const e = email?.trim()
      if (e) {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) || e.length > 120) throw new ApiError(400, "That email doesn't look right.")
        const [user, domain] = e.split('@')
        mockWatch.alertsTo = `${user.slice(0, 2)}***@${domain}`
        mockWatch.alertsNote = 'Check your inbox and confirm the AWS subscription email to start getting alerts.'
      }
      return clone(mockWatch)
    }
    return http('POST', `/events/${encodeURIComponent(id)}/watch`, email ? { enabled, email } : { enabled })
  },

  /** Run one check now for a night hour. If someone vulnerable is affected, a minimal-move re-seat starts (jobId). */
  async watchCheck(id: string, hour?: number): Promise<WatchCheck> {
    if (MOCK) return mockWatchCheck(hour ?? 23)
    return http('POST', `/events/${encodeURIComponent(id)}/watch/check`, hour == null ? {} : { hour })
  },
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message
  if (e instanceof Error) return e.message
  return String(e)
}
