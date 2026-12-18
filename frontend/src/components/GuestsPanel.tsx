import { useMemo, useState } from 'react'
import type { EventView, Guest } from '../types'
import { SIDE_COLOR } from '../lib/colors'
import { fmtInt } from '../lib/format'
import GuestIcons from './GuestIcons'

type Filter = 'all' | 'elder' | 'infant' | 'wheelchair' | 'smoke_sensitive' | 'hearing' | 'late'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'elder', label: '👵 Elders' },
  { key: 'infant', label: '👶 Infants' },
  { key: 'wheelchair', label: '♿ Wheelchair' },
  { key: 'smoke_sensitive', label: '🫁 Asthma' },
  { key: 'hearing', label: '🦻 Hearing' },
  { key: 'late', label: '✦ Late RSVPs' },
]

function matches(g: Guest, f: Filter) {
  switch (f) {
    case 'all': return true
    case 'elder': case 'infant': return g.age === f
    case 'late': return !!g.late
    default: return g.needs.includes(f)
  }
}

export default function GuestsPanel({ view, highlightGuest, onPickGuest }: { view: EventView; highlightGuest: string | null; onPickGuest: (gid: string) => void }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const plan = view.plan
  const tl = useMemo(() => new Map(view.event.venue.tables.map((t) => [t.id, t.label])), [view.event.venue.tables])
  const counts = useMemo(() => {
    const c: Record<Filter, number> = { all: 0, elder: 0, infant: 0, wheelchair: 0, smoke_sensitive: 0, hearing: 0, late: 0 }
    for (const g of view.event.guests) if (g.rsvp === 'yes') for (const f of FILTERS) if (matches(g, f.key)) c[f.key]++
    return c
  }, [view.event.guests])
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const hh = new Map(view.event.households.map((h) => [h.id, h]))
    const out: { id: string; label: string; side: Guest['side']; guests: Guest[] }[] = []
    const idx = new Map<string, number>()
    for (const g of view.event.guests) {
      if (!matches(g, filter)) continue
      const h = hh.get(g.household)
      if (needle && !g.name.toLowerCase().includes(needle) && !(h?.label.toLowerCase().includes(needle)) && !g.relation.toLowerCase().includes(needle)) continue
      if (!idx.has(g.household)) { idx.set(g.household, out.length); out.push({ id: g.household, label: h?.label ?? g.household, side: h?.side ?? g.side, guests: [] }) }
      out[idx.get(g.household)!].guests.push(g)
    }
    return out
  }, [view.event.guests, view.event.households, q, filter])
  const shown = groups.reduce((n, g) => n + g.guests.length, 0)

  return (
    <div className="panel-body">
      <input className="input" placeholder="Search guests, families, relations…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="filters">
        {FILTERS.map((f) => (counts[f.key] > 0 || f.key === 'all') && (
          <button key={f.key} className={`chip chip-small${filter === f.key ? ' is-on' : ''}`} onClick={() => setFilter(f.key)}>
            {f.label} <span className="muted">{fmtInt(counts[f.key])}</span>
          </button>
        ))}
      </div>
      <div className="muted small list-count">{fmtInt(shown)} guests in {fmtInt(groups.length)} families</div>
      <div className="glist">
        {groups.map((grp) => {
          const tid = plan?.assignment[grp.guests.find((g) => g.rsvp === 'yes')?.id ?? '']
          return (
            <div key={grp.id} className="gfam">
              <div className="gfam-head" onClick={() => onPickGuest(grp.guests[0].id)}>
                <span className="side-dot" style={{ background: SIDE_COLOR[grp.side] }} />
                <span className="gfam-label">{grp.label}</span>
                {tid && <span className="tbl-badge">T{tl.get(tid)}</span>}
              </div>
              {grp.guests.map((g) => (
                <div key={g.id} className={`grow-item${g.id === highlightGuest ? ' is-hl' : ''}${g.rsvp !== 'yes' ? ' is-out' : ''}`}
                  onClick={() => g.rsvp === 'yes' && onPickGuest(g.id)}>
                  <span className="g-name">{g.name}</span>
                  {g.late && <span className="pill pill-new tiny">late</span>}
                  {g.rsvp !== 'yes' && <span className="pill tiny">not coming</span>}
                  <GuestIcons g={g} />
                </div>
              ))}
            </div>
          )
        })}
        {groups.length === 0 && <div className="empty">No guests match.</div>}
      </div>
    </div>
  )
}
