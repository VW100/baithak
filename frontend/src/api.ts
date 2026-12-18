import type {
  AiRuleResult, AskResult, Conditions, EventDoc, EventView, Evaluation, Guest, HeaterOption, HeaterPlan, InboxChange, InboxResult,
  JobStatus, Plan, Rule, Scenario, ScenarioChange, SeatLookup, StepStatus, WatchCheck, WatchImpact, WatchLogEntry, WatchState, WeatherView,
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
    .filter(([, mem]) => mem.some((id) => isColdVulnerable(gm.get(id)!)) && m[plan.assignment[mem[0]]]?.feelsC < COZY_C)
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

/** The offline stand-in for the minimal-move repair: swap each affected family somewhere still cozy. */
function mockFinishWatch(v: EventView, impact: WatchImpact[], summary: string, drop: number, when: string) {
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
    v.plan.narrative = `It will feel ${drop.toFixed(1)}°C colder by ${when}, so ${story}. ${warm ? `${warm.value === warm.total ? `All ${warm.total}` : `${warm.value} of ${warm.total}`} elders and infants stay at cozy tables, and everyone` : 'Everyone'} else keeps their seat.`
  }
}

// --- Heater planner + RSVP inbox (mock) ------------------------------------------------

const samePositions = (a: { x: number; y: number }[], b: { x: number; y: number }[]) =>
  a.length === b.length && a.every((p) => b.some((q) => Math.abs(p.x - q.x) < 0.01 && Math.abs(p.y - q.y) < 0.01))

let mockHeaterPlan: HeaterPlan | null = null

async function mockHeatersPlan(price: number, maxHeaters?: number): Promise<HeaterPlan> {
  const v = await mockState()
  if (!mockHeaterPlan) mockHeaterPlan = await loadJson<HeaterPlan>('heaters_plan.json')
  const hp = clone(mockHeaterPlan)
  await sleep(2600)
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
  const newly: string[] = []
  if (plan) {
    const m = v.derived.tableMetrics
    const used: Record<string, number> = {}
    for (const t of Object.values(plan.assignment)) used[t] = (used[t] || 0) + 1
    const free = (t: { id: string; seats: number }) => t.seats - (used[t.id] || 0)
    for (const a of added) {
      const people = a.ids.map((id) => ev.guests.find((g) => g.id === id)!)
      const vul = people.some(isColdVulnerable)
      const air = people.some((g) => g.needs.includes('smoke_sensitive'))
      const wheel = people.some((g) => g.needs.includes('wheelchair'))
      const famTable = ev.guests.filter((g) => g.household === a.household && g.rsvp === 'yes' && plan.assignment[g.id]).map((g) => plan.assignment[g.id])[0]
      const home = ev.venue.tables.find((t) => t.id === famTable)
      const fits = ev.venue.tables.filter((t) => free(t) >= people.length && (!wheel || t.wheelchairSlots > 0) && (!air || m[t.id].smoke < SMOKE_LIMIT))
      const score = (t: { id: string; x: number; y: number }) => (t.id === famTable ? 1000 : 0) + (vul && m[t.id].feelsC >= COZY_C ? 100 : 0)
        - (home ? Math.hypot(t.x - home.x, t.y - home.y) : 0) + m[t.id].feelsC / 10
      const pick = fits.sort((x, y) => score(y) - score(x))[0]
      if (!pick) continue
      const unit = ev.guests.find((g) => g.household === a.household && plan.unitOfGuest[g.id])
      for (const id of a.ids) {
        plan.assignment[id] = pick.id
        used[pick.id] = (used[pick.id] || 0) + 1
        plan.unitOfGuest[id] = (unit && plan.unitOfGuest[unit.id]) || `U-${a.household}`
        newly.push(id)
      }
    }
  }
  return { summary: parts.join('; '), newly }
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

  // --- Heater planner --------------------------------------------------------

  /** Try 0..max heaters for the coldest hour, seating everyone each time; returns every option and the cheapest good one. */
  async heatersPlan(id: string, pricePerHeater: number, maxHeaters?: number): Promise<HeaterPlan> {
    if (MOCK) return mockHeatersPlan(pricePerHeater, maxHeaters)
    return http('POST', `/events/${encodeURIComponent(id)}/heaters/plan`, maxHeaters ? { pricePerHeater, maxHeaters } : { pricePerHeater })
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
