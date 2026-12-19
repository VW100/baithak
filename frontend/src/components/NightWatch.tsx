import { useEffect, useMemo, useRef, useState } from 'react'
import type { Conditions, EventView, ForecastHour, JobStatus, WatchCheck, WatchState, WeatherView, WhatIf } from '../types'
import { api, errorText } from '../api'
import { heatColor } from '../lib/colors'
import { fmtInt } from '../lib/format'
import { dayLabel, drillText, FOG_M, fmtKmh, fmtVis, hasForecast, hourLabel, logTime, MIST_M, scheduleText, windLabel } from '../lib/weather'
import PipelineStepper from './PipelineStepper'
import { absoluteUrl, navigate } from '../lib/router'
import { scrollBehavior } from '../lib/motion'

interface Props {
  eventId: string
  view: EventView
  watch: WatchState | null
  onWatch: (w: WatchState) => void
  onView: (v: EventView) => void
  /** start polling a re-seat job (same stepper + diff banner flow as any solve) */
  onWatchJob: (label: string, jobId: string) => void
  /** minimal-move re-seat after the venue switched to another hour's forecast */
  onReseat: () => void
  /** bring back an earlier plan version (undo a drill) */
  onUndo: (version: number) => Promise<void>
  /** a re-seat started by Night Watch, while it runs (or just finished / failed) */
  job: { label: string; status: JobStatus | null } | null
  jobError: { kind: string; text: string }[] | null
  busy: boolean
}

const EMAIL_RX = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function WindArrow({ fromDeg, kmh, size = 14 }: { fromDeg: number; kmh: number; size?: number }) {
  if (kmh < 0.5) return <span className="nw-calm" title="Calm: the smoke just rises">·</span>
  // meteorological "from": the arrow points where the wind blows TO (screen up = north)
  return (
    <svg viewBox="-8 -8 16 16" width={size} height={size} className="nw-arrow" aria-hidden="true"
      style={{ opacity: 0.55 + Math.min(kmh / 6, 1) * 0.45 }}>
      <g transform={`rotate(${fromDeg + 180})`}>
        <path d="M0 -6.6 L3.6 1.4 L0 -0.6 L-3.6 1.4 Z" fill="currentColor" />
        <path d="M0 -0.6 L0 6" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" fill="none" />
      </g>
    </svg>
  )
}

function FogIcon({ dense }: { dense?: boolean }) {
  return (
    <svg viewBox="0 0 16 12" width={14} height={11} className={`nw-fogico${dense ? ' is-dense' : ''}`} aria-hidden="true">
      <path d="M1.5 2.5 q2 -1.6 4 0 t4 0 t4 0" />
      <path d="M1.5 6 q2 -1.6 4 0 t4 0 t4 0" />
      <path d="M1.5 9.5 q2 -1.6 4 0 t4 0 t4 0" />
    </svg>
  )
}

function fogLevel(vis: number | null | undefined): 'fog' | 'mist' | null {
  if (vis == null) return null
  if (vis < FOG_M) return 'fog'
  if (vis < MIST_M) return 'mist'
  return null
}

function ForecastStrip({ hours, planned, startHour, endHour, selected, onSelect }: {
  hours: ForecastHour[]; planned: Conditions | undefined; startHour: number; endHour: number
  selected: number | null; onSelect: (h: number) => void
}) {
  const lo = Math.min(...hours.map((h) => h.feelsC))
  const hi = Math.max(...hours.map((h) => h.feelsC))
  const span = Math.max(1, hi - lo)
  const first = hours.findIndex((h) => h.hour >= startHour)
  const lastIdx = hours.map((h) => h.hour <= endHour).lastIndexOf(true)
  return (
    <div className="nw-strip" style={{ gridTemplateColumns: `repeat(${hours.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label="Hourly forecast">
      {hours.map((h, i) => {
        const fog = fogLevel(h.visibilityM)
        const inWin = h.hour >= startHour && h.hour <= endHour
        const isPlan = planned?.hour === h.hour
        const sel = selected === h.hour
        const pct = 18 + ((h.feelsC - lo) / span) * 82
        return (
          <button key={h.hour} role="radio" aria-checked={sel}
            className={`nw-hr${sel ? ' is-sel' : ''}${isPlan ? ' is-plan' : ''}${inWin ? ' in-win' : ''}${fog === 'fog' ? ' is-foggy' : ''}`}
            style={{ animationDelay: `${i * 35}ms` }}
            title={`${hourLabel(h.hour)}: feels like ${h.feelsC}°C (air ${h.tempC}°C), wind from ${Math.round(h.windFromDeg)}° at ${fmtKmh(h.windKmh)}, visibility ${fmtVis(h.visibilityM)}`}
            onClick={() => onSelect(h.hour)}>
            <span className={`nw-tag${isPlan && planned?.drill ? ' is-drill' : ''}`}>{isPlan ? (planned?.drill ? 'drill' : 'plan') : ''}</span>
            <span className="nw-temp" style={{ color: heatColor(h.feelsC) }}>{h.feelsC.toFixed(1)}°</span>
            <span className="nw-bar"><i style={{ height: `${pct}%`, background: `linear-gradient(180deg, ${heatColor(h.feelsC)}, ${heatColor(h.feelsC, 0.25)})` }} /></span>
            <span className="nw-wind"><WindArrow fromDeg={h.windFromDeg} kmh={h.windKmh} /></span>
            <span className="nw-kmh">{h.windKmh.toFixed(1)}</span>
            <span className="nw-fog" title={fog ? `Visibility ${fmtVis(h.visibilityM)}` : undefined}>{fog && <FogIcon dense={fog === 'fog'} />}</span>
            <span className="nw-time">{hourLabel(h.hour)}</span>
          </button>
        )
      })}
      {first >= 0 && lastIdx >= first && (
        <div className="nw-window" style={{ gridColumn: `${first + 1} / ${lastIdx + 2}` }}>
          <span>reception · {hourLabel(hours[first].hour)}–{hourLabel(hours[lastIdx].hour)}</span>
        </div>
      )}
    </div>
  )
}

type Drill = 'c3' | 'c5' | 'wind' | 'custom'

/** "Drill (3°C colder than forecast): 11 pm check: …" -> ["3°C colder than forecast", "11 pm check: …"] */
export function splitDrill(text: string): [string | null, string] {
  const m = text.match(/^Drill \(([^)]*)\):\s*(.*)$/s)
  return m ? [m[1], m[2]] : [null, text]
}

export default function NightWatch({ eventId, view, watch, onWatch, onView, onWatchJob, onReseat, onUndo, job, jobError, busy }: Props) {
  const ev = view.event
  const can = hasForecast(view)
  const [wx, setWx] = useState<WeatherView | null>(null)
  const [wxErr, setWxErr] = useState<string | null>(null)
  const [wxLoading, setWxLoading] = useState(false)
  const [selected, setSelected] = useState<number | null>(ev.weather?.planned?.hour ?? null)
  const [planning, setPlanning] = useState(false)
  const [planErr, setPlanErr] = useState<string | null>(null)
  const [email, setEmail] = useState('')
  const [watchBusy, setWatchBusy] = useState(false)
  const [watchErr, setWatchErr] = useState<string | null>(null)
  const [checkHour, setCheckHour] = useState<number | null>(null)
  const [checking, setChecking] = useState(false)
  const [checkErr, setCheckErr] = useState<string | null>(null)
  const [result, setResult] = useState<WatchCheck | null>(null)
  const [resultPlanFrom, setResultPlanFrom] = useState<number | null>(null)
  const [drill, setDrill] = useState<Drill | null>(null)
  const [customC, setCustomC] = useState(-4)
  const [undoing, setUndoing] = useState(false)
  const [undone, setUndone] = useState<number | null>(null)
  // a re-seat this card started (or its own undo) is ours; any other new plan version ends this card's story
  const ownChange = useRef(false)
  useEffect(() => { if (job) ownChange.current = true }, [job])
  const lastVersion = useRef<number | undefined>(view.plan?.version)
  useEffect(() => {
    const v = view.plan?.version
    if (v === lastVersion.current) return
    lastVersion.current = v
    if (ownChange.current) { ownChange.current = false; return }
    setResult(null); setUndone(null); setResultPlanFrom(null)
  }, [view.plan?.version])
  const resultRef = useRef<HTMLDivElement>(null)
  const doneShown = useRef(false)

  function loadForecast() {
    setWxLoading(true); setWxErr(null)
    api.weather(eventId)
      .then((w) => {
        setWx(w)
        if (w.watch) onWatch(w.watch)
        if (!w.hours?.length) setWxErr(w.error || 'No forecast for this night yet.')
      })
      .catch((e) => setWxErr(errorText(e)))
      .finally(() => setWxLoading(false))
  }
  useEffect(() => { if (can) loadForecast() }, [eventId, can])

  const planned: Conditions | undefined = ev.weather?.planned ?? wx?.planned
  const hours = useMemo(() => wx?.hours?.length ? wx.hours : ev.weather?.hours ?? [], [wx, ev.weather?.hours])
  const fog = wx?.fog ?? ev.weather?.fog ?? null
  const startHour = wx?.startHour ?? ev.weather?.startHour ?? 19
  const endHour = wx?.endHour ?? ev.weather?.endHour ?? 23
  const date = wx?.date ?? ev.weather?.date
  // every hour of the night stays checkable (a drill moves the plan's hour, not the night)
  const later = hours

  useEffect(() => {
    if (selected == null && planned) setSelected(planned.hour)
  }, [planned, selected])
  useEffect(() => {
    if (checkHour != null && later.some((h) => h.hour === checkHour)) return
    const pick = later.find((h) => h.hour === 23) ?? later[0]
    setCheckHour(pick ? pick.hour : null)
  }, [later, checkHour])
  useEffect(() => {
    if (result) resultRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: 'start' })
  }, [result])

  const sel = hours.find((h) => h.hour === selected) ?? null
  const plan = view.plan
  const stale = !!plan && plan.eventVersion < ev.version
  const log = [...(watch?.log ?? [])].reverse()

  async function planFor(hour: number) {
    setPlanning(true); setPlanErr(null)
    try { onView(await api.planForHour(eventId, hour)) } catch (e) { setPlanErr(errorText(e)) } finally { setPlanning(false) }
  }

  async function toggleWatch(on: boolean, withEmail = email) {
    const e = withEmail.trim()
    if (on && e && !EMAIL_RX.test(e)) { setWatchErr("That email doesn't look right."); return }
    setWatchBusy(true); setWatchErr(null)
    try {
      onWatch(await api.setWatch(eventId, on, on && e ? e : undefined))
      if (on && e) setEmail('')
    } catch (err) { setWatchErr(errorText(err)) } finally { setWatchBusy(false) }
  }

  const whatIf: WhatIf | undefined = drill === 'c3' ? { deltaC: -3 } : drill === 'c5' ? { deltaC: -5 }
    : drill === 'custom' ? { deltaC: customC }
      : drill === 'wind' ? { windFromDeg: ((planned?.wind.fromDeg ?? 0) + 180) % 360, windKmh: 8 } : undefined
  const drillLabel = drill === 'wind' ? 'wind turns' : whatIf?.deltaC != null
    ? `${Math.abs(whatIf.deltaC)}°C ${whatIf.deltaC < 0 ? 'colder' : 'warmer'}` : ''

  async function runCheck() {
    if (checkHour == null) return
    setChecking(true); setCheckErr(null); setResult(null); setUndone(null)
    doneShown.current = false
    setResultPlanFrom(plan?.version ?? null)
    try {
      const res = await api.watchCheck(eventId, checkHour, whatIf)
      setResult(res)
      if (res.log) onWatch({ ...(watch ?? { enabled: false, schedule: null, alertsTo: null, alertsNote: null }), log: res.log })
      if (res.changed && res.jobId) onWatchJob('Night Watch is re-seating', res.jobId)
    } catch (e) { setCheckErr(errorText(e)) } finally { setChecking(false) }
  }

  const tableLabel = (tid: string) => ev.venue.tables.find((t) => t.id === tid)?.label ?? tid.replace(/^T0*/, '')

  if (!can) {
    return (
      <div className="nw">
        <div className="nw-head">
          <div className="eyebrow">Night watch</div>
          <h3>{ev.venue.name}</h3>
        </div>
        <div className="nw-empty">
          <div className="nw-empty-ico">🌙</div>
          <b>No forecast for this wedding yet</b>
          <p className="muted small">Night Watch needs the venue's location and the wedding date to pull the real forecast. Open a fresh demo wedding from the home page to see it in action.</p>
        </div>
      </div>
    )
  }

  const headline = result?.summary || result?.text || ''
  const [drillName, headlineText] = splitDrill(headline)

  async function undo(version: number) {
    setUndoing(true)
    ownChange.current = true
    try { await onUndo(version); setUndone(version) } catch (e) { setCheckErr(errorText(e)) } finally { setUndoing(false) }
  }
  const extraReasons = (result?.reasons ?? []).filter((r) => !headline.includes(r.text))
  const doneAfterCheck = result?.changed && !job && plan && resultPlanFrom != null && plan.version > resultPlanFrom
  // honest about anyone the re-seat couldn't help: no warmer seat fitted them under the hard rules
  const stillCold = (() => {
    if (!doneAfterCheck || !plan || !result) return []
    const hit = new Set(result.impact.flatMap((x) => x.guests))
    if (plan.stillCold) return plan.stillCold.filter((g) => hit.has(g.name))
    const label = new Map(ev.venue.tables.map((t) => [t.id, t.label]))
    return ev.guests.filter((g) => hit.has(g.name) && plan.assignment[g.id])
      .map((g) => ({ guestId: g.id, name: g.name, table: label.get(plan.assignment[g.id]) ?? '', feelsC: view.derived.tableMetrics[plan.assignment[g.id]]?.feelsC ?? 99 }))
      .filter((g) => g.feelsC < 17)
  })()
  const coldAtSel = sel && planned ? Math.round((planned.ambientC - sel.feelsC) * 10) / 10 : 0

  return (
    <div className="nw">
      <div className="nw-head">
        <div className="eyebrow">Night watch</div>
        <h3>{ev.venue.name}{date ? <span className="nw-date"> · {dayLabel(date)}</span> : null}</h3>
        <p className="muted small">Baithak plans for the real forecast and keeps checking it on the night.</p>
      </div>

      {/* forecast */}
      <section className="nw-forecast">
        <div className="nw-sub">
          <b>The night, hour by hour</b>
          <span className="muted">feels-like °C · wind km/h</span>
        </div>
        {wxLoading && !hours.length ? (
          <div className="nw-strip nw-skel" style={{ gridTemplateColumns: 'repeat(10, minmax(0, 1fr))' }}>
            {Array.from({ length: 10 }).map((_, i) => <span key={i} style={{ animationDelay: `${i * 60}ms` }} />)}
          </div>
        ) : hours.length ? (
          <ForecastStrip hours={hours} planned={planned} startHour={startHour} endHour={endHour} selected={selected} onSelect={setSelected} />
        ) : (
          <div className="alert alert-warn small nw-wxerr">
            <span>{wxErr || "Couldn't load the forecast."}</span>
            <button className="btn btn-ghost btn-small" onClick={loadForecast} disabled={wxLoading}>{wxLoading ? 'Trying…' : 'Try again'}</button>
          </div>
        )}
        {wx?.error && hours.length > 0 && (
          <div className="muted small nw-note">Live forecast is unreachable right now, so this is the one saved with the plan.</div>
        )}
        {sel && (
          <div className="nw-pick">
            <div className="nw-pick-top">
              <b style={{ color: heatColor(sel.feelsC) }}>{hourLabel(sel.hour)} · feels {sel.feelsC.toFixed(1)}°C</b>
              {planned?.hour === sel.hour ? (
                <span className={`pill ${planned.drill ? 'pill-drill' : 'pill-gold'}`} title={planned.drill}>{planned.drill ? 'drill basis' : 'planned hour'}</span>
              ) : (
                <button className="btn btn-ghost btn-small" disabled={planning || busy} onClick={() => planFor(sel.hour)}>
                  {planning ? 'Updating…' : `Plan for ${hourLabel(sel.hour)}`}
                </button>
              )}
            </div>
            <span className="nw-pick-sub">
              {planned && planned.hour !== sel.hour && Math.abs(coldAtSel) >= 0.1 && (
                <><i className={coldAtSel > 0 ? 'is-colder' : 'is-warmer'}>{Math.abs(coldAtSel).toFixed(1)}° {coldAtSel > 0 ? 'colder' : 'warmer'} than the plan</i>{'\u00a0· '}</>
              )}
              <i>{windLabel(sel.windFromDeg, sel.windKmh)} {fmtKmh(sel.windKmh)}</i>{'\u00a0· '}
              <i>{fmtVis(sel.visibilityM)} visibility</i>
            </span>
          </div>
        )}
        {planErr && <div className="alert alert-bad small">{planErr}</div>}
        {planned?.drill && (
          <div className="nw-drill-basis">
            <span className="pill pill-drill tiny">DRILL</span>
            <span>The plan is seated for a drill: <b>{drillText(planned.drill)}</b>. Pick an hour above and plan for it to go back to the real forecast.</span>
          </div>
        )}
        {stale && !busy && planned && (
          <div className="alert alert-warn small nw-stale">
            <span>The venue now assumes {hourLabel(planned.hour)} ({planned.ambientC}°C), but plan v{plan!.version} was made for different weather.</span>
            <button className="btn btn-small" onClick={onReseat}>Re-seat for {hourLabel(planned.hour)}</button>
          </div>
        )}
      </section>

      {fog && (
        <div className="nw-fogcard">
          <FogIcon dense />
          <div>
            <b>Fog on the drive home</b>
            <span>{fog.text}</span>
          </div>
        </div>
      )}

      {/* hourly watch */}
      <section className={`nw-card${watch?.enabled ? ' is-on' : ''}`}>
        <label className="nw-toggle">
          <span className="nw-ico">🌙</span>
          <span className="nw-toggle-txt">
            <b>Watch the night for me</b>
            <span>Every hour on the night, Baithak looks an hour ahead. If it turns colder or the smoke shifts, it re-seats only the people affected and emails you.</span>
          </span>
          <span className="switch">
            <input type="checkbox" role="switch" aria-checked={!!watch?.enabled} aria-label="Watch the night for me" checked={!!watch?.enabled} disabled={watchBusy} onChange={(e) => toggleWatch(e.target.checked)} />
            <i />
          </span>
        </label>
        <div className="nw-email">
          <label htmlFor="nw-email" className="muted small">Email alerts to (optional)</label>
          <div className="row gap8">
            <input id="nw-email" className="input input-small" type="email" placeholder="you@example.com" value={email} disabled={watchBusy}
              onChange={(e) => { setEmail(e.target.value); if (watchErr) setWatchErr(null) }} onKeyDown={(e) => { if (e.key === 'Enter' && email.trim()) toggleWatch(true) }} />
            {watch?.enabled && email.trim() && (
              <button className="btn btn-small" disabled={watchBusy} onClick={() => toggleWatch(true)}>Send alerts here</button>
            )}
          </div>
        </div>
        {watchBusy && <div className="small nw-saving">{watch?.enabled ? 'Updating the watch…' : 'Setting up the schedule…'}</div>}
        {watch?.enabled && watch.schedule && !watchBusy && (
          <div className="nw-sched">
            <span className="nw-live" />
            <span>{scheduleText(watch.schedule)} · <b>Amazon EventBridge Scheduler</b></span>
          </div>
        )}
        {watch?.alertsTo && (
          <div className="nw-sched nw-alerts">✉ <span>Alerts go to <b>{watch.alertsTo}</b> via Amazon SNS</span></div>
        )}
        {watch?.alertsNote && <div className="muted small nw-note">{watch.alertsNote}</div>}
        {watchErr && <div className="alert alert-bad small nw-err">{watchErr}</div>}
      </section>

      {/* manual check */}
      <section className="nw-card">
        <div className="nw-card-head">
          <b>Run a check now</b>
          <span className="muted small">Replay the watch for any hour tonight, or rehearse a bad night with a drill.</span>
        </div>
        {later.length > 0 ? (
          <div className="nw-hours" role="radiogroup" aria-label="Hour to check">
            {later.map((h) => (
              <button key={h.hour} role="radio" aria-checked={checkHour === h.hour}
                className={`chip chip-small${checkHour === h.hour ? ' is-on' : ''}`} onClick={() => setCheckHour(h.hour)}>
                {hourLabel(h.hour)}
              </button>
            ))}
          </div>
        ) : hours.length > 0 ? (
          <div className="muted small">The plan already assumes the last hour of the night.</div>
        ) : null}
        <div className="nw-drills" role="radiogroup" aria-label="What if">
          <span className="nw-drills-label">What if…</span>
          {([['c3', '3°C colder'], ['c5', '5°C colder'], ['wind', 'Wind turns (smoke shifts)'], ['custom', 'Custom']] as [Drill, string][]).map(([k, label]) => (
            <button key={k} role="radio" aria-checked={drill === k} className={`chip chip-small nw-drill-chip${drill === k ? ' is-on' : ''}`}
              onClick={() => setDrill(drill === k ? null : k)}>{k === 'wind' ? '🧭 ' : k === 'custom' ? '' : '🌡 '}{label}</button>
          ))}
          {drill === 'custom' && (
            <span className="nw-stepper">
              <button aria-label="Colder" onClick={() => setCustomC((c) => Math.max(-10, c - 1 === 0 ? -1 : c - 1))} disabled={customC <= -10}>−</button>
              <b>{Math.abs(customC)}°C {customC < 0 ? 'colder' : customC > 0 ? 'warmer' : ''}</b>
              <button aria-label="Warmer" onClick={() => setCustomC((c) => Math.min(10, c + 1 === 0 ? 1 : c + 1))} disabled={customC >= 10}>+</button>
            </span>
          )}
        </div>
        {drill && (
          <div className="nw-drill-note">
            <span className="pill pill-drill tiny">DRILL</span>
            <span>Drills re-seat for real, so you see exactly who would move. Undo any time from plan history (the <b>Plan v{plan?.version ?? ''} ▾</b> button at the top).</span>
          </div>
        )}
        <div className="row gap8 wrap nw-check-row">
          <button className={`btn btn-small${drill ? ' btn-drill' : ''}`} disabled={checking || busy || !plan || checkHour == null || (drill === 'custom' && customC === 0)} onClick={runCheck}>
            {checking ? (drill ? 'Running the drill…' : 'Checking the forecast…')
              : checkHour == null ? 'Run a check'
                : drill ? `Run drill: ${hourLabel(checkHour)}, ${drillLabel}` : `Check ${hourLabel(checkHour)}`}
          </button>
          {!plan && <span className="muted small">Seat everyone first, then there's a plan to check.</span>}
          {plan && planned && checkHour != null && !checking && (
            <span className="muted small">against {planned.drill ? 'the drill' : "the plan"}'s {hourLabel(planned.hour)} ({planned.ambientC}°C)</span>
          )}
        </div>
        {checkErr && <div className="alert alert-bad small nw-err">{checkErr}</div>}

        {checking && (
          <div className="nw-result is-loading">
            <span className="shimmer-text">{drill ? `Bending the ${checkHour != null ? hourLabel(checkHour) : ''} forecast (${drillLabel}) and checking every table…`
              : `Pulling the ${checkHour != null ? hourLabel(checkHour) : ''} forecast and checking every table…`}</span>
          </div>
        )}

        {result && (
          <div ref={resultRef} className={`nw-result ${result.changed ? 'is-changed' : 'is-holds'}${result.drill ? ' is-drill' : ''}`}>
            {(result.drill || drillName) && (
              <div className="nw-drill-tag"><span className="pill pill-drill tiny">DRILL</span>{drillName ?? result.drill}</div>
            )}
            {result.changed ? (
              <>
                <div className="nw-result-head"><span className="nw-result-ico">❄</span><b>{headlineText}</b></div>
                {extraReasons.length > 0 && (
                  <ul className="nw-reasons">
                    {extraReasons.map((r, i) => <li key={i}><span>{r.kind === 'wind' ? '🧭' : '🌡'}</span>{r.text}</li>)}
                  </ul>
                )}
                {result.impact.length > 0 && (
                  <>
                    <div className="nw-mini">Who it hits</div>
                    <ul className="nw-impact">
                      {result.impact.slice(0, 5).map((x, i) => (
                        <li key={i}><span className="nw-imp-ico">{x.kind === 'smoke' ? '🫁' : '🧣'}</span><span>{x.text}</span></li>
                      ))}
                    </ul>
                    {result.impact.length > 5 && (
                      <div className="muted small nw-more">and {result.impact.length - 5} more tables ({result.impact.slice(5).reduce((n, x) => n + x.guests.length, 0)} more guests)</div>
                    )}
                  </>
                )}
              </>
            ) : (
              <>
                <div className="nw-result-head"><span className="nw-result-ico ok">✓</span><b>Plan holds</b></div>
                <p className="nw-holds-txt">{headlineText}</p>
                {extraReasons.length > 0 && (
                  <ul className="nw-reasons">
                    {extraReasons.map((r, i) => <li key={i}><span>{r.kind === 'wind' ? '🧭' : '🌡'}</span>{r.text}</li>)}
                  </ul>
                )}
                {result.impact.length > 0 && result.reasons.length === 0 && (
                  <div className="muted small">
                    Close to the line: {result.impact.map((x) => `Table ${tableLabel(x.table)}`).join(', ')}. The next check looks again.
                  </div>
                )}
              </>
            )}
          </div>
        )}
        {job && <PipelineStepper label={job.label} status={job.status} />}
        {jobError && !job && (
          <div className="alert alert-bad small nw-err">{jobError.map((c, i) => <div key={i}>{c.text}</div>)}</div>
        )}
        {doneAfterCheck && plan && undone == null && (
          <div className={`nw-done${stillCold.length ? ' is-partial' : ''}`} ref={(el) => { if (el && !doneShown.current) { doneShown.current = true; el.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest' }) } }}>
            <b>{stillCold.length && !plan.moves.length ? `No warmer seat was free (plan v${plan.version})` : `✓ Re-seated in plan v${plan.version}`}</b>
            <span>
              {fmtInt(plan.moves.length)} guest{plan.moves.length === 1 ? '' : 's'} moved, {fmtInt(Math.max(0, Object.keys(plan.assignment).length - plan.moves.length - plan.newlySeated.length))} untouched.{plan.moves.length ? ' The tables that changed are pulsing on the map.' : ''}
            </span>
            {stillCold.length > 0 && (
              <span className="nw-stillcold">
                Couldn't find a warmer seat for {stillCold.slice(0, 3).map((g, i) => <span key={g.guestId}>{i ? ', ' : ''}<b>{g.name}</b> (Table {g.table}, {g.feelsC.toFixed(1)}°C)</span>)}
                {stillCold.length > 3 ? ` and ${stillCold.length - 3} more` : ''}. Keep a shawl ready, or move a heater closer.
              </span>
            )}
            {result?.drill && resultPlanFrom != null && (
              <button className="btn btn-ghost btn-small nw-undo" disabled={undoing || busy} onClick={() => undo(resultPlanFrom)}>
                {undoing ? 'Undoing…' : `↺ Undo the drill (back to plan v${resultPlanFrom}'s seats)`}
              </button>
            )}
          </div>
        )}
        {undone != null && (
          <div className="nw-done is-undone"><b>↺ Seats from plan v{undone} are back</b><span>Saved as a new version, so the drill stays in plan history too.</span></div>
        )}
      </section>

      <a className="nw-ushers nw-live-link" href={`#/e/${eventId}/live`} onClick={(e) => { e.preventDefault(); navigate(`/e/${eventId}/live`) }}>
        <span className="nw-ico">📺</span>
        <span>
          <b>Open the control room</b>
          <span>A big screen for the night: play the forecast hour by hour, see who'd feel it, and the escort queue live.</span>
        </span>
        <span className="nw-ushers-go">Open →</span>
      </a>

      <a className="nw-ushers" href={absoluteUrl(`/e/${eventId}/ushers`)} target="_blank" rel="noreferrer">
        <span className="nw-ico">🙏</span>
        <span>
          <b>Volunteer queue for the night</b>
          <span>Guests ask for a wheelchair escort or an arm to lean on from find-my-seat; cousins at the gate see who, which table and the way there.</span>
        </span>
        <span className="nw-ushers-go">Open ↗</span>
      </a>

      {/* log */}
      <section className="nw-logsec">
        <div className="nw-sub">
          <b>Watch log</b>
          <span className="muted">{log.length ? `${log.length} check${log.length === 1 ? '' : 's'} · newest first` : ''}</span>
        </div>
        {log.length === 0 ? (
          <div className="muted small nw-note">No checks yet. Each hourly check (or one you run above) lands here.</div>
        ) : (
          <ul className="nw-log">
            {log.map((e, i) => {
              const [dname, dtext] = splitDrill(e.text)
              const isDrill = e.source === 'what-if drill' || !!dname
              return (
                <li key={`${e.at}-${e.hour}-${i}`} className={`${e.changed ? 'is-changed' : ''}${isDrill ? ' is-drill' : ''}`}>
                  <div className="nw-log-meta">
                    <span>{logTime(e.at)}</span>
                    {isDrill ? <span className="pill pill-drill tiny" title={dname ?? undefined}>DRILL</span> : <span className="pill tiny">{e.source}</span>}
                    <span>for {hourLabel(e.hour)}</span>
                    {e.changed && <span className="pill pill-new tiny">re-seated</span>}
                  </div>
                  {dname && <div className="nw-log-drill">{dname}</div>}
                  <div className="nw-log-text">{dtext}</div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
