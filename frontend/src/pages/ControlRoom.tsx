import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Conditions, EventView, HelpQueue, JobStatus, WatchCheck } from '../types'
import { api, errorText, isNotFound, isOffline, MOCK } from '../api'
import NotFoundWedding from '../components/NotFoundWedding'
import { absoluteUrl, navigate } from '../lib/router'
import { deriveClimate, SMOKE_LIMIT } from '../lib/climate'
import { conditionsOf, impactAt, isColdVulnerable, metricsAt, watchWouldAct } from '../lib/impact'
import { dayLabel, fmtKmh, fmtVis, hourLabel, logTime, scheduleText } from '../lib/weather'
import { heatColor } from '../lib/colors'
import { fmtInt } from '../lib/format'
import { prefersReducedMotion } from '../lib/motion'
import { useTitle } from '../lib/title'
import Logo from '../components/Logo'
import VenueMap from '../components/VenueMap'
import PipelineStepper from '../components/PipelineStepper'
import DiffBanner from '../components/DiffBanner'

const EMPTY = new Set<string>()
const STEP_MS = 1600
const TWEEN_MS = 900

interface Shown { ambientC: number; fromDeg: number; kmh: number }

const lerp = (a: number, b: number, k: number) => a + (b - a) * k
function lerpAngle(a: number, b: number, k: number) {
  const d = ((b - a + 540) % 360) - 180
  return (a + d * k + 360) % 360
}
const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2)

function scoreWord(s: number) {
  if (s >= 95) return 'Shaandaar'
  if (s >= 88) return 'Bahut badhiya'
  if (s >= 75) return 'Theek-thaak'
  return 'Needs work'
}

function useIstClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(t) }, [])
  const parts = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' }).formatToParts(now)
  const get = (k: string) => parts.find((p) => p.type === k)?.value ?? ''
  return { h: get('hour'), m: get('minute'), ap: get('dayPeriod').toLowerCase(), now }
}

const minsSince = (iso: string, now: Date) => Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60000))

export default function ControlRoom({ id }: { id: string }) {
  const [view, setView] = useState<EventView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  const [queue, setQueue] = useState<HelpQueue | null>(null)
  const [idx, setIdx] = useState<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [shown, setShown] = useState<Shown | null>(null)
  const [job, setJob] = useState<{ label: string; status: JobStatus | null } | null>(null)
  const [jobErr, setJobErr] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<WatchCheck | null>(null)
  const [anim, setAnim] = useState<{ pulse: Set<string>; moved: Set<string> }>({ pulse: EMPTY, moved: EMPTY })
  const [showDiff, setShowDiff] = useState(false)
  const [full, setFull] = useState(false)
  const clock = useIstClock()
  const viewRef = useRef<EventView | null>(null)
  viewRef.current = view
  const shownRef = useRef<Shown | null>(null)
  shownRef.current = shown
  const alive = useRef(true)
  const animTimer = useRef<number | undefined>(undefined)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useTitle(view ? `Control room · ${view.event.name}` : 'Control room · Baithak')

  // ---- data: the wedding (every 10 s) and the escort queue (every 8 s)
  const load = useCallback(() => api.getEvent(id).then((v) => {
    if (!alive.current) return
    const cur = viewRef.current
    // only swap when something changed, so the map doesn't flicker
    if (!cur || cur.event.version !== v.event.version || cur.plan?.version !== v.plan?.version || (cur.watch?.log?.length ?? 0) !== (v.watch?.log?.length ?? 0)
      || cur.watch?.enabled !== v.watch?.enabled) setView(v)
    setErr(null)
  }).catch((e) => { if (alive.current) { setMissing(isNotFound(e)); setErr(errorText(e)) } }), [id])
  const jobRef = useRef(job)
  jobRef.current = job
  useEffect(() => {
    load()
    const t = window.setInterval(() => { if (!jobRef.current) load() }, 10000)
    return () => window.clearInterval(t)
  }, [load])
  useEffect(() => {
    const tick = () => api.helpQueue(id).then((q) => alive.current && setQueue(q)).catch(() => { /* keep the last one */ })
    tick()
    const t = window.setInterval(tick, 8000)
    return () => window.clearInterval(t)
  }, [id])

  const hours = useMemo(() => view?.event.weather?.hours ?? [], [view?.event.weather?.hours])
  const planned: Conditions | undefined = view?.event.weather?.planned
  const w = view?.event.weather
  useEffect(() => {
    if (idx != null || !hours.length) return
    const i = hours.findIndex((h) => h.hour === planned?.hour)
    setIdx(i >= 0 ? i : 0)
  }, [hours, planned?.hour, idx])
  const target = idx != null ? hours[idx] : undefined
  const targetCond = useMemo(() => (target ? conditionsOf(target) : planned), [target, planned])

  // ---- play the night: one hour every 1.6 s
  useEffect(() => {
    if (!playing || !hours.length) return
    const t = window.setInterval(() => {
      setIdx((i) => {
        const n = (i ?? 0) + 1
        if (n >= hours.length) { setPlaying(false); return i }
        return n
      })
    }, STEP_MS)
    return () => window.clearInterval(t)
  }, [playing, hours.length])
  const picked = useRef(false)   // did the host choose an hour, or is it just where the page opened?
  function togglePlay() {
    if (!playing && (!picked.current || (idx != null && idx >= hours.length - 1))) setIdx(0)
    picked.current = true
    setPlaying(!playing)
  }

  // ---- tween the heat-map and the smoke to the chosen hour
  useEffect(() => {
    if (!targetCond) return
    const to: Shown = { ambientC: targetCond.ambientC, fromDeg: targetCond.wind.fromDeg, kmh: targetCond.wind.kmh }
    const from = shownRef.current
    if (!from || prefersReducedMotion()) { setShown(to); return }
    let raf = 0
    let last = 0
    const start = performance.now()
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / TWEEN_MS)
      if (t - last > 50 || k === 1) {
        last = t
        const e = ease(k)
        setShown({ ambientC: lerp(from.ambientC, to.ambientC, e), fromDeg: lerpAngle(from.fromDeg, to.fromDeg, e), kmh: lerp(from.kmh, to.kmh, e) })
      }
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [targetCond])

  // the map as it would feel at the shown hour
  const hourView = useMemo<EventView | null>(() => {
    if (!view || !shown) return view
    const venue = { ...view.event.venue, ambientC: Math.round(shown.ambientC * 10) / 10,
      wind: { fromDeg: shown.fromDeg, kmh: shown.kmh, label: targetCond?.wind.label ?? '' } }
    return {
      ...view,
      event: { ...view.event, venue, weather: view.event.weather && targetCond ? { ...view.event.weather, planned: targetCond } : view.event.weather },
      derived: deriveClimate(venue),
    }
  }, [view, shown, targetCond])

  const impact = useMemo(() => (view && targetCond ? impactAt(view, targetCond) : []), [view, targetCond])
  const wouldAct = !!(planned && targetCond && watchWouldAct(planned, targetCond))
  const affectedTables = useMemo(() => new Set(impact.map((x) => x.table)), [impact])
  const pulse = useMemo(() => new Set([...affectedTables, ...anim.pulse]), [affectedTables, anim.pulse])
  const affectedPeople = impact.reduce((n, x) => n + x.guests.length, 0)

  // every hour of the night at a glance: where does trouble start?
  const ahead = useMemo(() => (view?.plan ? hours.map((h) => ({ h, hits: impactAt(view, conditionsOf(h)) })) : []), [view, hours])
  const firstTrouble = ahead.find((a) => a.hits.length > 0)

  // coldest tables at the shown hour: who gets the next round of chai
  const chai = useMemo(() => {
    if (!view?.plan || !targetCond) return []
    const m = metricsAt(view, targetCond)
    const byTable = new Map<string, { guests: number; vul: number }>()
    const gm = new Map(view.event.guests.map((g) => [g.id, g]))
    for (const [gid, t] of Object.entries(view.plan.assignment)) {
      const g = gm.get(gid)
      if (!g || g.rsvp !== 'yes') continue
      const r = byTable.get(t) ?? { guests: 0, vul: 0 }
      r.guests++; if (isColdVulnerable(g)) r.vul++
      byTable.set(t, r)
    }
    const label = new Map(view.event.venue.tables.map((t) => [t.id, t.label]))
    return [...byTable.entries()].map(([t, r]) => ({ t, label: label.get(t) ?? t, feels: m[t]?.feelsC ?? 0, ...r }))
      .sort((a, b) => a.feels - b.feels).slice(0, 6)
  }, [view, targetCond])

  // ---- run the real Night Watch check for the shown hour
  async function runWatch() {
    if (!target) return
    setChecking(true); setResult(null); setJobErr(null); setPlaying(false)
    try {
      const res = await api.watchCheck(id, target.hour)
      setResult(res)
      if (res.changed && res.jobId) await follow(res.jobId)
      else await load()
    } catch (e) { setJobErr(errorText(e)) } finally { setChecking(false) }
  }
  async function follow(jobId: string) {
    const prev = viewRef.current
    setJob({ label: 'Night Watch is re-seating', status: null })
    try { const mid = await api.getEvent(id); if (alive.current) setView(mid) } catch { /* the job still runs */ }
    for (;;) {
      await new Promise((r) => setTimeout(r, 800))
      if (!alive.current) return
      const st = await api.job(jobId)
      setJob({ label: 'Night Watch is re-seating', status: st })
      if (st.status === 'SUCCEEDED') {
        const next = await api.getEvent(id)
        if (!alive.current) return
        const np = next.plan
        if (np && np.version !== prev?.plan?.version) {
          const p = new Set<string>()
          np.moves.forEach((m) => { p.add(m.from); p.add(m.to) })
          setAnim({ pulse: p, moved: new Set(np.moves.map((m) => m.guest)) })
          window.clearTimeout(animTimer.current)
          animTimer.current = window.setTimeout(() => setAnim({ pulse: EMPTY, moved: EMPTY }), 7000)
          setShowDiff(np.mode === 'repair')
        }
        setView(next)
        window.setTimeout(() => alive.current && setJob(null), 2200)
        return
      }
      if (st.status === 'FAILED') {
        setJobErr(st.error || st.conflicts?.[0]?.text || 'The re-seat stopped.')
        window.setTimeout(() => alive.current && setJob(null), 1500)
        return
      }
    }
  }

  // ---- fullscreen for the TV
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])
  function toggleFull() {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void document.documentElement.requestFullscreen?.().catch(() => { /* not allowed here */ })
  }

  // keyboard: space plays, arrows scrub
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === ' ' && hours.length) { e.preventDefault(); togglePlay() }
      if (e.key === 'ArrowRight' && hours.length) { picked.current = true; setPlaying(false); setIdx((i) => Math.min(hours.length - 1, (i ?? 0) + 1)) }
      if (e.key === 'ArrowLeft' && hours.length) { picked.current = true; setPlaying(false); setIdx((i) => Math.max(0, (i ?? 0) - 1)) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  // scrubbing by dragging across the hours
  const track = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  function scrubTo(clientX: number) {
    const r = track.current?.getBoundingClientRect()
    if (!r || !hours.length) return
    const i = Math.max(0, Math.min(hours.length - 1, Math.floor(((clientX - r.left) / r.width) * hours.length)))
    picked.current = true
    setPlaying(false); setIdx(i)
  }

  if (missing && !view) return <NotFoundWedding />
  if (err && !view) {
    return (
      <div className="center-page">
        <Logo size={40} />
        <h2>The control room can't reach the wedding</h2>
        <p className="muted">{err}</p>
        <div className="row gap8"><button className="btn" onClick={load}>Try again</button><button className="btn btn-ghost" onClick={() => navigate(`/e/${id}`)}>Back to planner</button></div>
        {!MOCK && isOffline(err) && <a className="small" href="?mock=1#/">Or open the offline demo</a>}
      </div>
    )
  }
  if (!view || !hourView) return <div className="center-page"><div className="loader"><Logo size={44} /></div><p className="muted">Opening the control room…</p></div>

  const plan = view.plan
  const fog = w?.fog
  const vis = target?.visibilityM
  const shownFog = vis != null && vis < 1000
  const active = (queue?.requests ?? []).filter((r) => r.status !== 'done')
    .sort((a, b) => (a.status === b.status ? a.createdAt.localeCompare(b.createdAt) : a.status === 'open' ? -1 : 1))
  const log = [...(view.watch?.log ?? [])].reverse().slice(0, 3)
  const lo = hours.length ? Math.min(...hours.map((h) => h.feelsC)) : 0
  const hi = hours.length ? Math.max(...hours.map((h) => h.feelsC)) : 1
  const vs = plan?.vsHandMade
  const smokeNow = Object.values(hourView.derived.tableMetrics).filter((m) => m.smoke >= SMOKE_LIMIT).length

  return (
    <div className="cr">
      <header className="cr-head">
        <a className="brand" href={`#/e/${id}`} onClick={(e) => { e.preventDefault(); navigate(`/e/${id}`) }} aria-label="Back to the planner"><Logo size={30} /></a>
        <div className="cr-title">
          <div className="eyebrow">Control room{MOCK ? ' · offline demo' : ''}</div>
          <h1>{view.event.name}</h1>
        </div>
        <div className="cr-clock" aria-label={`Time in India ${clock.h}:${clock.m} ${clock.ap}`}>
          <b><span className="cr-now">now</span>{clock.h}<span className="cr-colon">:</span>{clock.m}<small>{clock.ap}</small></b>
          <span>{w?.date ? dayLabel(w.date) : view.event.subtitle} · {view.event.venue.name}</span>
        </div>
        <div className="cr-head-actions">
          <button className="btn btn-ghost btn-small" onClick={toggleFull} aria-pressed={full}>{full ? '⤡ Exit full screen' : '⛶ Full screen'}</button>
          <button className="btn btn-ghost btn-small" onClick={() => navigate(`/e/${id}`)}>← Planner</button>
        </div>
      </header>

      <aside className="cr-side cr-left">
        <section className={`cr-card${view.watch?.enabled ? ' is-on' : ''}`}>
          <div className="cr-card-head"><b>🌙 Night Watch</b><span className={`pill tiny ${view.watch?.enabled ? 'pill-good' : 'pill-grey'}`}>{view.watch?.enabled ? 'watching' : 'off'}</span></div>
          <div className="cr-sub">{view.watch?.enabled && view.watch.schedule ? `${scheduleText(view.watch.schedule)} · EventBridge Scheduler` : 'Turn it on in the planner\'s Night watch tab to check every hour.'}</div>
          {log.length > 0 ? (
            <ul className="cr-log">
              {log.map((e, i) => (
                <li key={i} className={e.changed ? 'is-changed' : undefined}>
                  <span className="cr-log-meta">{logTime(e.at)} · for {hourLabel(e.hour)}{e.source === 'what-if drill' && <span className="pill pill-drill tiny">DRILL</span>}{e.changed && <span className="pill pill-new tiny">re-seated</span>}</span>
                  <span className="cr-log-text">{e.text.replace(/^Drill \([^)]*\):\s*/, '')}</span>
                </li>
              ))}
            </ul>
          ) : <div className="cr-sub muted">No checks yet tonight.</div>}
        </section>

        <section className={`cr-card${queue?.counts.open ? ' is-hot' : ''}`}>
          <div className="cr-card-head"><b>🙏 Escorts at the gate</b><a className="btn-link" href={absoluteUrl(`/e/${id}/ushers`)} target="_blank" rel="noreferrer">Open queue ↗</a></div>
          <div className="cr-counts">
            <span><b className={queue?.counts.open ? 'is-hot' : undefined}>{queue?.counts.open ?? '–'}</b>waiting</span>
            <span><b>{queue?.counts.on_the_way ?? '–'}</b>on the way</span>
            <span><b>{queue?.counts.done ?? '–'}</b>done</span>
          </div>
          {active.length > 0 ? (
            <ul className="cr-esc">
              {active.slice(0, 3).map((r) => (
                <li key={r.id} className={r.status === 'open' ? 'is-open' : undefined}>
                  <span className="cr-esc-who"><b>{r.name}</b><span>{r.label}{r.table ? ` · T${r.table.label}` : ''}</span></span>
                  <span className={`cr-esc-st${r.status === 'open' && minsSince(r.createdAt, clock.now) >= 5 ? ' is-long' : ''}`}>
                    {r.status === 'open' ? `waiting ${minsSince(r.createdAt, clock.now)} min` : `${r.by || 'someone'} on the way`}
                  </span>
                </li>
              ))}
            </ul>
          ) : <div className="cr-sub muted">Nobody waiting right now.</div>}
        </section>

        <section className="cr-card">
          <div className="cr-card-head"><b>☕ Next chai round</b><span className="muted small">coldest first · {target ? hourLabel(target.hour) : ''}</span></div>
          {chai.length ? (
            <ul className="cr-chai">
              {chai.map((c) => (
                <li key={c.t}><span className="cr-tno">T{c.label}</span><span style={{ color: heatColor(c.feels) }}>{c.feels.toFixed(1)}°C</span><span className="muted">{c.vul ? `${c.vul} elders & babies` : `${c.guests} guests`}</span></li>
              ))}
            </ul>
          ) : <div className="cr-sub muted">Seat everyone to plan the rounds.</div>}
        </section>

        <section className={`cr-card${fog || shownFog ? ' is-fog' : ''}`}>
          <div className="cr-card-head"><b>🌫 Fog</b>{fog && <span className="pill tiny pill-blue">from {hourLabel(fog.hour)}</span>}</div>
          <div className="cr-sub">{fog ? fog.text : 'No fog expected while guests are here.'}</div>
          {shownFog && target && (
            <div className="cr-sub cr-fog-now">
              {w && target.hour > w.endHour + 1 ? 'After guests leave: ' : 'At '}<b>{hourLabel(target.hour)}</b>, visibility {fmtVis(target.visibilityM)}
              {w && target.hour <= w.endHour + 1 ? '. Anyone driving home should leave early.' : '.'}
            </div>
          )}
        </section>
      </aside>

      <main className={`cr-map${showDiff ? ' has-diff' : ''}`}>
        <div className="cr-ticker" aria-live="polite">
          {targetCond && (
            <>
              <b>{hourLabel(targetCond.hour)}</b>
              <span>feels <b>{targetCond.ambientC.toFixed(1)}°C</b></span>
              <span>{targetCond.wind.label}{targetCond.wind.kmh >= 1 ? ` ${fmtKmh(targetCond.wind.kmh)}` : ''}</span>
              {vis != null && vis < 1000 ? <span className="cr-fog">fog {fmtVis(vis)}</span> : vis != null ? <span className="muted">visibility {fmtVis(vis)}</span> : null}
              {smokeNow > 0 && <span className="muted">smoke over {smokeNow} table{smokeNow === 1 ? '' : 's'}</span>}
            </>
          )}
        </div>
        {showDiff && plan && <DiffBanner view={view} onPickGuest={() => {}} onClose={() => setShowDiff(false)} />}
        <VenueMap view={hourView} selectedTable={null} onSelectTable={() => {}} highlightGuest={null}
          pulseTables={pulse} freshGuests={EMPTY} movedGuests={anim.moved} />
      </main>

      <aside className="cr-side cr-right">
        <section className={`cr-card cr-impact${impact.length ? ' is-hit' : ' is-ok'}`}>
          <div className="cr-card-head"><b>Who'd feel it at {targetCond ? hourLabel(targetCond.hour) : '…'}</b></div>
          {planned && <div className="cr-sub muted">against {planned.drill ? 'the drill' : 'the plan'}'s {hourLabel(planned.hour)} ({planned.ambientC}°C, {planned.wind.label})</div>}
          {!plan ? (
            <div className="cr-sub">Seat everyone first, then the control room can watch over them.</div>
          ) : impact.length ? (
            <>
              <div className={`cr-impact-big${wouldAct ? '' : ' is-near'}`}>{affectedPeople} guest{affectedPeople === 1 ? '' : 's'} at {impact.length} table{impact.length === 1 ? '' : 's'}{wouldAct ? '' : ' just under 17°C'}</div>
              <ul className="cr-hits">
                {impact.slice(0, 6).map((x) => (
                  <li key={`${x.kind}-${x.table}`}>
                    <span className="cr-hit-ico" aria-hidden="true">{x.kind === 'smoke' ? '🫁' : '🧣'}</span>
                    <span>
                      <b>Table {x.label}</b> {x.kind === 'smoke' ? 'in angithi smoke' : <>{x.before.toFixed(1)} → <span style={{ color: heatColor(x.after) }}>{x.after.toFixed(1)}°C</span></>}
                      <span className="cr-hit-who">{x.guests.map((g) => g.name).join(', ')}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {impact.length > 6 && <div className="cr-sub muted">and {impact.length - 6} more tables</div>}
              {wouldAct ? (
                <>
                  {!job && (
                    <button className="btn cr-run" disabled={checking} onClick={runWatch}>
                      {checking ? 'Checking…' : `Run Night Watch for ${hourLabel(targetCond!.hour)}`}
                    </button>
                  )}
                  <div className="cr-sub muted">Re-seats only the people affected. Undo from plan history.</div>
                </>
              ) : (
                <>
                  <div className="cr-sub">It's less than 2°C colder than the plan and the wind holds, so Night Watch won't move anyone for this: a shawl or the next chai round will do.</div>
                  {!job && <button className="btn btn-ghost btn-small" disabled={checking} onClick={runWatch}>{checking ? 'Checking…' : 'Check anyway'}</button>}
                </>
              )}
            </>
          ) : (
            <div className="cr-holds"><span>✓</span>Nobody vulnerable is affected at {targetCond ? hourLabel(targetCond.hour) : 'this hour'}. The plan holds.</div>
          )}
          {job && <PipelineStepper label={job.label} status={job.status} />}
          {result && !job && (
            <div className={`cr-result${result.changed ? ' is-changed' : ''}`}>{result.summary || result.text}</div>
          )}
          {jobErr && <div className="alert alert-bad small">{jobErr}</div>}
        </section>

        {ahead.length > 0 && (
          <section className="cr-card">
            <div className="cr-card-head"><b>🔭 The night ahead</b><span className="muted small">who'd feel each hour</span></div>
            <div className="cr-ahead" role="group" aria-label="Guests affected at each hour" style={{ gridTemplateColumns: `repeat(${ahead.length}, minmax(0, 1fr))` }}>
              {ahead.map(({ h, hits }, i) => {
                const n = hits.reduce((k, x) => k + x.guests.length, 0)
                return (
                  <button key={h.hour} className={`cr-ahead-h${n ? ' is-hit' : ''}${i === idx ? ' is-on' : ''}`} onClick={() => { picked.current = true; setPlaying(false); setIdx(i) }}
                    aria-label={`${hourLabel(h.hour)}: ${n ? `${n} guests affected` : 'nobody affected'}`}>
                    <span className="cr-ahead-dot">{n || '✓'}</span>
                    <span className="cr-ahead-t">{hourLabel(h.hour).replace(' ', '')}</span>
                  </button>
                )
              })}
            </div>
            <div className="cr-sub">
              {firstTrouble
                ? <>{ahead.indexOf(firstTrouble) > 0 ? `Holds until ${hourLabel(firstTrouble.h.hour - 1)}. ` : ''}From <b>{hourLabel(firstTrouble.h.hour)}</b>, {firstTrouble.hits.reduce((k, x) => k + x.guests.length, 0)} guest{firstTrouble.hits.reduce((k, x) => k + x.guests.length, 0) === 1 ? '' : 's'} at {firstTrouble.hits.map((x) => `T${x.label}`).join(', ')} would feel it.</>
                : 'The plan holds all night: nobody vulnerable gets cold or smoky at any hour.'}
            </div>
          </section>
        )}

        {plan && (
          <section className="cr-card cr-score">
            <div className="cr-score-top">
              <b className="cr-score-num">{plan.evaluation.score}</b>
              <div><div className="cr-score-word">{scoreWord(plan.evaluation.score)}</div><span className="muted small">plan v{plan.version} · {fmtInt(Object.keys(plan.assignment).length)} seated</span></div>
            </div>
            {vs ? (
              <>
                <div className="cr-vs-head">A hand-made chart would score <b>{vs.score}</b></div>
                <ul className="cr-vs">
                  <li className="cr-vs-cols" aria-hidden="true"><span /><span>by hand</span><span>Baithak</span></li>
                  {vs.rows.slice(0, 3).map((r) => <li key={r.key}><span>{r.label}</span><b className="vs-bad">{r.handMade}</b><b className="vs-good">{r.baithak}</b></li>)}
                </ul>
              </>
            ) : (
              <ul className="cr-vs">
                {plan.evaluation.cards.filter((c) => ['warm', 'feuds', 'wheelchair'].includes(c.key)).map((c) => (
                  <li key={c.key}><span>{c.label}</span><b className="vs-good">{c.value}/{c.total}</b></li>
                ))}
              </ul>
            )}
          </section>
        )}
      </aside>

      <footer className="cr-timeline">
        {hours.length > 0 ? (
          <>
            <button className="cr-play" onClick={togglePlay} aria-label={playing ? 'Pause the night' : 'Play the night'} aria-pressed={playing}>
              {playing ? <span className="cr-pause" aria-hidden="true"><i /><i /></span> : <span className="cr-tri" aria-hidden="true" />}
            </button>
            <button className="cr-play-label" onClick={togglePlay} tabIndex={-1} aria-hidden="true">
              <b>{playing ? 'Playing the night' : 'Play the night'}</b><span>{hourLabel(hours[0].hour)} → {hourLabel(hours[hours.length - 1].hour)} · space to play, arrows to step</span>
            </button>
            <div className="cr-track" ref={track} role="radiogroup" aria-label="Hour of the night"
              onPointerDown={(e) => { dragging.current = true; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); scrubTo(e.clientX) }}
              onPointerMove={(e) => { if (dragging.current) scrubTo(e.clientX) }}
              onPointerUp={() => { dragging.current = false }}>
              <div className="cr-progress" style={{ width: `${(((idx ?? 0) + 0.5) / hours.length) * 100}%` }} />
              {hours.map((h, i) => {
                const inWin = w && h.hour >= w.startHour && h.hour <= w.endHour
                return (
                  <button key={h.hour} role="radio" aria-checked={i === idx} tabIndex={i === idx ? 0 : -1}
                    className={`cr-hr${i === idx ? ' is-on' : ''}${inWin ? ' in-win' : ''}${h.hour === planned?.hour ? ' is-plan' : ''}`}
                    aria-label={`${hourLabel(h.hour)}, feels ${h.feelsC}°C`} onClick={() => { picked.current = true; setPlaying(false); setIdx(i) }}>
                    <span className="cr-hr-temp" style={{ color: heatColor(h.feelsC) }}>{h.feelsC.toFixed(1)}°</span>
                    <span className="cr-hr-bar"><i style={{ height: `${20 + ((h.feelsC - lo) / Math.max(1, hi - lo)) * 80}%`, background: heatColor(h.feelsC) }} /></span>
                    <span className="cr-hr-time">{hourLabel(h.hour)}{h.visibilityM != null && h.visibilityM < 1000 ? ' 🌫' : ''}</span>
                    {h.hour === planned?.hour && <span className="cr-hr-tag">plan</span>}
                  </button>
                )
              })}
            </div>
          </>
        ) : (
          <div className="cr-sub muted">No forecast for this wedding, so there's no night to play. Add the town when creating the wedding.</div>
        )}
      </footer>
    </div>
  )
}
