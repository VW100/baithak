import { useEffect, useState } from 'react'
import type { EventView } from '../types'
import { api, errorText } from '../api'
import { groupByHousehold, tableGuests } from '../lib/guests'
import { navigate } from '../lib/router'
import { fmtC } from '../lib/format'

export default function PrintCards({ id }: { id: string }) {
  const [view, setView] = useState<EventView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.getEvent(id).then(setView).catch((e) => setErr(errorText(e))) }, [id])
  if (err) return <div className="center-page"><p>{err}</p></div>
  if (!view) return <div className="center-page"><p className="muted">Preparing cards…</p></div>
  if (!view.plan) return <div className="center-page"><p>Seat everyone first, then print the cards.</p><button className="btn" onClick={() => navigate(`/e/${id}`)}>Back</button></div>
  const tables = view.event.venue.tables.filter((t) => tableGuests(view, t.id).length > 0)
  return (
    <div className="print-page">
      <div className="print-bar no-print">
        <button className="btn btn-ghost btn-small" onClick={() => navigate(`/e/${id}`)}>← Back to planner</button>
        <span className="muted small">{tables.length} table cards · A4, two per row</span>
        <button className="btn btn-small" onClick={() => window.print()}>⎙ Print</button>
      </div>
      <div className="print-grid">
        {tables.map((t) => {
          const groups = groupByHousehold(view, tableGuests(view, t.id))
          const m = view.derived.tableMetrics[t.id]
          return (
            <div key={t.id} className="pcard">
              <div className="pcard-top">
                <span className="pcard-event">{view.event.name}</span>
                <span className="pcard-temp">{fmtC(m.feelsC)} · {m.band}</span>
              </div>
              <div className="pcard-num">{t.label}</div>
              <div className="pcard-sub">Table {t.label}{t.vip ? ' · VIP' : ''}{t.wheelchairSlots ? ' · ♿ step-free' : ''}</div>
              <div className="pcard-names">
                {groups.map((g) => (
                  <div key={g.householdId} className="pcard-fam">
                    {!(g.guests.length === 1 && g.guests[0].name === g.label) && <span className="pcard-famlabel">{g.label}</span>}
                    {g.guests.map((x) => <span key={x.id}>{x.name}</span>)}
                  </div>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
