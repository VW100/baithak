import type {
  AiRuleResult, AskResult, EventDoc, EventView, Evaluation, JobStatus, Plan, Rule, Scenario, ScenarioChange,
  SeatLookup, StepStatus,
} from './types'
import { PIPELINE_STEPS } from './types'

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
      await sleep(400)
      return { id: mockView.event.id }
    }
    return http('POST', '/events', { sample: true })
  },

  async getEvent(id: string): Promise<EventView> {
    if (MOCK) return clone(await mockState())
    return http('GET', `/events/${encodeURIComponent(id)}`)
  },

  async updateEvent(id: string, patch: Partial<Pick<EventDoc, 'name' | 'guests' | 'households' | 'rules' | 'policies'>>): Promise<EventView> {
    if (MOCK) {
      const v = await mockState()
      Object.assign(v.event, clone(patch))
      v.event.version += 1
      await sleep(250)
      return clone(v)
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
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message
  if (e instanceof Error) return e.message
  return String(e)
}
