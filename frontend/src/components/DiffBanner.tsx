import { useState } from 'react'
import type { EventView } from '../types'
import { fmtInt } from '../lib/format'

export default function DiffBanner({ view, onPickGuest, onClose }: { view: EventView; onPickGuest: (gid: string) => void; onClose: () => void }) {
  const plan = view.plan!
  const [open, setOpen] = useState(false)
  const gm = new Map(view.event.guests.map((g) => [g.id, g]))
  const tl = new Map(view.event.venue.tables.map((t) => [t.id, t.label]))
  const seated = Object.keys(plan.assignment).length
  const untouched = seated - plan.moves.length - plan.newlySeated.length
  const headline = plan.changeSummary
    ?? (plan.newlySeated.length ? `Seated ${plan.newlySeated.length} more guest${plan.newlySeated.length === 1 ? '' : 's'} with minimal moves` : 'Re-seated with minimal moves')
  const drill = plan.changeSummary?.match(/^Drill \(([^)]*)\):\s*(.*)$/s)
  return (
    <div className="diff-banner">
      <div className="diff-main">
        <span className="diff-spark">✦</span>
        <div>
          {drill ? <><span className="pill pill-drill tiny">DRILL</span> <span className="diff-drill">{drill[1]}</span><b className="diff-drill-sum">{drill[2]}</b></> : <b>{headline}</b>}
          <div className="diff-stats">
            {plan.newlySeated.length > 0 && <span className="pill pill-new">+{plan.newlySeated.length} seated</span>}
            <span className="pill pill-move">{fmtInt(plan.moves.length)} moved</span>
            <span className="pill">{fmtInt(Math.max(0, untouched))} untouched</span>
            {plan.solveMs > 0 && <span className="muted small">re-solved in {(plan.solveMs / 1000).toFixed(1)} s</span>}
          </div>
        </div>
        {(plan.moves.length > 0 || plan.newlySeated.length > 0) && (
          <button className="btn btn-ghost btn-small" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'} moves</button>
        )}
        <button className="icon-btn" onClick={onClose} aria-label="Dismiss">✕</button>
      </div>
      {open && (
        <ul className="diff-list">
          {plan.newlySeated.map((g) => (
            <li key={g} onClick={() => onPickGuest(g)}>
              <span className="pill pill-new">new</span> {gm.get(g)?.name} <span className="muted">→ Table {tl.get(plan.assignment[g])}</span>
            </li>
          ))}
          {plan.moves.map((m) => (
            <li key={m.guest} onClick={() => onPickGuest(m.guest)}>
              <span className="pill pill-move">moved</span> {gm.get(m.guest)?.name} <span className="muted">Table {tl.get(m.from)} → {tl.get(m.to)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
