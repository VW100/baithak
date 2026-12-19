import { useMemo, useRef, useState } from 'react'
import type { EventView, Guest, Table } from '../types'
import { heatColor, SIDE_COLOR } from '../lib/colors'
import { fmtC } from '../lib/format'
import { drillText, fmtKmh, hourLabel } from '../lib/weather'
import type { HeaterPreview } from './HeaterPlanner'
import { PAD, VenueBase, VenueDefs } from './VenueBase'

export interface Layers {
  heat: boolean
  smoke: boolean
  sides: boolean
  labels: boolean
}

interface Props {
  view: EventView
  selectedTable: string | null
  onSelectTable: (id: string | null) => void
  highlightGuest: string | null
  pulseTables: Set<string>
  freshGuests: Set<string>
  movedGuests: Set<string>
  /** the weather badge opens the Night watch tab */
  onWeatherClick?: () => void
  /** a heater layout being tried in the Heaters tab: ghost heaters + its heat-map */
  heaterPreview?: HeaterPreview | null
  onClearPreview?: () => void
}

const TABLE_R = 1.55
function seatRadius(t: Table) { return t.seats > 10 ? 2.55 : 2.35 }

export function seatPos(t: Table, i: number): [number, number] {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / t.seats
  const r = seatRadius(t)
  return [t.x + r * Math.cos(a), t.y + r * Math.sin(a)]
}

export default function VenueMap(props: Props) {
  const { view, selectedTable, onSelectTable, highlightGuest, pulseTables, freshGuests, movedGuests, onWeatherClick, heaterPreview, onClearPreview } = props
  const { venue } = view.event
  const plan = view.plan
  const metrics = heaterPreview?.derived.tableMetrics ?? view.derived.tableMetrics
  const heatGrid = heaterPreview?.derived.heatGrid ?? view.derived.heatGrid
  const [layers, setLayers] = useState<Layers>({ heat: true, smoke: true, sides: true, labels: true })
  const [hover, setHover] = useState<{ id: string; x: number; y: number } | null>(null)
  const wrap = useRef<HTMLDivElement>(null)

  const guests = useMemo(() => new Map(view.event.guests.map((g) => [g.id, g])), [view.event.guests])

  // Seat every guest at a stable slot: families contiguous, in household order.
  const slots = useMemo(() => {
    const out = new Map<string, { x: number; y: number; table: string }>()
    if (!plan) return out
    const byTable = new Map<string, Guest[]>()
    for (const [gid, tid] of Object.entries(plan.assignment)) {
      const g = guests.get(gid)
      if (!g || g.rsvp !== 'yes') continue
      if (!byTable.has(tid)) byTable.set(tid, [])
      byTable.get(tid)!.push(g)
    }
    for (const t of venue.tables) {
      const list = (byTable.get(t.id) || []).sort((a, b) => a.household.localeCompare(b.household) || a.id.localeCompare(b.id))
      list.forEach((g, i) => {
        const [x, y] = seatPos(t, i % t.seats)
        out.set(g.id, { x, y, table: t.id })
      })
    }
    return out
  }, [plan, guests, venue.tables])

  const tableOrder = useMemo(() => {
    // fill order for the "seating wave": front row first, outward from the aisle
    const sorted = [...venue.tables].sort((a, b) => a.y - b.y || Math.abs(a.x - venue.width / 2) - Math.abs(b.x - venue.width / 2))
    return new Map(sorted.map((t, i) => [t.id, i]))
  }, [venue.tables, venue.width])

  const used = useMemo(() => {
    const m: Record<string, number> = {}
    for (const s of slots.values()) m[s.table] = (m[s.table] || 0) + 1
    return m
  }, [slots])

  const vb = `${-PAD} ${-PAD} ${venue.width + PAD * 2} ${venue.height + PAD * 2}`
  const hl = highlightGuest ? slots.get(highlightGuest) : undefined
  const hoverTable = hover ? venue.tables.find((t) => t.id === hover.id) : undefined
  // what the seating assumes: the forecast hour when we have one, else the venue's defaults
  const planned = view.event.weather?.planned
  const fog = view.event.weather?.fog
  const wind = planned?.wind ?? venue.wind

  function onEnter(e: React.MouseEvent, id: string) {
    const r = wrap.current?.getBoundingClientRect()
    if (!r) return
    setHover({ id, x: e.clientX - r.left, y: e.clientY - r.top })
  }

  return (
    <div className={`map-wrap${heaterPreview ? ' has-preview' : ''}`} ref={wrap}>
      <svg className="venue-svg" viewBox={vb} preserveAspectRatio="xMidYMid meet" onClick={() => onSelectTable(null)} role="img"
        aria-label={`Seating map of ${venue.name}`}>
        <VenueDefs />
        <VenueBase venue={venue} heatGrid={heatGrid} showHeat={layers.heat} showSmoke={layers.smoke} showLabels={layers.labels}
          dimHeaters={!!heaterPreview?.replacing} />

        {/* heaters being tried in the planner */}
        {heaterPreview?.positions.map((p, i) => (
          <g key={`${p.x}-${p.y}`} className="ghost-heater" style={{ animationDelay: `${i * 70}ms` }} pointerEvents="none">
            <circle cx={p.x} cy={p.y} r={4.6} fill="url(#heaterGlow)" opacity={0.55} />
            <circle cx={p.x} cy={p.y} r={2.2} className="ghost-ring" />
            <circle cx={p.x} cy={p.y} r={0.6} className="ghost-dot" />
          </g>
        ))}

        {/* tables */}
        {venue.tables.map((t) => {
          const m = metrics[t.id]
          const sel = selectedTable === t.id
          const pulse = pulseTables.has(t.id)
          return (
            <g key={t.id} className={`tbl${sel ? ' is-selected' : ''}${pulse ? ' is-pulse' : ''}`}
              role="button" tabIndex={0} aria-pressed={sel}
              aria-label={`Table ${t.label}, feels ${fmtC(m.feelsC)}, ${m.band}${used[t.id] ? `, ${used[t.id]} of ${t.seats} seated` : ''}`}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectTable(sel ? null : t.id) } }}
              onClick={(e) => { e.stopPropagation(); onSelectTable(sel ? null : t.id) }}
              onMouseEnter={(e) => onEnter(e, t.id)} onMouseMove={(e) => onEnter(e, t.id)} onMouseLeave={() => setHover(null)}>
              <circle cx={t.x} cy={t.y} r={seatRadius(t) + 0.75} fill="transparent" />
              <circle cx={t.x} cy={t.y} r={seatRadius(t) + 1.05} className="tbl-focus" />
              {pulse && <circle cx={t.x} cy={t.y} r={seatRadius(t) + 0.6} className="pulse-ring" />}
              {sel && <circle cx={t.x} cy={t.y} r={seatRadius(t) + 0.8} className="sel-ring" />}
              {Array.from({ length: t.seats }).map((_, i) => {
                const [x, y] = seatPos(t, i)
                return <circle key={i} cx={x} cy={y} r={0.36} className="seat-empty" />
              })}
              <circle cx={t.x} cy={t.y} r={TABLE_R} fill="#151d36" stroke={heatColor(m.feelsC)} strokeWidth={0.26}
                className={m.band === 'cozy' ? 'tbl-cozy' : undefined} />
              {t.vip && <circle cx={t.x} cy={t.y} r={TABLE_R + 0.32} fill="none" stroke="#f5c15a" strokeWidth={0.14} strokeDasharray="0.25 0.2" />}
              {layers.labels && (
                <text x={t.x} y={t.y + 0.5} className="tbl-num" textAnchor="middle">{t.label}</text>
              )}
              {t.wheelchairSlots > 0 && layers.labels && (
                <g transform={`translate(${t.x + 1.1} ${t.y - 1.1})`}>
                  <circle r={0.5} fill="#1f3a6b" stroke="#9cc6ff" strokeWidth={0.08} />
                  <text y={0.28} className="wc-badge" textAnchor="middle">♿</text>
                </g>
              )}
            </g>
          )
        })}

        {/* guests (keyed by id so they glide between tables when a plan changes) */}
        <g className="guest-layer">
          {[...slots.entries()].map(([gid, s], i) => {
            const g = guests.get(gid)!
            const fresh = freshGuests.has(gid)
            const moved = movedGuests.has(gid)
            return (
              <circle key={gid} r={0.36} cx={0} cy={0}
                className={`gdot${fresh ? ' is-fresh' : ''}${moved ? ' is-moved' : ''}`}
                fill={layers.sides ? SIDE_COLOR[g.side] : '#e9dfcc'}
                style={{
                  transform: `translate(${s.x}px, ${s.y}px)`,
                  transitionDelay: moved ? `${(i % 6) * 60}ms` : undefined,
                  animationDelay: fresh ? undefined : `${(tableOrder.get(s.table) ?? 0) * 38 + (i % 10) * 14}ms`,
                }} />
            )
          })}
        </g>

        {hl && (
          <g pointerEvents="none">
            <circle cx={hl.x} cy={hl.y} r={0.9} className="hl-ring" />
            <circle cx={hl.x} cy={hl.y} r={0.5} fill="none" stroke="#fff" strokeWidth={0.12} />
          </g>
        )}
      </svg>

      {/* overlays */}
      <div className="map-layers">
        {(['heat', 'smoke', 'sides', 'labels'] as const).map((k) => (
          <button key={k} aria-pressed={layers[k]} className={`chip${layers[k] ? ' is-on' : ''}`} onClick={() => setLayers({ ...layers, [k]: !layers[k] })}>
            {k === 'heat' ? '🌡 Heat' : k === 'smoke' ? '💨 Smoke' : k === 'sides' ? '◐ Sides' : 'Aa Labels'}
          </button>
        ))}
      </div>

      {heaterPreview && (
        <div className="map-preview">
          <span className="map-preview-dot" />
          <span>Previewing <b>{heaterPreview.label}</b></span>
          {onClearPreview && <button className="icon-btn" onClick={onClearPreview} aria-label="Stop previewing">✕</button>}
        </div>
      )}

      <div className="map-legend">
        <div className="lg-block">
          <div className="legend-title">{heaterPreview ? 'Feels-like (preview)' : 'Feels-like tonight'}</div>
          <div className="legend-ramp" />
          <div className="legend-ticks"><span>8°</span><span>13°</span><span>17°</span><span>21°C</span></div>
        </div>
        <div className="lg-items">
          <span><i style={{ background: SIDE_COLOR.bride }} />Bride</span>
          <span><i style={{ background: SIDE_COLOR.groom }} />Groom</span>
          <span><i style={{ background: SIDE_COLOR.both }} />Both</span>
          <span><i className="hollow" />Free seat</span>
        </div>
        <div className="lg-items lg-extra">
          <span><i style={{ background: '#ffcf7a', boxShadow: '0 0 6px #ffb347' }} />Heater</span>
          <span>🔥 Angithi</span>
          <span style={{ color: '#9cc6ff' }}>❄ Draught</span>
        </div>
      </div>

      <button type="button" className={`map-wind${onWeatherClick ? ' is-link' : ''}${planned?.drill ? ' is-drill' : ''}`} onClick={onWeatherClick}
        title={planned?.drill ? `Drill (${drillText(planned.drill)}): the seating is based on this drill, not the real forecast` : planned ? 'Open Night watch: the hour-by-hour forecast' : `Wind ${wind?.label ?? ''}`}>
        <svg viewBox="-12 -12 24 24" width={34} height={34}>
          <circle r={11} fill="rgba(11,16,32,.7)" stroke="#2c3a5e" />
          <text y={-5.5} textAnchor="middle" className="compass-n">N</text>
          <g transform={`rotate(${(wind?.fromDeg ?? 0) + 180})`}>
            <path d="M0 -7 L2.6 1 L0 -0.8 L-2.6 1 Z" fill="#9cc6ff" />
          </g>
        </svg>
        <div>
          {planned ? (
            <>
              <b>{planned.drill ? 'Drill · ' : ''}Feels {planned.ambientC}°C at {hourLabel(planned.hour)}</b>
              <span>{planned.wind.label} {fmtKmh(planned.wind.kmh)}</span>
            </>
          ) : (
            <>
              <b>{venue.ambientC}°C outside</b>
              <span>{venue.wind?.label} · {venue.wind?.kmh} km/h</span>
            </>
          )}
        </div>
        {planned && fog && <span className="map-fog">fog after {hourLabel(fog.hour)}</span>}
      </button>

      {hover && hoverTable && (
        <div className="map-tip" style={{ left: Math.min(hover.x + 14, (wrap.current?.clientWidth ?? 9999) - 220), top: hover.y + 14 }}>
          <b>Table {hoverTable.label}</b>{hoverTable.vip ? ' · VIP' : ''}{hoverTable.wheelchairSlots ? ' · ♿' : ''}
          <div>
            <span className="tip-temp" style={{ color: heatColor(metrics[hoverTable.id].feelsC) }}>
              feels {fmtC(metrics[hoverTable.id].feelsC)}
            </span>{' '}{metrics[hoverTable.id].band}
            {metrics[hoverTable.id].smoke >= 0.25 ? ' · smoky' : ''}
          </div>
          <div className="muted">{used[hoverTable.id] || 0}/{hoverTable.seats} seated</div>
        </div>
      )}
    </div>
  )
}
