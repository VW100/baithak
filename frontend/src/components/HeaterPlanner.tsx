import { useEffect, useMemo, useState } from 'react'
import type { EventView, HeaterOption, HeaterPlan } from '../types'
import { api, errorText } from '../api'
import { fmtInt } from '../lib/format'
import { hourLabel } from '../lib/weather'
import { deriveClimate, withHeaters } from '../lib/climate'

export interface HeaterPreview {
  positions: { x: number; y: number }[]
  derived: EventView['derived']
  /** "8 heaters at 11 pm (8.6°C)" */
  label: string
  /** true when previewing a new layout (today's heaters are drawn faded) */
  replacing: boolean
}

interface Props {
  eventId: string
  view: EventView
  busy: boolean
  onView: (v: EventView) => void
  onPreview: (p: HeaterPreview | null) => void
  onReseat: () => void
}

const rupees = (n: number) => `₹${fmtInt(n)}`
const heaters = (n: number) => `${n} heater${n === 1 ? '' : 's'}`
const COLD = '#5a8ee0'   // guests at chilly tables
const WARM = '#d98a1c'   // elders & babies cozy
type Pick = number | 'today'

/** Bar with a rounded top, anchored to the baseline. */
function bar(x: number, w: number, base: number, top: number) {
  const h = base - top
  if (h <= 0.4) return ''
  const r = Math.min(2.5, h, w / 2)
  return `M${x} ${base} V${top + r} Q${x} ${top} ${x + r} ${top} H${x + w - r} Q${x + w} ${top} ${x + w} ${top + r} V${base} Z`
}

function HeaterChart({ plan, sel, hover, onSelect, onHover }: {
  plan: HeaterPlan; sel: Pick; hover: Pick | null; onSelect: (p: Pick) => void; onHover: (p: Pick | null) => void
}) {
  const opts = plan.options
  const W = 300, todayW = 24, gap = 10
  const colW = (W - todayW - gap) / opts.length
  const bw = Math.min(10, colW * 0.56)
  const chillyMax = Math.max(1, plan.current.chillyGuests, ...opts.map((o) => o.chillyGuests))
  const vTotal = Math.max(1, plan.current.vulnerableTotal, ...opts.map((o) => o.vulnerableTotal))
  // two small charts on one x axis (never two y-scales on one plot)
  const t1 = 30, b1 = 86, t2 = 124, b2 = 170, labelsY = 184
  const colX = (p: Pick) => (p === 'today' ? W - todayW : (p as number) * colW)
  const colWidth = (p: Pick) => (p === 'today' ? todayW : colW)
  const optOf = (p: Pick): HeaterOption => (p === 'today' ? plan.current : opts.find((o) => o.n === p)!)
  const cols: Pick[] = [...opts.map((o) => o.n), 'today']
  const focus = hover ?? sel
  return (
    <svg viewBox={`0 -2 ${W} 192`} className="hp-chart" role="group" aria-label="Heater options: guests at chilly tables and elders and babies cozy, for 0 to 14 heaters and today's layout">
      <text x={0} y={11} className="hp-ctitle">Guests at chilly tables <tspan className="hp-csub">(fewer is better)</tspan></text>
      <text x={0} y={b1 + 20} className="hp-ctitle">Elders &amp; babies cozy <tspan className="hp-csub">of {vTotal}</tspan></text>
      {/* recessive baselines */}
      <line x1={0} x2={W} y1={b1 + 0.5} y2={b1 + 0.5} className="hp-base" />
      <line x1={0} x2={W} y1={b2 + 0.5} y2={b2 + 0.5} className="hp-base" />
      <line x1={0} x2={W - todayW - gap / 2} y1={t2} y2={t2} className="hp-grid" />
      <line x1={W - todayW - gap / 2} x2={W - todayW - gap / 2} y1={t1 - 10} y2={labelsY + 2} className="hp-sep" />
      {cols.map((p) => {
        const o = optOf(p)
        const x = colX(p), w = colWidth(p)
        const cx = x + w / 2
        const h1 = b1 - ((b1 - t1) * o.chillyGuests) / chillyMax
        const h2 = b2 - ((b2 - t2) * o.vulnerableCozy) / vTotal
        const isSel = sel === p, isFocus = focus === p, isRec = p === plan.recommended, isToday = p === 'today'
        return (
          <g key={String(p)} className={`hp-col${isSel ? ' is-sel' : ''}${isFocus ? ' is-focus' : ''}`}
            role="button" tabIndex={0} aria-pressed={isSel}
            aria-label={`${isToday ? `Today's ${heaters(o.n)}` : heaters(o.n)}: ${o.chillyGuests} guests at chilly tables, ${o.vulnerableCozy} of ${o.vulnerableTotal} elders and babies cozy, ${rupees(o.cost)}`}
            onClick={() => onSelect(p)} onMouseEnter={() => onHover(p)} onMouseLeave={() => onHover(null)}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(p) } }}>
            <rect x={x} y={t1 - 14} width={w} height={labelsY - t1 + 18} className="hp-hit" />
            <rect x={x + 0.5} y={t1 - 14} width={w - 1} height={b1 - t1 + 17} rx={4} className="hp-hl" />
            <rect x={x + 0.5} y={t2 - 14} width={w - 1} height={labelsY - t2 + 18} rx={4} className="hp-hl" />
            {isToday ? (
              <>
                <path d={bar(cx - bw / 2, bw, b1, h1)} fill={COLD} fillOpacity={0.18} stroke={COLD} strokeWidth={1.2} />
                <path d={bar(cx - bw / 2, bw, b2, h2)} fill={WARM} fillOpacity={0.18} stroke={WARM} strokeWidth={1.2} />
              </>
            ) : (
              <>
                <path d={bar(cx - bw / 2, bw, b1, h1)} fill={COLD} opacity={isFocus || isRec ? 1 : 0.72} />
                <path d={bar(cx - bw / 2, bw, b2, h2)} fill={WARM} opacity={isFocus || isRec ? 1 : 0.72} />
              </>
            )}
            {isFocus && (
              <>
                <text x={cx} y={Math.min(h1, b1) - 4} className="hp-val" textAnchor="middle">{fmtInt(o.chillyGuests)}</text>
                <text x={cx} y={Math.min(h2, b2) - 4} className="hp-val" textAnchor="middle">{o.vulnerableCozy}</text>
              </>
            )}
            {isRec && !(isFocus && h1 < t1 + 14) && (
              <text x={cx} y={t1 - 4} className="hp-best" textAnchor="middle">best</text>
            )}
            <text x={cx} y={labelsY} textAnchor="middle" className={`hp-x${isRec ? ' is-rec' : ''}${isSel ? ' is-sel' : ''}`}>
              {isToday ? 'today' : o.n}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function coldestHour(view: EventView): { hour: number; feelsC: number } | null {
  const w = view.event.weather
  if (!w?.hours?.length) return null
  const win = w.hours.filter((h) => h.hour >= (w.startHour ?? 19) && h.hour <= (w.endHour ?? 23))
  if (!win.length) return null
  return win.reduce((a, b) => (b.feelsC < a.feelsC ? b : a), win[0])
}

export default function HeaterPlanner({ eventId, view, busy, onView, onPreview, onReseat }: Props) {
  const venue = view.event.venue
  const heatersNow = venue.features.filter((f) => f.type === 'heater')
  const [price, setPrice] = useState('2000')
  const [margin, setMargin] = useState(2)
  const [plan, setPlan] = useState<HeaterPlan | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [sel, setSel] = useState<Pick>(0)
  const [hover, setHover] = useState<Pick | null>(null)
  const [applying, setApplying] = useState(false)
  const [applied, setApplied] = useState<number | null>(null)

  const priceNum = Number(price)
  const priceOk = price.trim() !== '' && Number.isFinite(priceNum) && priceNum >= 0 && priceNum <= 100000
  const coldest = coldestHour(view)
  // before planning: the forecast's coldest hour minus the margin; after: exactly what the planner sized for
  const design = plan?.design ?? (coldest
    ? { hour: coldest.hour, forecastC: coldest.feelsC, marginC: margin, ambientC: Math.round((coldest.feelsC - margin) * 10) / 10, source: 'forecast' }
    : null)
  const marginStale = !!plan && (plan.design.marginC ?? margin) !== margin
  const plan_ = view.plan
  const stale = !!plan_ && plan_.eventVersion < view.event.version

  async function run() {
    if (!priceOk) { setErr('Enter the rental price in rupees, e.g. 2000.'); return }
    setLoading(true); setErr(null); setApplied(null)
    try {
      const hp = await api.heatersPlan(eventId, Math.round(priceNum), undefined, margin)
      setPlan(hp)
      setSel(hp.recommended)
    } catch (e) { setErr(errorText(e)) } finally { setLoading(false) }
  }

  const option = plan ? (sel === 'today' ? plan.current : plan.options.find((o) => o.n === sel) ?? null) : null
  const rec = plan?.options.find((o) => o.n === plan.recommended) ?? null
  const shown = plan ? (hover === 'today' ? plan.current : hover != null ? plan.options.find((o) => o.n === hover) : option) ?? option : null

  // live preview of the chosen layout on the map, at the coldest hour
  const preview = useMemo<HeaterPreview | null>(() => {
    if (!plan || !option || applied != null) return null
    const ambient = plan.design.ambientC
    const v2 = sel === 'today' ? { ...venue, ambientC: ambient } : withHeaters(venue, option.positions, ambient)
    return {
      positions: sel === 'today' ? [] : option.positions,
      derived: deriveClimate(v2),
      label: `${sel === 'today' ? `Today's ${option.n}` : option.n} heater${option.n === 1 ? '' : 's'} at ${hourLabel(plan.design.hour)} (${ambient}°C)`,
      replacing: sel !== 'today',
    }
  }, [plan, option, sel, venue, applied])
  useEffect(() => { onPreview(preview) }, [preview, onPreview])
  useEffect(() => () => onPreview(null), [onPreview])

  async function apply() {
    if (!option || sel === 'today') return
    setApplying(true); setErr(null)
    try {
      const next = await api.heatersApply(eventId, option.positions)
      onView(next)
      setApplied(option.n)
    } catch (e) { setErr(errorText(e)) } finally { setApplying(false) }
  }

  const savingText = (hp: HeaterPlan) => {
    if (hp.saving > 0) return { cls: 'pill-good', text: `${rupees(hp.saving)} less than today's ${hp.current.n}` }
    if (hp.saving < 0) return { cls: 'pill-warn', text: `${rupees(-hp.saving)} more than today's ${hp.current.n}` }
    return { cls: 'pill-grey', text: `same spend as today's ${hp.current.n}` }
  }

  return (
    <div className="hp">
      <div className="nw-head">
        <div className="eyebrow">Heater planner</div>
        <h3>How many heaters do I need?</h3>
        <p className="muted small">
          {design && design.forecastC != null && design.marginC != null
            ? <>Sized for the coldest hour: <b className="hp-ink">{hourLabel(design.hour)}</b>. Forecast {design.forecastC}°C, minus a {design.marginC}°C safety margin = <b className="hp-ink">{design.ambientC}°C</b>.</>
            : design
              ? <>Sized for the coldest hour of your night: <b className="hp-ink">{hourLabel(design.hour)}, {design.ambientC}°C</b>{design.source === 'forecast' ? ' (from the forecast)' : ''}.</>
              : <>Sized for tonight's {venue.ambientC}°C.</>}
          {' '}Every option is tested by seating all {fmtInt(view.event.guests.filter((g) => g.rsvp === 'yes').length)} guests.
        </p>
      </div>

      <div className="hp-form">
        <label htmlFor="hp-price" className="muted small">Your rental quote, ₹ per heater per night</label>
        <div className="row gap8">
          <div className={`hp-money${priceOk ? '' : ' is-bad'}`}>
            <span>₹</span>
            <input id="hp-price" inputMode="numeric" value={price} disabled={loading}
              onChange={(e) => setPrice(e.target.value.replace(/[^\d.]/g, ''))} onKeyDown={(e) => e.key === 'Enter' && run()} />
          </div>
          <button className="btn btn-small" onClick={run} disabled={loading || busy}>{loading ? 'Planning…' : plan ? 'Plan again' : 'Plan heaters'}</button>
        </div>
        <div className="hp-margin">
          <span className="small">Safety margin</span>
          <span className="nw-stepper hp-stepper" role="group" aria-label="Safety margin in degrees">
            <button aria-label="Smaller margin" disabled={loading || margin <= 0} onClick={() => setMargin((m) => Math.max(0, m - 1))}>−</button>
            <b aria-live="polite">{margin}°C colder</b>
            <button aria-label="Bigger margin" disabled={loading || margin >= 6} onClick={() => setMargin((m) => Math.min(6, m + 1))}>+</button>
          </span>
        </div>
        <div className="muted small hp-why">Forecasts move by a few degrees in the days before, so plan for a little colder than it says.</div>
        {marginStale && <div className="small hp-restale">Margin changed: press <b>Plan again</b> to re-size.</div>}
        <div className="muted small">
          Today: {heatersNow.length} heater{heatersNow.length === 1 ? '' : 's'}{priceOk ? `, ${rupees(heatersNow.length * Math.round(priceNum))} at this rate` : ''}
        </div>
      </div>
      {err && <div className="alert alert-bad small nw-err">{err}</div>}

      {loading && (
        <div className="hp-loading">
          <div className="hp-skel">{Array.from({ length: 15 }).map((_, i) => <i key={i} style={{ height: `${86 - i * 5}%`, animationDelay: `${i * 50}ms` }} />)}</div>
          <span className="shimmer-text">Trying 0 to 14 heaters and seating every guest each time…</span>
        </div>
      )}

      {applied != null && !loading && (
        <div className="hp-inuse">
          <div className="hp-big"><b>{applied}</b><span>in use</span></div>
          <div className="hp-result-body">
            <b className="hp-inuse-title">✓ The lawn now has {heaters(applied)}</b>
            <p>{priceOk ? `${rupees(applied * Math.round(priceNum))} a night at your rate. ` : ''}{plan ? `Sized for ${hourLabel(plan.design.hour)} at ${plan.design.ambientC}°C.` : ''}</p>
            <p>{stale && plan_ ? `Plan v${plan_.version} was seated around the old heaters, so seat everyone again.` : 'Seat everyone to use them.'}</p>
            <div className="row gap8 wrap">
              <button className="btn btn-small btn-glow" disabled={busy} onClick={onReseat}>Re-seat from scratch ✦</button>
              <button className="btn btn-ghost btn-small" disabled={loading || busy} onClick={run}>Plan again</button>
            </div>
          </div>
        </div>
      )}

      {plan && rec && !loading && applied == null && (
        <>
          <div className="hp-result">
            <div className="hp-big"><b>{rec.n}</b><span>heater{rec.n === 1 ? '' : 's'}</span></div>
            <div className="hp-result-body">
              <div className="row gap8 wrap">
                <b className="hp-cost">{rupees(rec.cost)}</b>
                <span className={`pill ${savingText(plan).cls}`}>{savingText(plan).text}</span>
              </div>
              <p>{plan.note}</p>
            </div>
          </div>

          <div className="hp-chartbox">
            <HeaterChart plan={plan} sel={sel} hover={hover} onSelect={setSel} onHover={setHover} />
            {shown && (
              <div className="hp-readout">
                <b>{hover === 'today' || (hover == null && sel === 'today') ? `Today's ${heaters(shown.n)}` : heaters(shown.n)} · {rupees(shown.cost)}</b>
                <span>
                  <i style={{ background: COLD }} />{fmtInt(shown.chillyGuests)} at chilly tables
                  <i style={{ background: WARM }} />{shown.vulnerableCozy}/{shown.vulnerableTotal} elders &amp; babies cozy
                </span>
              </div>
            )}
          </div>

          {(
            <div className="row gap8 wrap hp-actions">
              {sel === 'today' ? (
                <button className="btn btn-small" onClick={() => setSel(plan.recommended)}>Back to {heaters(rec.n)}</button>
              ) : (
                <button className="btn btn-small" disabled={applying || busy || !option} onClick={apply}>
                  {applying ? 'Moving heaters…' : option?.n === 1 ? 'Use this heater' : `Use these ${option?.n ?? ''} heaters`}
                </button>
              )}
              {sel !== 'today' && <button className="btn btn-ghost btn-small" onClick={() => setSel('today')}>Compare with today's {plan.current.n}</button>}
              <span className="muted small hp-hint">Click any bar to see it on the map.</span>
            </div>
          )}
        </>
      )}

      {!plan && !loading && (
        <div className="hp-empty muted small">
          Baithak adds heaters one at a time where they make the most warm seats, never in the wheelchair aisle, on the stage or right next to an angithi.
        </div>
      )}
    </div>
  )
}
