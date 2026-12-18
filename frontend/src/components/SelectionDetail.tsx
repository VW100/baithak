import { useEffect, useRef } from 'react'
import type { EventView } from '../types'
import { groupByHousehold, tableGuests } from '../lib/guests'
import { heatColor, SIDE_COLOR, SIDE_LABEL } from '../lib/colors'
import { fmtC } from '../lib/format'
import { featureLabel } from './VenueBase'
import GuestIcons from './GuestIcons'
import { scrollBehavior } from '../lib/motion'

interface Props {
  view: EventView
  tableId: string
  highlightGuest: string | null
  onPickGuest: (gid: string) => void
}

export default function SelectionDetail({ view, tableId, highlightGuest, onPickGuest }: Props) {
  const t = view.event.venue.tables.find((x) => x.id === tableId)
  const m = view.derived.tableMetrics[tableId]
  const plan = view.plan
  const hlRef = useRef<HTMLLIElement>(null)
  useEffect(() => { hlRef.current?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() }) }, [highlightGuest, tableId])
  if (!t || !m) return null
  const ids = tableGuests(view, tableId)
  const groups = groupByHousehold(view, ids)
  const features = view.event.venue.features
  const hh = new Map(view.event.households.map((h) => [h.id, h]))
  return (
    <div className="detail">
      <div className="detail-head">
        <div>
          <div className="eyebrow">Selected table</div>
          <h3>Table {t.label}</h3>
          <div className="badges">
            {t.vip && <span className="pill pill-gold">VIP</span>}
            {t.wheelchairSlots > 0 && <span className="pill pill-blue">♿ {t.wheelchairSlots} wheelchair spots</span>}
            {m.smoke >= 0.25 && <span className="pill pill-grey">💨 in angithi smoke</span>}
            {m.noise >= 0.45 && <span className="pill pill-violet">♪ loud (near DJ)</span>}
          </div>
        </div>
        <div className="detail-temp" style={{ color: heatColor(m.feelsC) }}>
          <b>{fmtC(m.feelsC)}</b>
          <span>feels like · {m.band}</span>
        </div>
      </div>
      <div className="facts">
        <div><span>Nearest warmth</span><b>{featureLabel(features, m.nearestHeat.id)} · {Math.round(m.nearestHeat.m)} m</b></div>
        <div><span>Nearest gate</span><b>{featureLabel(features, m.nearestGate.id)} · {Math.round(m.nearestGate.m)} m</b></div>
        <div><span>Stage · Washrooms</span><b>{Math.round(m.dist.stage)} m · {Math.round(m.dist.washroom)} m</b></div>
        <div><span>Seated</span><b>{ids.length}/{t.seats}</b></div>
      </div>
      {!plan && <p className="muted">Nobody is seated yet. Press <b>Seat everyone</b>.</p>}
      {groups.map((grp) => {
        const unit = plan?.unitOfGuest[grp.guests[0].id]
        const reasons = (unit && plan?.evaluation.reasons[unit]) || []
        const side = hh.get(grp.householdId)?.side ?? grp.guests[0].side
        return (
          <div key={grp.householdId} className="hh">
            <div className="hh-head">
              <span className="side-dot" style={{ background: SIDE_COLOR[side] }} title={SIDE_LABEL[side]} />
              <b>{grp.label}</b>
              <span className="muted small">{grp.guests.length}</span>
            </div>
            <ul className="hh-guests">
              {grp.guests.map((g) => (
                <li key={g.id} ref={g.id === highlightGuest ? hlRef : undefined}
                  className={g.id === highlightGuest ? 'is-hl' : undefined} onClick={() => onPickGuest(g.id)}>
                  <span className="g-name">{g.name}{g.late && <span className="pill pill-new tiny">late RSVP</span>}</span>
                  <span className="g-rel">{g.relation}</span>
                  <GuestIcons g={g} />
                </li>
              ))}
            </ul>
            {reasons.length > 0 && (
              <div className="why">
                <div className="why-title">Why here?</div>
                <ul>
                  {reasons.map((r, i) => {
                    const ok = r.startsWith('✓'); const bad = r.startsWith('✗')
                    return <li key={i} className={ok ? 'why-ok' : bad ? 'why-bad' : undefined}>{ok || bad ? r.slice(1).trim() : r}</li>
                  })}
                </ul>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}
