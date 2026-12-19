import type {
  AiRuleResult, AskResult, Conditions, EventDoc, EventView, Evaluation, Guest, HeaterOption, HeaterPlan, HelpKind, HelpQueue, HelpRequest,
  HelpStatus, InboxChange, InboxResult, JobStatus, Plan, PlanSummary, Rule, Scenario, ScenarioChange, SeatLookup, StepStatus, Venue,
  VenueFromPhoto, WatchCheck, WatchImpact, WatchLogEntry, WatchState, WeatherView, WhatIf,
} from './types'
import { PIPELINE_STEPS } from './types'
import { conditionsAt, hourLabel } from './lib/weather'
import { COZY_C, deriveClimate, SMOKE_LIMIT, withHeaters } from './lib/climate'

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

// Only the device that created a wedding can change it: the API hands it a key once, and the
// guests' find-my-seat link never carries it.
const HOST_KEY = 'baithak.hostKey.'
function hostKeyFor(path: string, body?: unknown): string | null {
  const eid = path.match(/\/events\/(ev_[0-9a-f]{8})/)?.[1]
    ?? (body && typeof body === 'object' && 'eventId' in body ? String((body as { eventId: unknown }).eventId) : null)
  if (!eid) return null
  try { return localStorage.getItem(HOST_KEY + eid) } catch { return null }
}

async function http<T>(method: string, path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  const key = hostKeyFor(path, body)
  if (key) headers['x-host-key'] = key
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const text = await res.text()
  let data: unknown = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (res.ok && method === 'POST' && path === '/events' && data && typeof data === 'object') {
    const d = data as { id?: string; hostKey?: string }
    if (d.id && d.hostKey) { try { localStorage.setItem(HOST_KEY + d.id, d.hostKey) } catch { /* private mode */ } }
  }
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && 'error' in data ? String((data as { error: unknown }).error) : null)
      || (data && typeof data === 'object' && 'message' in data ? String((data as { message: unknown }).message) : null)
      || `Request failed (${res.status})`
    // a write from a browser that didn't create this wedding: the planner shows one calm notice for it
    if (res.status === 403 && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('baithak:forbidden', { detail: msg }))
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
    mockRescore(mockView)   // the bundled plan's per-table numbers follow the bundled forecast
    mockPlan0 = clone(mockView.plan)
    recordPlan()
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
  if (done && !job.finished) { job.finished = true; job.finish(); recordPlan() }
  return { status: done ? 'SUCCEEDED' : 'RUNNING', steps, planVersion: done ? mockView?.plan?.version : undefined }
}

// --- Plan history (mock) ------------------------------------------------------

/** every plan version this offline session has made, oldest first */
let mockPlans: Plan[] = []
/** the weather each version was seated for (restoring brings it back, like the API) */
const mockPlanConditions = new Map<number, { ambientC: number; wind: Venue['wind']; planned?: Conditions }>()

function recordPlan() {
  const p = mockView?.plan
  if (p && !mockPlans.some((x) => x.version === p.version)) {
    mockPlans.push(clone(p))
    const ev = mockView!.event
    mockPlanConditions.set(p.version, { ambientC: ev.venue.ambientC, wind: { ...ev.venue.wind }, planned: ev.weather?.planned ? clone(ev.weather.planned) : undefined })
  }
}

async function mockPlanList(): Promise<{ plans: PlanSummary[] }> {
  const v = await mockState()
  recordPlan()
  await sleep(300)
  const cur = v.plan?.version
  return {
    plans: [...mockPlans].sort((a, b) => b.version - a.version).map((p) => ({
      version: p.version, createdAt: p.createdAt, mode: p.mode, changeSummary: p.changeSummary, status: p.status,
      score: p.evaluation.score, moves: p.moves.length, newlySeated: p.newlySeated.length, eventVersion: p.eventVersion, current: p.version === cur,
    })),
  }
}

/** A new version with an old version's seats, re-scored for tonight's guest list (newcomers stay unseated). */
async function mockRestore(version: number): Promise<EventView> {
  const v = await mockState()
  recordPlan()
  const old = mockPlans.find((p) => p.version === version)
  if (!old) throw new ApiError(404, 'No such plan version')
  const attending = new Set(v.event.guests.filter((g) => g.rsvp === 'yes').map((g) => g.id))
  const tables = new Set(v.event.venue.tables.map((t) => t.id))
  const assignment = Object.fromEntries(Object.entries(old.assignment).filter(([g, t]) => attending.has(g) && tables.has(t)))
  const next = Math.max(...mockPlans.map((p) => p.version), v.plan?.version ?? 0) + 1
  // the weather that version was made for comes back too (so undoing a drill reverts the map)
  const cond = mockPlanConditions.get(version)
  if (cond) {
    v.event.venue.ambientC = cond.ambientC
    v.event.venue.wind = { ...cond.wind }
    if (v.event.weather && cond.planned) v.event.weather.planned = clone(cond.planned)
    v.derived = deriveClimate(v.event.venue)
    v.event.version += 1
  }
  v.plan = {
    ...clone(old), assignment, version: next, mode: 'manual', status: 'RESTORED', changeSummary: `Restored plan v${old.version}`,
    moves: [], newlySeated: [], eventVersion: v.event.version, createdAt: new Date().toISOString(), narrative: null, solveMs: 0,
  }
  mockRescore(v)
  recordPlan()
  await sleep(500)
  return mockOut(v)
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
const isColdVulnerable = (g: { age: string; needs: string[] }) => g.age === 'elder' || g.age === 'infant' || g.needs.includes('cold_sensitive')

/** Point the venue at new conditions and recompute its micro-climate (same model as the API). */
function mockApplyConditions(v: EventView, cond: Conditions) {
  v.event.venue.ambientC = cond.ambientC
  v.event.venue.wind = { ...cond.wind }
  v.derived = deriveClimate(v.event.venue)
  if (v.event.weather) v.event.weather.planned = clone(cond)
  v.event.version += 1
}

/** Bring the plan's per-table numbers and the comfort cards in line with the venue as it is now. */
function mockRescore(v: EventView) {
  const plan = v.plan
  if (!plan) return
  const ev = v.event
  const m = v.derived.tableMetrics
  const gm = new Map(ev.guests.map((g) => [g.id, g]))
  const byTable: Record<string, string[]> = {}
  for (const [gid, t] of Object.entries(plan.assignment)) if (gm.get(gid)?.rsvp === 'yes') (byTable[t] ||= []).push(gid)
  const e = plan.evaluation
  for (const t of ev.venue.tables) {
    const row = e.tables[t.id]
    if (!row || !m[t.id]) continue
    row.feelsC = m[t.id].feelsC
    row.band = m[t.id].band
    row.smoke = m[t.id].smoke >= SMOKE_LIMIT
    const keep = row.guests.filter((g) => plan.assignment[g] === t.id && gm.get(g)?.rsvp === 'yes')
    row.guests = [...keep, ...(byTable[t.id] ?? []).filter((g) => !keep.includes(g))]
    row.used = row.guests.length
  }
  const attending = ev.guests.filter((g) => g.rsvp === 'yes')
  const seated = attending.filter((g) => plan.assignment[g.id] && m[plan.assignment[g.id]])
  const feels = (g: Guest) => m[plan.assignment[g.id]].feelsC
  const avg = (xs: number[]) => (xs.length ? r1(xs.reduce((a, x) => a + x, 0) / xs.length) : 0)
  for (const c of e.cards) {
    if (c.key === 'seated') { c.value = seated.length; c.total = attending.length }
    if (c.key === 'warm') {
      const vul = seated.filter(isColdVulnerable)
      c.value = vul.filter((g) => feels(g) >= COZY_C).length
      c.total = attending.filter(isColdVulnerable).length
      c.extra = `avg feels-like ${avg(vul.map(feels))}°C vs ${avg(seated.map(feels))}°C overall`
    }
    if (c.key === 'smoke') {
      const ss = seated.filter((g) => g.needs.includes('smoke_sensitive'))
      c.value = ss.filter((g) => m[plan.assignment[g.id]].smoke < SMOKE_LIMIT).length
      c.total = attending.filter((g) => g.needs.includes('smoke_sensitive')).length
    }
  }
  e.unseated = attending.filter((g) => !plan.assignment[g.id]).map((g) => g.id)
  const label = new Map(ev.venue.tables.map((t) => [t.id, t.label]))
  plan.stillCold = seated.filter((g) => isColdVulnerable(g) && feels(g) < COZY_C)
    .map((g) => ({ guestId: g.id, name: g.name, table: label.get(plan.assignment[g.id]) ?? '', feelsC: feels(g) }))
}

type Move = { guest: string; from: string; to: string }

/**
 * Offline stand-in for the optimiser's warmth fix: swap a family that has elders or babies at a table that is
 * not cozy with a same-size family (no elders, babies, special needs or rules) at a cozy table.
 */
function mockWarmSwaps(v: EventView, only?: string[], prefer?: Set<string>) {
  const plan = v.plan!
  const ev = v.event
  const m = v.derived.tableMetrics
  const gm = new Map(ev.guests.map((g) => [g.id, g]))
  const tables = new Map(ev.venue.tables.map((t) => [t.id, t]))
  const inRule = new Set<string>()
  for (const r of ev.rules) for (const k of ['who', 'a', 'b'] as const) for (const id of ((r as Record<string, unknown>)[k] as string[] | undefined) ?? []) inRule.add(id)
  const byHH = new Map<string, string[]>()
  for (const [gid, t] of Object.entries(plan.assignment)) {
    const g = gm.get(gid)
    if (!g || g.rsvp !== 'yes' || !t) continue
    byHH.set(g.household, [...(byHH.get(g.household) ?? []), gid])
  }
  const todo = only ?? [...byHH.entries()]
    .filter(([, mem]) => {
      const t = m[plan.assignment[mem[0]]]
      if (!t) return false
      return (mem.some((id) => isColdVulnerable(gm.get(id)!)) && t.feelsC < COZY_C)
        || (mem.some((id) => gm.get(id)!.needs.includes('smoke_sensitive')) && t.smoke >= SMOKE_LIMIT)   // asthma in the smoke
    })
    .map(([hh]) => hh)
  const taken = new Set<string>()
  const moves: Move[] = []
  const swapped: { hh: string; partner: string; from: string; to: string }[] = []
  // families that can give up a cozy table: no elders, babies, special needs or rules, all at one table
  const easy = new Map<string, string[]>()   // table -> households
  for (const [h2, mem2] of byHH) {
    const t = plan.assignment[mem2[0]]
    if (mem2.some((id) => plan.assignment[id] !== t)) continue
    if (mem2.some((id) => { const g = gm.get(id)!; return isColdVulnerable(g) || g.needs.length > 0 || inRule.has(id) })) continue
    easy.set(t, [...(easy.get(t) ?? []), h2])
  }
  for (const hh of todo) {
    const mem = byHH.get(hh) ?? []
    const from = plan.assignment[mem[0]]
    if (!mem.length || taken.has(hh) || mem.some((id) => plan.assignment[id] !== from)) continue
    const needsWheel = mem.some((id) => gm.get(id)!.needs.includes('wheelchair'))
    const needsAir = mem.some((id) => gm.get(id)!.needs.includes('smoke_sensitive'))
    const kids = mem.some((id) => ['child', 'infant'].includes(gm.get(id)!.age))
    let best: { partners: string[]; to: string; score: number } | null = null
    for (const [to, hhs] of easy) {
      const t2 = tables.get(to)
      if (!t2 || to === from || t2.vip || !m[to] || m[to].feelsC < COZY_C) continue
      if ((needsWheel && !t2.wheelchairSlots) || (needsAir && m[to].smoke >= SMOKE_LIMIT)) continue
      if (kids && m[to].nearestHeat.id?.startsWith('A') && m[to].nearestHeat.m < 4) continue
      const free = hhs.filter((h) => !taken.has(h) && h !== hh)
      const size = (h: string) => byHH.get(h)!.length
      // one family of the same size, or two that add up to it
      const groups: string[][] = free.filter((h) => size(h) === mem.length).map((h) => [h])
      for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) if (size(free[i]) + size(free[j]) === mem.length) groups.push([free[i], free[j]])
      for (const grp of groups) {
        const score = (grp.some((h) => prefer?.has(h)) ? 100 : 0) + m[to].feelsC - (grp.length - 1) * 2
        if (!best || score > best.score) best = { partners: grp, to, score }
      }
    }
    if (!best) continue
    taken.add(hh); best.partners.forEach((h) => taken.add(h))
    for (const id of mem) moves.push({ guest: id, from, to: best.to })
    for (const h of best.partners) for (const id of byHH.get(h)!) moves.push({ guest: id, from: best.to, to: from })
    swapped.push({ hh, partner: best.partners[0], from, to: best.to })
  }
  return { moves, swapped }
}

/**
 * Same rule as the backend: who, concretely, would be worse off if we kept the seating under new conditions?
 * An elder or baby whose table stops being cozy, or an asthmatic guest the angithi smoke now reaches.
 */
function mockImpact(v: EventView, cond: Conditions): WatchImpact[] {
  const plan = v.plan
  if (!plan) return []
  const before = v.derived.tableMetrics
  const after = deriveClimate({ ...v.event.venue, ambientC: cond.ambientC, wind: { ...cond.wind } }).tableMetrics
  const label = new Map(v.event.venue.tables.map((t) => [t.id, t.label]))
  const cold: Record<string, string[]> = {}
  const smoke: Record<string, string[]> = {}
  for (const g of v.event.guests) {
    const t = plan.assignment[g.id]
    if (!t || g.rsvp !== 'yes' || !before[t] || !after[t]) continue
    if (isColdVulnerable(g) && before[t].feelsC >= COZY_C && after[t].feelsC < COZY_C) (cold[t] ||= []).push(g.name)
    if (g.needs.includes('smoke_sensitive') && after[t].smoke >= SMOKE_LIMIT && before[t].smoke < SMOKE_LIMIT) (smoke[t] ||= []).push(g.name)
  }
  const names = (n: string[]) => n.slice(0, 3).join(', ') + (n.length > 3 ? ` and ${n.length - 3} more` : '')
  return [
    ...Object.keys(cold).sort().map((t) => ({
      kind: 'cold', table: t, guests: cold[t],
      text: `Table ${label.get(t)} drops from ${before[t].feelsC}°C to ${after[t].feelsC}°C: ${names(cold[t])} would feel the cold.`,
    })),
    ...Object.keys(smoke).sort().map((t) => ({
      kind: 'smoke', table: t, guests: smoke[t], text: `Angithi smoke reaches table ${label.get(t)}: ${names(smoke[t])} (asthma).`,
    })),
  ]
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

async function mockWatchCheck(hour: number, whatIf?: WhatIf): Promise<WatchCheck> {
  const v = await mockState()
  const wx = await mockForecast()
  const planned = v.event.weather?.planned ?? wx.planned
  const raw = wx.hours.find((x) => x.hour === hour)
  await sleep(1300)
  if (!raw) return { changed: false, hour, reasons: [], impact: [], text: `No forecast for ${hourLabel(hour)} yet.`, jobId: null, log: mockWatch.log ?? [] }
  // a drill bends that hour of the forecast: colder, or the wind swings round
  const h = { ...raw }
  let drill: string | undefined
  if (whatIf) {
    const parts: string[] = []
    if (whatIf.deltaC != null) {
      if (whatIf.deltaC < -10 || whatIf.deltaC > 10) throw new ApiError(400, 'deltaC must be between -10 and 10')
      h.feelsC = r1(h.feelsC + whatIf.deltaC); h.tempC = r1(h.tempC + whatIf.deltaC)
      parts.push(`${Math.abs(whatIf.deltaC)}°C ${whatIf.deltaC < 0 ? 'colder' : 'warmer'} than forecast`)
    }
    if (whatIf.windFromDeg != null) {
      const deg = ((whatIf.windFromDeg % 360) + 360) % 360
      const kmh = whatIf.windKmh ?? Math.max(h.windKmh, 6)
      h.windFromDeg = Math.round(deg); h.windKmh = r1(kmh)
      parts.push(`wind ${COMPASS[Math.floor((deg + 22.5) / 45) % 8]} at ${kmh} km/h`)
    }
    if (!parts.length) throw new ApiError(400, 'Say what to change: deltaC and/or windFromDeg')
    drill = `Drill (${parts.join(', ')})`
  }
  const now = conditionsAt(h)
  const reasons = mockReasons(planned, now)
  const impact = mockImpact(v, now)
  const changed = reasons.length > 0 && impact.length > 0
  // the recorded responses give the shape (fog etc.); who is affected is worked out on the current plan
  const res = clone(await loadJson<WatchCheck>(hour <= 22 ? 'watch_check_22.json' : 'watch_check_23.json'))
  Object.assign(res, { changed, hour, reasons, impact, conditions: now, planned: clone(planned), fog: wx.fog, jobId: null })
  delete res.summary; delete res.text
  const when = hourLabel(hour)
  if (changed) {
    const n = impact.reduce((k, x) => k + x.guests.length, 0)
    res.summary = `${when} check: ${reasons.map((r) => r.text).join(' ')} ${n} guest${n === 1 ? '' : 's'} affected, trying to re-seat them.`
    if (!mockAfterWatch) mockAfterWatch = await loadJson<EventView>('event_after_night_watch.json')
    // the venue now assumes that hour (plan goes stale) and a minimal-move re-seat starts
    const drop = planned.ambientC - now.ambientC
    const why = drop >= 2 ? `It will feel ${drop.toFixed(1)}°C colder by ${when}` : `The wind turns ${now.wind.label} by ${when}`
    if (drill) res.summary = `${drill}: ${res.summary}`
    // the same label the server stores on the venue: "Drill (3°C colder than forecast)"
    mockApplyConditions(v, drill ? { ...now, drill } : now)
    const summary = res.summary
    res.jobId = mockStartJob('repair', () => mockFinishWatch(v, impact, summary, why))
  } else if (reasons.length) {
    res.text = `${when}: ${reasons.map((r) => r.text).join(' ')} Nobody vulnerable is affected, so the plan stays.`
  } else {
    res.text = `${when}: feels like ${now.ambientC}°C, wind ${now.wind.label}. The plan still holds.`
  }
  if (drill) {
    res.drill = drill
    if (res.text) res.text = `${drill}: ${res.text}`
  } else {
    delete res.drill
  }
  const entry: WatchLogEntry = { at: istNow(), source: drill ? 'what-if drill' : 'manual check', hour, changed, jobId: res.jobId, text: res.summary || res.text || '' }
  mockWatch = { ...mockWatch, log: [...(mockWatch.log ?? []), entry] }
  res.log = clone(mockWatch.log ?? [])
  return res
}

/** The offline stand-in for the minimal-move repair: swap each affected family somewhere still cozy. */
function mockFinishWatch(v: EventView, impact: WatchImpact[], summary: string, why: string) {
  const plan = v.plan
  if (!plan) return
  const ev = v.event
  const gm = new Map(ev.guests.map((g) => [g.id, g]))
  const hit = new Set(impact.flatMap((x) => x.guests))
  const hitHH = [...new Set(ev.guests.filter((g) => hit.has(g.name) && plan.assignment[g.id]).map((g) => g.household))]
  // the recorded live run (event_after_night_watch.json) swapped with these families, so try them first
  const recorded = new Set((mockAfterWatch?.plan?.moves ?? []).map((x) => gm.get(x.guest)?.household).filter(Boolean) as string[])
  const { moves, swapped } = mockWarmSwaps(v, hitHH, recorded)
  const assignment = { ...plan.assignment }
  for (const mv of moves) assignment[mv.guest] = mv.to
  v.plan = {
    ...plan, assignment, evaluation: clone(plan.evaluation), moves, newlySeated: [], mode: 'repair', status: 'OPTIMAL', gapPct: 0,
    version: plan.version + 1, eventVersion: ev.version, changeSummary: summary, createdAt: new Date().toISOString(),
    solveMs: mockAfterWatch?.plan?.solveMs ?? 1380,
  }
  mockRescore(v)
  const warm = v.plan.evaluation.cards.find((c) => c.key === 'warm')
  const hhLabel = new Map(ev.households.map((h) => [h.id, h.label]))
  const tl = (id: string) => ev.venue.tables.find((t) => t.id === id)?.label ?? id
  const story = swapped.map((x) => `${hhLabel.get(x.hh) ?? 'one family'} moves to the warmer Table ${tl(x.to)} and ${hhLabel.get(x.partner) ?? 'another family'} takes Table ${tl(x.from)}`).join('; ')
  if (story) {
    v.plan.narrative = `${why}, so ${story}. ${warm ? `${warm.value === warm.total ? `All ${warm.total}` : `${warm.value} of ${warm.total}`} elders and infants stay at cozy tables, and everyone` : 'Everyone'} else keeps their seat.`
  }
}

// --- Heater planner + RSVP inbox (mock) ------------------------------------------------

const samePositions = (a: { x: number; y: number }[], b: { x: number; y: number }[]) =>
  a.length === b.length && a.every((p) => b.some((q) => Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01))

let mockHeaterPlan: HeaterPlan | null = null

async function mockHeatersPlan(price: number, maxHeaters?: number, marginC = 2): Promise<HeaterPlan> {
  const v = await mockState()
  if (mockCustomVenue) {
    await sleep(600)
    throw new ApiError(400, 'The offline demo can only size heaters for the demo lawn. With the live API it works on your own venue too.')
  }
  if (!mockHeaterPlan) mockHeaterPlan = await loadJson<HeaterPlan>('heaters_plan_margin.json')
  const hp = clone(mockHeaterPlan)
  await sleep(2600)
  // the recorded live plan was sized with a 2°C margin; offline, other margins reuse its numbers and say so
  const recorded = hp.design.marginC ?? 2
  if (marginC !== recorded && hp.design.forecastC != null) {
    hp.design = { ...hp.design, marginC, ambientC: r1(hp.design.forecastC - marginC) }
    hp.note = `${hp.note} (Offline demo: these counts are from a ${recorded}°C margin; the live planner re-runs them for ${marginC}°C.)`
  }
  const priced = (o: HeaterOption): HeaterOption => ({ ...o, cost: Math.round(o.n * price) })
  hp.pricePerHeater = price
  hp.options = hp.options.filter((o) => maxHeaters == null || o.n <= maxHeaters).map(priced)
  if (!hp.options.some((o) => o.n === hp.recommended)) hp.recommended = hp.options[hp.options.length - 1]?.n ?? 0
  // "today" is whatever is on the lawn now (after "Use these heaters" it is one of the options)
  const now = v.event.venue.features.filter((f) => f.type === 'heater').map((f) => ({ x: f.x, y: f.y }))
  const asOption = hp.options.find((o) => samePositions(o.positions, now))
  hp.current = priced(asOption ?? (samePositions(hp.current.positions, now) ? hp.current : { ...hp.current, n: now.length, positions: now }))
  const rec = hp.options.find((o) => o.n === hp.recommended)!
  hp.saving = hp.current.cost - rec.cost
  if (asOption && asOption.n === hp.recommended) {
    hp.note = `Your ${rec.n} heaters are already in the best spots: all ${rec.vulnerableTotal} elders and babies cozy at ${hourLabel(hp.design.hour)} (${hp.design.ambientC}°C outside).`
  }
  return hp
}

function nextId(prefix: string, ids: string[]) {
  const n = ids.reduce((mx, id) => (id.startsWith(prefix) ? Math.max(mx, parseInt(id.slice(prefix.length), 10) || 0) : mx), 0)
  return `${prefix}${String(n + 1).padStart(3, '0')}`
}

function findGuest(ev: EventDoc, match: string): Guest | undefined {
  const m = match.trim().toLowerCase()
  return ev.guests.find((g) => g.id.toLowerCase() === m || g.name.toLowerCase() === m) ?? ev.guests.find((g) => g.name.toLowerCase().includes(m))
}

/** Apply approved inbox changes to the current mock wedding, then seat newcomers in free seats, nobody else moves. */
function mockApplyInbox(v: EventView, changes: InboxChange[]) {
  const ev = v.event
  const plan = v.plan
  const parts: string[] = []
  const added: { ids: string[]; household: string }[] = []
  for (const ch of changes) {
    if ('add' in ch || 'addTo' in ch) {
      let hid: string
      let label: string
      if ('add' in ch) {
        hid = nextId('H', ev.households.map((h) => h.id))
        label = ch.add.household.label
        ev.households.push({ id: hid, label, side: ch.add.household.side ?? 'both' })
      } else {
        const hh = ev.households.find((h) => h.id === ch.addTo.household)
        if (!hh) throw new ApiError(400, `No family ${ch.addTo.household}`)
        hid = hh.id; label = hh.label
      }
      const side = ev.households.find((h) => h.id === hid)!.side
      const ids: string[] = []
      for (const g of 'add' in ch ? ch.add.guests : ch.addTo.guests) {
        const id = nextId('G', ev.guests.map((x) => x.id))
        ev.guests.push({ id, name: g.name ?? 'Guest', household: hid, side, age: g.age ?? 'adult', needs: [...(g.needs ?? [])], relation: g.relation ?? '', rsvp: 'yes', late: true })
        ids.push(id)
      }
      added.push({ ids, household: hid })
      const names = ids.map((id) => ev.guests.find((g) => g.id === id)!.name)
      parts.push('add' in ch ? `Added ${label} (${ids.length} guests)` : `${names.join(', ')} joining ${label}`)
    } else if ('update' in ch) {
      const g = findGuest(ev, ch.update.match)
      if (!g) throw new ApiError(400, `No guest matching '${ch.update.match}'`)
      for (const n of ch.update.addNeeds ?? []) if (!g.needs.includes(n)) g.needs.push(n)
      for (const n of ch.update.removeNeeds ?? []) g.needs = g.needs.filter((x) => x !== n)
      if (ch.update.age) g.age = ch.update.age
      parts.push(`Updated ${g.name}: needs now ${g.needs.join(', ') || 'none'}`)
    } else if ('remove' in ch) {
      const g = findGuest(ev, ch.remove.match)
      if (!g) throw new ApiError(400, `No guest matching '${ch.remove.match}'`)
      g.rsvp = 'no'
      if (plan) delete plan.assignment[g.id]
      parts.push(`${g.name} can't make it`)
    }
  }
  ev.version += 1
  const newly = plan ? mockSeatGroups(v, added) : []
  return { summary: parts.join('; '), newly }
}

/** Seat whole families in free seats: next to their own family if there's room, somewhere cozy for elders and babies. */
function mockSeatGroups(v: EventView, groups: { ids: string[]; household: string }[]): string[] {
  const plan = v.plan!
  const ev = v.event
  const m = v.derived.tableMetrics
  const newly: string[] = []
  const used: Record<string, number> = {}
  for (const t of Object.values(plan.assignment)) used[t] = (used[t] || 0) + 1
  const free = (t: { id: string; seats: number }) => t.seats - (used[t.id] || 0)
  for (const a of groups) {
    const people = a.ids.map((id) => ev.guests.find((g) => g.id === id)!)
    const vul = people.some(isColdVulnerable)
    const air = people.some((g) => g.needs.includes('smoke_sensitive'))
    const wheel = people.some((g) => g.needs.includes('wheelchair'))
    const famTable = ev.guests.filter((g) => g.household === a.household && g.rsvp === 'yes' && plan.assignment[g.id] && !a.ids.includes(g.id)).map((g) => plan.assignment[g.id])[0]
    const home = ev.venue.tables.find((t) => t.id === famTable)
    const fits = ev.venue.tables.filter((t) => free(t) >= people.length && (!wheel || t.wheelchairSlots > 0) && (!air || m[t.id].smoke < SMOKE_LIMIT))
    const score = (t: { id: string; x: number; y: number }) => (t.id === famTable ? 1000 : 0) + (vul && m[t.id].feelsC >= COZY_C ? 100 : 0)
      - (home ? Math.hypot(t.x - home.x, t.y - home.y) : 0) + m[t.id].feelsC / 10
    let pick = fits.sort((x, y) => score(y) - score(x))[0]
    const unit = ev.guests.find((g) => g.household === a.household && plan.unitOfGuest[g.id])
    for (const id of a.ids) {
      // a family too big for any one table's free seats: fill the emptiest tables one by one
      if (!pick || free(pick) < 1) pick = [...ev.venue.tables].filter((t) => free(t) > 0).sort((x, y) => free(y) - free(x))[0]
      if (!pick) break
      plan.assignment[id] = pick.id
      used[pick.id] = (used[pick.id] || 0) + 1
      plan.unitOfGuest[id] = (unit && plan.unitOfGuest[unit.id]) || `U-${a.household}`
      newly.push(id)
    }
  }
  return newly
}

// --- Venue from a photo + escort help (mock) -----------------------------------------------

/** true once the offline demo is running on a venue read from a photo (not the demo lawn) */
let mockCustomVenue = false

async function mockAiVenue(b: { name?: string; widthM?: number; heightM?: number }): Promise<VenueFromPhoto> {
  const r = clone(await loadJson<VenueFromPhoto>('venue_from_photo.json'))
  await sleep(3200)
  if (b.name) r.venue.name = b.name
  const W = b.widthM || r.venue.width, H = b.heightM || r.venue.height
  if (W !== r.venue.width || H !== r.venue.height) {
    // the host says the lawn is a different size than drawn: stretch the layout to fit
    const kx = W / r.venue.width, ky = H / r.venue.height
    const k1 = (x: number) => Math.round(x * 10) / 10
    r.venue.tables = r.venue.tables.map((t) => ({ ...t, x: k1(t.x * kx), y: k1(t.y * ky) }))
    r.venue.features = r.venue.features.map((f) => ('w' in f
      ? { ...f, x: k1(f.x * kx), y: k1(f.y * ky), w: k1(f.w * kx), h: k1(f.h * ky) }
      : { ...f, x: k1(f.x * kx), y: k1(f.y * ky) }))
    r.venue.width = W; r.venue.height = H
    r.derived = deriveClimate(r.venue)
  }
  return r
}

async function mockCreateFromPhoto(b: { venue: Venue; name?: string; place?: string; date?: string }): Promise<{ id: string }> {
  const base = clone(await loadJson<EventView>('event.json'))
  mockPlan0 = clone(base.plan)
  const id = `ev_${Array.from({ length: 8 }, () => Math.floor(Math.random() * 16).toString(16)).join('')}`
  const date = b.date || '2026-12-23'
  const ev = base.event
  Object.assign(ev, { id, name: b.name || 'Our winter wedding', subtitle: `Reception · ${date} · 7 pm onwards`, isSample: false, version: 1 })
  ev.venue = { ...clone(b.venue), nightOf: date }
  delete ev.venue.location            // no geocoding offline, so no forecast for Night Watch
  ev.weather = { date, startHour: 19, endHour: 23, planHour: 21 }
  // the demo families come along; their VIP pins move to this venue's front tables
  const vip = ev.venue.tables.filter((t) => t.vip).map((t) => t.id)
  const front = vip.length ? vip : ev.venue.tables.slice(0, 2).map((t) => t.id)
  ev.rules.filter((r) => r.type === 'pin').forEach((r, i) => { if (r.type === 'pin') r.table = front[i % front.length] })
  base.derived = deriveClimate(ev.venue)
  base.plan = null
  base.scenarios = base.scenarios.filter((x) => x.id !== 'late-guptas')
  mockView = base
  mockCustomVenue = true
  mockPlans = []
  mockPlanConditions.clear()
  mockWatch = { enabled: false, schedule: null, alertsTo: null, alertsNote: null, log: [] }
  await sleep(700)
  return { id }
}

const CARD_WEIGHT: Record<string, number> = { seated: 3, warm: 3, feuds: 3, wheelchair: 3, smoke: 2, hearing: 1, wishes: 2, harmony: 1 }

/** Offline stand-in for the optimiser on a new venue: families together, elders warm, wheelchairs on the path, feuds apart. */
function mockGreedySeat(v: EventView): Plan {
  const ev = v.event
  const m = v.derived.tableMetrics
  const tables = ev.venue.tables
  const tmap = new Map(tables.map((t) => [t.id, t]))
  const attending = ev.guests.filter((g) => g.rsvp === 'yes')
  const byHH = new Map<string, Guest[]>()
  for (const g of attending) byHH.set(g.household, [...(byHH.get(g.household) ?? []), g])
  const hhOf = new Map(attending.map((g) => [g.id, g.household]))
  const pin = new Map<string, string>()
  const apart: { a: Set<string>; b: Set<string>; min: number }[] = []
  for (const r of ev.rules) {
    if (r.enabled === false) continue
    if (r.type === 'pin') r.who.forEach((id) => { const h = hhOf.get(id); if (h && tmap.has(r.table)) pin.set(h, r.table) })
    if (r.type === 'apart') apart.push({ a: new Set(r.a.map((id) => hhOf.get(id)!).filter(Boolean)), b: new Set(r.b.map((id) => hhOf.get(id)!).filter(Boolean)), min: r.minMeters })
  }
  const free = new Map(tables.map((t) => [t.id, t.seats]))
  const wc = new Map(tables.map((t) => [t.id, t.wheelchairSlots]))
  const sidesAt = new Map<string, Set<string>>()
  const placedAt = new Map<string, string>()
  const assignment: Record<string, string> = {}
  const dist = (x: string, y: string) => { const p = tmap.get(x)!, q = tmap.get(y)!; return Math.hypot(p.x - q.x, p.y - q.y) }
  const rank = (mem: Guest[], h: string) => (pin.has(h) ? 0 : mem.some((g) => g.needs.includes('wheelchair')) ? 1 : mem.some(isColdVulnerable) ? 2 : 3)
  const order = [...byHH.entries()].sort(([ha, a], [hb, b]) => rank(a, ha) - rank(b, hb) || b.length - a.length)
  for (const [h, mem] of order) {
    const needWc = mem.filter((g) => g.needs.includes('wheelchair')).length
    const vul = mem.some(isColdVulnerable)
    const air = mem.some((g) => g.needs.includes('smoke_sensitive'))
    const kids = mem.some((g) => g.age === 'child' || g.age === 'infant')
    const ok = (tid: string, strict: boolean) => {
      if ((free.get(tid) ?? 0) < mem.length || (wc.get(tid) ?? 0) < needWc) return false
      if (!strict) return true
      if (air && m[tid].smoke >= SMOKE_LIMIT) return false
      if (kids && m[tid].nearestHeat.id?.startsWith('A') && m[tid].nearestHeat.m < 4) return false
      return apart.every((r) => {
        const other = r.a.has(h) ? r.b : r.b.has(h) ? r.a : null
        return !other || [...other].every((o) => !placedAt.has(o) || dist(tid, placedAt.get(o)!) >= r.min)
      })
    }
    let cands = tables.map((t) => t.id).filter((tid) => ok(tid, true))
    if (!cands.length) cands = tables.map((t) => t.id).filter((tid) => ok(tid, false))
    const pinned = pin.get(h)
    let pick = pinned && cands.includes(pinned) ? pinned : null
    if (!pick && cands.length) {
      const side = mem[0].side
      const score = (tid: string) => (vul ? m[tid].feelsC * 10 : -(free.get(tid)! - mem.length))
        + (sidesAt.get(tid)?.has(side) ? 3 : sidesAt.get(tid)?.size ? -3 : 0) - (!vul && m[tid].feelsC >= COZY_C ? 2 : 0)
      pick = cands.sort((x, y) => score(y) - score(x))[0]
    }
    if (pick) {
      for (const g of mem) assignment[g.id] = pick
      free.set(pick, free.get(pick)! - mem.length)
      wc.set(pick, (wc.get(pick) ?? 0) - needWc)
      sidesAt.set(pick, new Set([...(sidesAt.get(pick) ?? []), mem[0].side]))
      placedAt.set(h, pick)
    } else {
      // no table fits the whole family: split it over the emptiest tables
      for (const g of mem) {
        const t = [...free.entries()].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1])[0]
        if (!t) break
        assignment[g.id] = t[0]; free.set(t[0], t[1] - 1)
        placedAt.set(h, t[0])
      }
    }
  }
  const base = clone(mockPlan0!)
  const e = base.evaluation
  e.tables = Object.fromEntries(tables.map((t) => {
    const gs = attending.filter((g) => assignment[g.id] === t.id)
    return [t.id, { guests: gs.map((g) => g.id), used: gs.length, seats: t.seats, feelsC: m[t.id].feelsC, band: m[t.id].band,
      smoke: m[t.id].smoke >= SMOKE_LIMIT, sides: [...new Set(gs.map((g) => g.side))] }]
  }))
  e.reasons = {}; e.rules = {}; e.violations = []
  const plan: Plan = { ...base, version: 1, mode: 'fresh', status: 'FEASIBLE', gapPct: 3.1, solveMs: 2900, assignment, moves: [], newlySeated: [],
    changeSummary: null, eventVersion: ev.version, createdAt: new Date().toISOString() }
  v.plan = plan
  mockRescore(v)
  const seatedTo = (g: Guest) => assignment[g.id]
  const frac = (xs: Guest[], good: (g: Guest) => boolean) => [xs.filter(good).length, xs.length] as const
  const wcG = attending.filter((g) => g.needs.includes('wheelchair'))
  const hear = attending.filter((g) => g.needs.includes('hearing'))
  const feudsOk = apart.filter((r) => [...r.a].every((x) => [...r.b].every((y) => !placedAt.has(x) || !placedAt.has(y) || dist(placedAt.get(x)!, placedAt.get(y)!) >= r.min))).length
  const used = tables.filter((t) => e.tables[t.id].used > 0)
  for (const c of e.cards) {
    if (c.key === 'wheelchair') [c.value, c.total] = frac(wcG, (g) => !!seatedTo(g) && tmap.get(seatedTo(g))!.wheelchairSlots > 0)
    if (c.key === 'hearing') [c.value, c.total] = frac(hear, (g) => !!seatedTo(g) && m[seatedTo(g)].noise < 0.45)
    if (c.key === 'feuds') { c.value = feudsOk; c.total = apart.length }
    if (c.key === 'harmony') { c.value = used.filter((t) => e.tables[t.id].sides.length === 1).length; c.total = used.length }
  }
  let wsum = 0, tot = 0
  for (const c of e.cards) { const w = CARD_WEIGHT[c.key] ?? 1; wsum += w; tot += w * (c.total ? c.value / c.total : 1) }
  e.score = Math.round((100 * tot) / wsum)
  const warm = e.cards.find((c) => c.key === 'warm')
  plan.narrative = `Everyone has a seat at ${ev.venue.name}. ${warm ? `${warm.value === warm.total ? `All ${warm.total}` : `${warm.value} of ${warm.total}`} elders and babies are at cozy tables, ` : ''}${feudsOk === apart.length ? 'every feud is kept apart' : `${feudsOk} of ${apart.length} feuds are kept apart`} and families sit together.`
  return plan
}

const HELP_KEY = 'baithak-offline-help'
const HELP_LABEL: Record<HelpKind, string> = { wheelchair: 'Wheelchair escort', walker: 'Arm to lean on', elder: 'Help for an elder', other: 'Needs a hand' }

function helpStore(): Record<string, HelpRequest[]> {
  try { return JSON.parse(localStorage.getItem(HELP_KEY) || '{}') as Record<string, HelpRequest[]> } catch { return {} }
}
function saveHelp(st: Record<string, HelpRequest[]>) {
  try { localStorage.setItem(HELP_KEY, JSON.stringify(st)) } catch { /* private mode: memory only */ }
}
const istIso = (msAgo = 0) => `${new Date(Date.now() - msAgo + 5.5 * 3600_000).toISOString().slice(0, 19)}+05:30`

/** Requests live in localStorage, so find-my-seat in one tab and the volunteer queue in another see the same list. */
async function mockHelpList(eid: string): Promise<HelpRequest[]> {
  const st = helpStore()
  if (!st[eid]) {
    // the demo lawn starts with two requests already in, as if the night were under way
    const seed = mockCustomVenue ? [] : (await loadJson<HelpQueue>('help_queue.json')).requests
    st[eid] = seed.map((r, i) => ({ ...r, createdAt: istIso((7 - i * 3) * 60_000), updatedAt: r.updatedAt ? istIso(2 * 60_000) : null }))
    saveHelp(st)
  }
  return st[eid]
}

async function mockHelpRequest(eid: string, guestId: string, kind: HelpKind, note: string): Promise<HelpRequest> {
  const v = await mockState()
  const g = v.event.guests.find((x) => x.id === guestId && x.rsvp === 'yes')
  if (!g) throw new ApiError(400, 'Guest not found')
  const list = await mockHelpList(eid)
  const open = list.find((r) => r.guestId === guestId && r.status !== 'done')
  await sleep(500)
  if (open) return open
  const tid = v.plan?.assignment[guestId]
  const t = v.event.venue.tables.find((x) => x.id === tid)
  const now = istIso()
  const req: HelpRequest = {
    id: `${now.slice(11, 19).replace(/:/g, '')}${Math.floor(Math.random() * 65536).toString(16).padStart(4, '0')}`,
    guestId, name: g.name, relation: g.relation, needs: g.needs, kind, label: HELP_LABEL[kind], note: note.slice(0, 140),
    table: t ? { id: t.id, label: t.label, x: t.x, y: t.y } : null, status: 'open', createdAt: now, updatedAt: null, by: null,
  }
  const st = helpStore()
  st[eid] = [...(st[eid] ?? list), req]
  saveHelp(st)
  return req
}

async function mockHelpQueue(eid: string): Promise<HelpQueue> {
  const v = await mockState()
  const order: Record<HelpStatus, number> = { open: 0, on_the_way: 1, done: 2 }
  const requests = [...(await mockHelpList(eid))].sort((a, b) => order[a.status] - order[b.status] || a.id.localeCompare(b.id))
  const tables = new Map(v.event.venue.tables.map((t) => [t.id, t]))
  const expected = v.event.guests
    .filter((g) => g.rsvp === 'yes' && g.needs.some((n) => n === 'wheelchair' || n === 'walker'))
    .map((g) => {
      const t = tables.get(v.plan?.assignment[g.id] ?? '')
      return { guestId: g.id, name: g.name, relation: g.relation, needs: g.needs.filter((n) => ['wheelchair', 'walker', 'hearing'].includes(n)).sort(),
        table: t ? { id: t.id, label: t.label } : null }
    })
    .sort((a, b) => (a.table?.label ?? '999').padStart(3, '0').localeCompare((b.table?.label ?? '999').padStart(3, '0')))
  const counts = { open: 0, on_the_way: 0, done: 0 }
  for (const r of requests) counts[r.status]++
  return { requests, expected, counts }
}

async function mockHelpUpdate(eid: string, rid: string, status: HelpStatus, by: string): Promise<HelpRequest> {
  await mockHelpList(eid)
  const st = helpStore()
  const r = st[eid]?.find((x) => x.id === rid)
  if (!r) throw new ApiError(400, 'No such request')
  Object.assign(r, { status, by: (by || r.by || '').slice(0, 40), updatedAt: istIso() })
  saveHelp(st)
  await sleep(250)
  return r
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
  // full names first ("Kamla Devi Sharma" picked from the options), then single words from what's left
  const hits: string[] = []
  const names: string[] = []
  let rest = lower
  for (const g of [...view.event.guests].filter((x) => x.rsvp === 'yes').sort((a, b) => b.name.length - a.name.length)) {
    const full = g.name.toLowerCase()
    if (full.split(/\s+/).length > 1 && rest.includes(full)) { hits.push(g.id); names.push(g.name); rest = rest.replace(full, ' ') }
  }
  const tokens = rest.split(/[^a-z']+/).filter((t) => t.length >= 3)
  const stop = new Set(['the', 'and', 'keep', 'with', 'near', 'far', 'from', 'away', 'apart', 'sit', 'together', 'should',
    'not', 'must', 'want', 'wants', 'table', 'next', 'they', 'their', 'family', 'uncle', 'aunty', 'aunt', 'ji', 'two',
    'please', 'brothers', 'sisters', 'all', 'each', 'other', 'same', 'seat', 'seated', 'close', 'closer', 'mrs', 'shri', 'baby'])
  for (const t of tokens) {
    if (stop.has(t)) continue
    const all = view.event.guests.filter((x) => x.rsvp === 'yes' && x.name.toLowerCase().split(/[\s']+/).includes(t) && !hits.includes(x.id))
    // a first name several guests share: ask which one, like the live parser does (surnames name a family, so they don't count)
    const firsts = all.filter((x) => x.name.toLowerCase().split(/[\s']+/)[0] === t)
    if (firsts.length > 1 && new Set(firsts.map((x) => x.household)).size > 1) {
      const word = t[0].toUpperCase() + t.slice(1)
      return {
        rule: null,
        interpretation: `There are ${firsts.length} guests called ${word}. Which one?`,
        unresolved: [],
        options: firsts.slice(0, 6).map((x) => ({ label: `${x.name} (${x.relation})`, text: text.replace(new RegExp(`\\b${t}\\b`, 'i'), x.name) })),
      }
    }
    const g = all[0]
    if (g) { hits.push(g.id); names.push(g.name) }
  }
  const id = rid(view.event.rules)
  const hard = /must|never|definitely|strictly|at all costs/.test(lower)
  if (/apart|away from|separate|not .*(with|near|next)|far from|fight|feud|don't|dont/.test(lower) && hits.length >= 2) {
    return {
      rule: { id, type: 'apart', a: [hits[0]], b: [hits[1]], minMeters: 12, hard: true, text: text.trim() },
      interpretation: `Keep ${names[0]}'s family and ${names[1]}'s family at least 12 m apart (hard rule).`,
      unresolved: [],
      affects: { a: [names[0]], b: [names[1]], note: 'Their whole families move with them.' },
    }
  }
  const feat = FEATURE_WORDS.find(([re]) => re.test(lower))
  if (/near|close to|next to|by the/.test(lower) && feat && hits.length >= 1) {
    return {
      rule: { id, type: 'near', who: hits, feature: feat[1], hard, text: text.trim() },
      interpretation: `Seat ${names.join(', ')} close to the ${feat[1]}${hard ? ' (hard)' : ' (a wish, not a must)'}.`,
      unresolved: [],
      affects: { who: names },
    }
  }
  if (hits.length >= 2) {
    return {
      rule: { id, type: 'together', who: hits, hard, text: text.trim() },
      interpretation: `Try to seat ${names.join(', ')} at the same table.`,
      unresolved: [],
      affects: { who: names },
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
  if (plan && /re-?seat|reshuffle|redo the (plan|seating)|seat (everyone|them) again/.test(m)) {
    const { jobId } = await api.solve(view.event.id, { mode: 'repair' })
    return {
      reply: 'Re-seating with as few moves as I can. Families stay together, and Dadi keeps her warm spot.',
      actions: [{ type: 'solve', detail: 'Started a minimal-move re-seat' }],
      jobId,
    }
  }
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
      mockRescore(mockView)
      mockPlan0 = clone(mockView.plan)
      mockView.plan = null   // a brand-new wedding starts unseated
      mockWatch = { enabled: false, schedule: null, alertsTo: null, alertsNote: null, log: [] }
      mockCustomVenue = false
      mockPlans = []
      mockPlanConditions.clear()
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

  async solve(id: string, body: { mode: 'fresh' } | { mode: 'repair'; change?: Scenario | ScenarioChange; changes?: InboxChange[] }): Promise<{ jobId: string }> {
    if (MOCK) {
      const v = await mockState()
      if (body.mode === 'repair' && body.changes?.length) {
        if (!v.plan) throw new ApiError(400, 'Seat everyone first, then apply changes')
        const changes = clone(body.changes)
        return { jobId: mockStartJob('repair', () => {
          const prev = v.plan!
          const { summary, newly } = mockApplyInbox(v, changes)
          v.plan = { ...v.plan!, version: prev.version + 1, mode: 'repair', changeSummary: summary, moves: [], newlySeated: newly,
            eventVersion: v.event.version, solveMs: 2140, status: 'OPTIMAL', gapPct: 0, createdAt: new Date().toISOString() }
          mockRescore(v)
        }) }
      }
      if (body.mode === 'repair' && body.change && 'id' in body.change && body.change.id === 'late-guptas') {
        if (!mockAfterGuptas) mockAfterGuptas = await loadJson<EventView>('event_after_guptas.json')
        const after = clone(mockAfterGuptas)
        return { jobId: mockStartJob('repair', () => {
          after.event.rules = v.event.rules
          after.event.policies = v.event.policies
          // the lawn stays as it is now (heaters moved, forecast hour chosen...)
          after.event.venue = v.event.venue
          after.event.weather = v.event.weather
          after.derived = v.derived
          after.event.version = v.event.version + 1
          if (after.plan) { after.plan.version = (v.plan?.version ?? 1) + 1; after.plan.eventVersion = after.event.version }
          after.scenarios = v.scenarios.filter((s) => s.id !== 'late-guptas')
          mockView = after
          mockRescore(after)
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
      if (body.mode === 'repair' && v.plan) {
        return { jobId: mockStartJob('repair', () => {
          const prev = v.plan!
          const plan: Plan = { ...prev, assignment: { ...prev.assignment }, unitOfGuest: { ...prev.unitOfGuest }, evaluation: clone(prev.evaluation) }
          v.plan = plan
          const unseated = v.event.guests.filter((g) => g.rsvp === 'yes' && !plan.assignment[g.id])
          const byHH = new Map<string, string[]>()
          for (const g of unseated) byHH.set(g.household, [...(byHH.get(g.household) ?? []), g.id])
          const newly = mockSeatGroups(v, [...byHH.entries()].map(([household, ids]) => ({ household, ids })))
          const { moves } = mockWarmSwaps(v)
          for (const mv of moves) plan.assignment[mv.guest] = mv.to
          Object.assign(plan, {
            version: prev.version + 1, mode: 'repair', status: 'OPTIMAL', gapPct: 0, eventVersion: v.event.version, solveMs: 1650,
            moves, newlySeated: newly, createdAt: new Date().toISOString(),
            changeSummary: newly.length ? `Seated ${newly.length} guest${newly.length === 1 ? '' : 's'} who weren't in plan v${prev.version}` : 'Re-seated for the venue as it is now',
          })
          mockRescore(v)
        }) }
      }
      if (mockCustomVenue) {
        return { jobId: mockStartJob('fresh', () => {
          const prev = v.plan?.version ?? 0
          const plan = mockGreedySeat(v)
          plan.version = prev + 1
        }) }
      }
      return { jobId: mockStartJob('fresh', () => {
        if (!v.plan && mockPlan0) {
          v.plan = { ...clone(mockPlan0), version: 1, eventVersion: v.event.version, createdAt: new Date().toISOString() }
        } else if (v.plan) {
          v.plan = { ...v.plan, version: v.plan.version + 1, mode: 'fresh', changeSummary: null, moves: [], newlySeated: [],
            eventVersion: v.event.version, createdAt: new Date().toISOString(), assignment: { ...v.plan.assignment }, evaluation: clone(v.plan.evaluation) }
        }
        // the venue may have changed (new heaters, colder hour): move families with elders or babies somewhere cozy
        if (v.plan) {
          for (const mv of mockWarmSwaps(v).moves) v.plan.assignment[mv.guest] = mv.to
          mockRescore(v)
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
      recordPlan()
      v.plan = { ...v.plan!, assignment: clone(assignment), mode: 'manual', status: 'MANUAL', version: v.plan!.version + 1, moves: [], newlySeated: [], changeSummary: 'Saved by hand' }
      recordPlan()
      return clone(v.plan)
    }
    return http('PUT', `/events/${encodeURIComponent(id)}/plan`, { assignment })
  },

  /** Amazon Polly reads the guest's table aloud. Mock mode returns null (the page falls back to the browser voice). */
  async say(id: string, guestId: string, lang: 'hi' | 'en'): Promise<{ text: string; audio: string } | null> {
    if (MOCK) return null
    return http('POST', `/events/${encodeURIComponent(id)}/say`, { guestId, lang })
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
      if (!out.matches.length) {
        const out_ = event.guests.filter((g) => g.rsvp !== 'yes' && g.name.toLowerCase().includes(needle)).slice(0, 3)
        if (out_.length) out.notComing = out_.map((g) => ({ name: g.name, relation: g.relation }))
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

  // --- Venue from a photo ---------------------------------------------------

  /** Amazon Nova reads a tent-house layout sketch or photo into a venue (tables, stage, heaters, gates...). */
  async aiVenue(body: { image: { format: string; data: string }; name?: string; widthM?: number; heightM?: number }): Promise<VenueFromPhoto> {
    if (MOCK) return mockAiVenue(body)
    return http('POST', '/ai/venue', body)
  },

  /** A new wedding on that venue, with the demo guest list. `place` is geocoded for Night Watch. */
  async createFromPhoto(body: { venue: Venue; name?: string; place?: string; date?: string }): Promise<{ id: string }> {
    if (MOCK) return mockCreateFromPhoto(body)
    return http('POST', '/events', { fromPhoto: true, ...body })
  },

  // --- Escort help on the night ----------------------------------------------

  async helpRequest(id: string, guestId: string, kind: HelpKind, note = ''): Promise<HelpRequest> {
    if (MOCK) return mockHelpRequest(id, guestId, kind, note)
    return http('POST', `/events/${encodeURIComponent(id)}/help`, note ? { guestId, kind, note } : { guestId, kind })
  },

  async helpQueue(id: string): Promise<HelpQueue> {
    if (MOCK) return mockHelpQueue(id)
    return http('GET', `/events/${encodeURIComponent(id)}/help`)
  },

  async helpUpdate(id: string, requestId: string, status: HelpStatus, by?: string): Promise<HelpRequest> {
    if (MOCK) return mockHelpUpdate(id, requestId, status, by ?? '')
    return http('POST', `/events/${encodeURIComponent(id)}/help/${encodeURIComponent(requestId)}`, by ? { status, by } : { status })
  },

  // --- Heater planner --------------------------------------------------------

  /** Try 0..max heaters for the coldest hour, seating everyone each time; returns every option and the cheapest good one. */
  /** Size heaters for the coldest hour, minus a safety margin (°C) because forecasts move in the days before. */
  async heatersPlan(id: string, pricePerHeater: number, maxHeaters?: number, marginC?: number): Promise<HeaterPlan> {
    if (MOCK) return mockHeatersPlan(pricePerHeater, maxHeaters, marginC)
    return http('POST', `/events/${encodeURIComponent(id)}/heaters/plan`, {
      pricePerHeater, ...(maxHeaters ? { maxHeaters } : {}), ...(marginC != null ? { marginC } : {}),
    })
  },

  /** Put exactly these patio heaters on the lawn (angithis stay). The plan goes stale until it is re-seated. */
  async heatersApply(id: string, positions: { x: number; y: number }[]): Promise<EventView> {
    if (MOCK) {
      const v = await mockState()
      await sleep(500)
      v.event.venue = withHeaters(v.event.venue, positions)
      v.derived = deriveClimate(v.event.venue)
      v.event.version += 1
      return mockOut(v)
    }
    return http('POST', `/events/${encodeURIComponent(id)}/heaters/apply`, { positions })
  },

  // --- RSVP inbox ------------------------------------------------------------

  /** Amazon Nova reads pasted WhatsApp messages or a screenshot and proposes seating changes. */
  async inbox(id: string, input: { text?: string; image?: { format: string; data: string } }): Promise<InboxResult> {
    if (MOCK) {
      if (!input.text?.trim() && !input.image) throw new ApiError(400, 'Paste some messages or add a screenshot')
      await sleep(2400)
      return loadJson<InboxResult>('inbox.json')
    }
    return http('POST', `/events/${encodeURIComponent(id)}/inbox`, input)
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
  /** One check for a night hour. With `whatIf` it is a labelled drill: it re-seats for real, and plan history can undo it. */
  async watchCheck(id: string, hour?: number, whatIf?: WhatIf): Promise<WatchCheck> {
    if (MOCK) return mockWatchCheck(hour ?? 23, whatIf)
    return http('POST', `/events/${encodeURIComponent(id)}/watch/check`, { ...(hour == null ? {} : { hour }), ...(whatIf ? { whatIf } : {}) })
  },

  // --- Plan history / undo ------------------------------------------------------

  async plans(id: string): Promise<{ plans: PlanSummary[] }> {
    if (MOCK) return mockPlanList()
    return http('GET', `/events/${encodeURIComponent(id)}/plans`)
  },

  /** A new plan version with that version's seats, re-scored for the current guest list. */
  async restorePlan(id: string, version: number): Promise<EventView> {
    if (MOCK) return mockRestore(version)
    return http('POST', `/events/${encodeURIComponent(id)}/plans/${version}/restore`)
  },
}

const OFFLINE_TEXT = "Can't reach Baithak's servers right now. Check the internet connection and try again."

/** Words a host can act on, not "TypeError: Failed to fetch". */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status >= 500) return "Baithak's servers hit a snag. Give it a few seconds and try again."
    if (e.status === 429) return 'Lots of people at once. Wait a moment and try again.'
    return e.message
  }
  if (e instanceof TypeError && /fetch|network|load failed/i.test(e.message)) return OFFLINE_TEXT
  if (e instanceof Error) return e.message
  return String(e)
}

/** A link to a wedding that doesn't exist (bad id, deleted, or not an event URL at all). */
export function isNotFound(e: unknown): boolean {
  return e instanceof ApiError && (e.status === 404 || /no such event|no route/i.test(e.message))
}

/** True for the "can't reach the server" message, so pages can offer the offline demo. */
export function isOffline(text: string | null | undefined): boolean {
  return text === OFFLINE_TEXT
}
