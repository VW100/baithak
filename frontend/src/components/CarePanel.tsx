import type { EventView, Policies } from '../types'

const POLICIES: { key: keyof Policies; icon: string; title: string; desc: string }[] = [
  { key: 'keepWarm', icon: '🔥', title: 'Keep the vulnerable warm', desc: 'Elders, infants and the cold-sensitive get the warmest feels-like tables.' },
  { key: 'wheelchairAccess', icon: '♿', title: 'Step-free for wheelchairs', desc: 'Wheelchair users only at paved-aisle tables with a free wheelchair spot.' },
  { key: 'smokeFree', icon: '🫁', title: 'Smoke-free for asthma', desc: 'Never seat asthmatic guests downwind of a coal angithi.' },
  { key: 'quietForHearing', icon: '🦻', title: 'Quiet for hearing aids', desc: 'Keep hearing-aid users away from the DJ speakers.' },
  { key: 'kidsAwayFromFire', icon: '🧒', title: 'Kids away from open fire', desc: 'Families with small children not right next to an angithi.' },
  { key: 'sideHarmony', icon: '🤝', title: 'Side harmony', desc: 'Prefer tables that are all bride-side or all groom-side.' },
]

export default function CarePanel({ view, onChange }: { view: EventView; onChange: (p: Policies) => void }) {
  const p = view.event.policies
  const v = view.event.venue
  const heaters = v.features.filter((f) => f.type === 'heater').length
  const fires = v.features.filter((f) => f.type === 'angithi').length
  const gates = v.features.filter((f) => f.type === 'gate').length
  const seats = v.tables.reduce((n, t) => n + t.seats, 0)
  const spots = v.tables.reduce((n, t) => n + t.wheelchairSlots, 0)
  return (
    <div className="panel-body">
      <div className="muted small">Always-on care rules. Each one is a constraint or a weight in the optimiser.</div>
      <div className="policies">
        {POLICIES.map((x) => (
          <label key={x.key} className={`policy${p[x.key] ? ' is-on' : ''}`}>
            <span className="policy-ico">{x.icon}</span>
            <span className="policy-body"><b>{x.title}</b><span>{x.desc}</span></span>
            <span className="switch"><input type="checkbox" role="switch" aria-checked={p[x.key]} aria-label={x.title} checked={p[x.key]} onChange={() => onChange({ ...p, [x.key]: !p[x.key] })} /><i /></span>
          </label>
        ))}
      </div>
      <div className="venue-card">
        <div className="eyebrow">The venue tonight</div>
        <b>{v.name}</b>
        <ul>
          <li>🌡 {v.ambientC}°C outside, {v.wind.label} wind ({v.wind.kmh} km/h)</li>
          <li>♨ {heaters} patio heaters · 🔥 {fires} coal angithis · ❄ {gates} open gates</li>
          <li>🪑 {v.tables.length} tables · {seats} seats · ♿ {spots} wheelchair spots</li>
        </ul>
      </div>
    </div>
  )
}
