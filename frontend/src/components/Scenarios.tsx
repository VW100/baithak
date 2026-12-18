import type { Scenario } from '../types'

const ICON: Record<string, string> = { add: '🚗', update: '🩹', remove: '📚' }

export default function Scenarios({ scenarios, busy, onApply }: { scenarios: Scenario[]; busy: boolean; onApply: (s: Scenario) => void }) {
  if (!scenarios.length) return null
  return (
    <section className="section">
      <div className="section-head">
        <h4>Last-minute changes</h4>
        <span className="muted small">Phone's buzzing. Re-seat without starting over.</span>
      </div>
      <div className="scenarios">
        {scenarios.map((s) => {
          const kind = s.add ? 'add' : s.update ? 'update' : 'remove'
          return (
            <div key={s.id} className="scenario">
              <div className="scenario-ico">{ICON[kind]}</div>
              <div className="scenario-body">
                <div className="scenario-title">{s.title}</div>
                <div className="scenario-detail">{s.detail}</div>
              </div>
              <button className="btn btn-small" disabled={busy} onClick={() => onApply(s)}>Apply &amp; re-seat</button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
