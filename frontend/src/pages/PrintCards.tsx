import { useEffect, useMemo, useState } from 'react'
import type { EventView, Guest } from '../types'
import { api, errorText, isNotFound } from '../api'
import NotFoundWedding from '../components/NotFoundWedding'
import { groupByHousehold, tableGuests } from '../lib/guests'
import { navigate } from '../lib/router'
import { fmtC, fmtInt } from '../lib/format'
import { hourLabel } from '../lib/weather'
import { COZY_C } from '../lib/climate'
import { coldestInWindow, conditionsOf, isColdVulnerable, metricsAt } from '../lib/impact'
import { useTitle } from '../lib/title'

type Sheet = 'cards' | 'caterer'
/** guest-facing words for how warm a table is (no numbers on a table card) */
const BAND_WORD: Record<string, string> = { cozy: 'Warm spot', okay: 'Comfortable', chilly: 'Keep a shawl' }

interface Row {
  id: string; label: string; guests: number; veg: number; jain: number; nonveg: number; baby: number
  kids: number; infants: number; wheelchairs: number; elders: number; feelsC: number
}

function count(gs: Guest[], f: (g: Guest) => boolean) { return gs.reduce((n, g) => n + (f(g) ? 1 : 0), 0) }

function useRows(view: EventView | null): Row[] {
  return useMemo(() => {
    if (!view?.plan) return []
    const gm = new Map(view.event.guests.map((g) => [g.id, g]))
    const ev = view.plan.evaluation.tables
    return view.event.venue.tables.map((t) => {
      const gs = tableGuests(view, t.id).map((id) => gm.get(id)).filter((g): g is Guest => !!g && g.rsvp === 'yes')
      return {
        id: t.id, label: t.label, guests: gs.length,
        veg: count(gs, (g) => (g.diet ?? 'veg') === 'veg'), jain: count(gs, (g) => g.diet === 'jain'),
        nonveg: count(gs, (g) => g.diet === 'nonveg'), baby: count(gs, (g) => g.diet === 'baby'),
        kids: count(gs, (g) => g.age === 'child'), infants: count(gs, (g) => g.age === 'infant'),
        wheelchairs: count(gs, (g) => g.needs.includes('wheelchair')),
        elders: count(gs, (g) => g.age === 'elder' || g.age === 'infant'),
        // the plan's own number: the feels-like it was seated for
        feelsC: ev[t.id]?.feelsC ?? view.derived.tableMetrics[t.id]?.feelsC ?? 0,
      }
    }).filter((r) => r.guests > 0)
  }, [view])
}

/** Shawls per table for the coldest forecast hour: elders, babies and anyone who feels the cold, at tables below 17°C. */
function ShawlDesk({ view }: { view: EventView }) {
  const plan = view.plan!
  const coldest = coldestInWindow(view)
  const m = coldest ? metricsAt(view, conditionsOf(coldest)) : view.derived.tableMetrics
  const gm = new Map(view.event.guests.map((g) => [g.id, g]))
  const need = new Map<string, number>()
  for (const [gid, t] of Object.entries(plan.assignment)) {
    const g = gm.get(gid)
    if (!g || g.rsvp !== 'yes' || !isColdVulnerable(g) || !m[t] || m[t].feelsC >= COZY_C) continue
    need.set(t, (need.get(t) ?? 0) + 1)
  }
  const label = new Map(view.event.venue.tables.map((t) => [t.id, t.label]))
  const list = [...need.entries()].map(([t, n]) => ({ t, n, label: label.get(t) ?? t, feels: m[t].feelsC }))
    .sort((a, b) => a.feels - b.feels)
  const total = list.reduce((k, x) => k + x.n, 0)
  return (
    <section className="ct-shawl">
      <div className="ct-shawl-head">
        <h3>Shawl desk</h3>
        {total > 0 && <span className="ct-shawl-total"><b>{total}</b> shawl{total === 1 ? '' : 's'} in all</span>}
      </div>
      <p className="ct-sub">
        {coldest
          ? <>For the coldest hour of the night: {hourLabel(coldest.hour)}, feels {coldest.feelsC}°C by the forecast. </>
          : <>For tonight's {view.event.venue.ambientC}°C. </>}
        One for each elder, baby or guest who feels the cold at a table below {COZY_C}°C.
      </p>
      {list.length ? (
        <ul className="ct-shawl-list">
          {list.map((x) => (
            <li key={x.t}>Keep <b>{x.n}</b> shawl{x.n === 1 ? '' : 's'} at <b>Table {x.label}</b> <span>({x.feels.toFixed(1)}°C)</span></li>
          ))}
        </ul>
      ) : <p className="ct-shawl-none">No shawls needed at the coldest hour: every elder and baby is at a table of {COZY_C}°C or more.</p>}
    </section>
  )
}

function CatererSheet({ view, rows }: { view: EventView; rows: Row[] }) {
  const sum = (k: keyof Row) => rows.reduce((n, r) => n + (r[k] as number), 0)
  const planned = view.event.weather?.planned
  // coldest first, split into three rounds
  const byCold = [...rows].sort((a, b) => a.feelsC - b.feelsC)
  const size = Math.ceil(byCold.length / 3)
  const rounds = [0, 1, 2].map((i) => byCold.slice(i * size, (i + 1) * size)).filter((r) => r.length)
  const cols: { k: keyof Row; label: string; title?: string }[] = [
    { k: 'guests', label: 'Guests' }, { k: 'veg', label: 'Veg' }, { k: 'jain', label: 'Jain', title: 'No onion, no garlic, no root vegetables' },
    { k: 'nonveg', label: 'Non-veg' }, { k: 'baby', label: 'Baby food' }, { k: 'kids', label: 'Kids' },
    { k: 'infants', label: 'High chairs' }, { k: 'wheelchairs', label: '♿ spots used' },
  ]
  return (
    <div className="ct-paper">
      <div className="ct-head">
        <div>
          <div className="ct-eyebrow">Caterer sheet</div>
          <h2>{view.event.name}</h2>
          <div className="ct-sub">{view.event.subtitle} · {view.event.venue.name} · plan v{view.plan!.version}</div>
        </div>
        <div className="ct-totals">
          <span><b>{fmtInt(sum('guests'))}</b> plates</span>
          <span><b>{fmtInt(sum('veg'))}</b> veg</span>
          <span><b>{fmtInt(sum('jain'))}</b> Jain</span>
          <span><b>{fmtInt(sum('nonveg'))}</b> non-veg</span>
          <span><b>{fmtInt(sum('infants'))}</b> high chairs</span>
        </div>
      </div>

      <div className="ct-scroll">
      <table className="ct-table">
        <thead>
          <tr><th>Table</th>{cols.map((c) => <th key={c.k} title={c.title}>{c.label}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="ct-tno">{r.label}</td>
              {cols.map((c) => <td key={c.k} className={(r[c.k] as number) === 0 ? 'is-zero' : undefined}>{r[c.k] as number}</td>)}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td>Total</td>{cols.map((c) => <td key={c.k}>{fmtInt(sum(c.k))}</td>)}</tr>
        </tfoot>
      </table>
      </div>
      <p className="ct-foot">Jain: no onion, garlic or root vegetables. Baby food: mashed dal-rice, nothing spicy. Zero shown faint so the counts stand out.</p>

      <ShawlDesk view={view} />

      <section className="ct-chai">
        <h3>Chai &amp; soup rounds</h3>
        <p className="ct-sub">Send hot drinks to the coldest tables first{planned ? `. Feels-like at ${hourLabel(planned.hour)}, as the plan was seated` : ''}; about 20 minutes between rounds.</p>
        <div className="ct-rounds">
          {rounds.map((rs, i) => {
            const elders = rs.reduce((n, r) => n + r.elders, 0)
            const guests = rs.reduce((n, r) => n + r.guests, 0)
            return (
              <div key={i} className="ct-round">
                <div className="ct-round-head">
                  <b>Round {i + 1}</b>
                  <span>{i === 0 ? 'first, coldest' : i === 1 ? '+20 min' : '+40 min'}</span>
                </div>
                <div className="ct-round-meta">{rs.length} tables · {guests} guests · {elders} elder{elders === 1 ? '' : 's'} &amp; bab{elders === 1 ? 'y' : 'ies'}</div>
                <ul>
                  {rs.map((r) => (
                    <li key={r.id}><span className="ct-chip">T{r.label}</span><span>{fmtC(r.feelsC)}</span>{r.elders > 0 && <span className="ct-eld">{r.elders} 👵👶</span>}</li>
                  ))}
                </ul>
              </div>
            )
          })}
        </div>
      </section>
    </div>
  )
}

export default function PrintCards({ id, sheet = 'cards' }: { id: string; sheet?: Sheet }) {
  const [view, setView] = useState<EventView | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => { api.getEvent(id).then(setView).catch((e) => { setMissing(isNotFound(e)); setErr(errorText(e)) }) }, [id])
  const rows = useRows(view)
  useTitle(`${sheet === 'caterer' ? 'Caterer sheet' : 'Table cards'} · ${view?.event.name ?? 'Baithak'}`)
  if (err && missing) return <NotFoundWedding />
  if (err) return <div className="center-page"><p>{err}</p><button className="btn" onClick={() => navigate(`/e/${id}`)}>Back</button></div>
  if (!view) return <div className="center-page"><p className="muted">Preparing the sheets…</p></div>
  if (!view.plan) return <div className="center-page"><p>Seat everyone first, then print the cards.</p><button className="btn" onClick={() => navigate(`/e/${id}`)}>Back</button></div>
  const tables = view.event.venue.tables.filter((t) => tableGuests(view, t.id).length > 0)
  return (
    <div className={`print-page sheet-${sheet}`}>
      <div className="print-bar no-print">
        <button className="btn btn-ghost btn-small" onClick={() => navigate(`/e/${id}`)}>← Back to planner</button>
        <div className="seg" role="tablist" aria-label="What to print">
          <button role="tab" aria-selected={sheet === 'cards'} className={sheet === 'cards' ? 'is-on' : undefined} onClick={() => navigate(`/e/${id}/print`)}>Table cards</button>
          <button role="tab" aria-selected={sheet === 'caterer'} className={sheet === 'caterer' ? 'is-on' : undefined} onClick={() => navigate(`/e/${id}/caterer`)}>Caterer sheet</button>
        </div>
        <span className="muted small print-hint">{sheet === 'cards' ? `${tables.length} table cards · prints two to an A4 row` : `${rows.length} tables · A4, black on white`}</span>
        <button className="btn btn-small" onClick={() => window.print()}>⎙ Print</button>
      </div>
      {sheet === 'caterer' ? <CatererSheet view={view} rows={rows} /> : (
        <div className="print-grid">
          {tables.map((t) => {
            const groups = groupByHousehold(view, tableGuests(view, t.id))
            const m = view.derived.tableMetrics[t.id]
            return (
              <div key={t.id} className="pcard">
                <div className="pcard-top">
                  <span className="pcard-event">{view.event.name}</span>
                  <span className="pcard-temp">{BAND_WORD[m.band] ?? ''}</span>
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
      )}
    </div>
  )
}
