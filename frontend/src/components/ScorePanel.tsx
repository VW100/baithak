import type { CardKey, Plan } from '../types'
import { fmtInt, fmtSecs } from '../lib/format'

const CARD_ICON: Record<CardKey, string> = {
  seated: '🪑', warm: '🔥', feuds: '⚔️', wheelchair: '♿', smoke: '🫁', hearing: '🦻', wishes: '💌', harmony: '🤝',
}

function scoreWord(s: number) {
  if (s >= 95) return 'Shaandaar'
  if (s >= 88) return 'Bahut badhiya'
  if (s >= 75) return 'Theek-thaak'
  return 'Needs work'
}

export default function ScorePanel({ plan }: { plan: Plan }) {
  const e = plan.evaluation
  const r = 40
  const circ = 2 * Math.PI * r
  const statLine = [
    plan.stats?.families ? `${fmtInt(plan.stats.families)} families` : null,
    plan.stats?.variables ? `${fmtInt(plan.stats.variables)} decisions` : null,
    plan.solveMs ? `solved in ${fmtSecs(plan.solveMs)}` : null,
    plan.portfolio && plan.portfolio.length > 1 ? `best of ${plan.portfolio.length} parallel runs` : null,
  ].filter(Boolean).join(' · ')
  const quality = plan.status === 'OPTIMAL' ? 'proven optimal'
    : plan.status === 'MANUAL' ? 'edited by hand'
      : plan.status === 'RESTORED' ? (plan.changeSummary ?? 'restored from an earlier version')
      : plan.gapPct <= 5 ? `within ${plan.gapPct.toFixed(1)}% of the proven best`
        : 'stopped at the time limit (not proven optimal)'
  return (
    <div className="score">
      <div className="score-top">
        <svg width={104} height={104} viewBox="0 0 104 104" className="score-ring">
          <circle cx={52} cy={52} r={r} fill="none" stroke="#232d4d" strokeWidth={9} />
          <circle cx={52} cy={52} r={r} fill="none" stroke="url(#scoreGrad)" strokeWidth={9} strokeLinecap="round"
            strokeDasharray={`${(circ * e.score) / 100} ${circ}`} transform="rotate(-90 52 52)" style={{ transition: 'stroke-dasharray .9s ease' }} />
          <defs>
            <linearGradient id="scoreGrad" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#ffcf7a" /><stop offset="100%" stopColor="#ff7a45" />
            </linearGradient>
          </defs>
          <text x={52} y={57} textAnchor="middle" className="score-num">{e.score}</text>
          <text x={52} y={73} textAnchor="middle" className="score-of">/ 100</text>
        </svg>
        <div className="score-meta">
          <div className="eyebrow">Plan v{plan.version} comfort score</div>
          <div className="score-word">{scoreWord(e.score)}</div>
          <div className="muted small">{statLine}</div>
          <div className="small quality">{plan.status === 'OPTIMAL' ? '✓ ' : ''}{quality}</div>
        </div>
      </div>
      {e.violations.length > 0 && (
        <div className="alert alert-bad">
          <b>{e.violations.length} hard rule{e.violations.length > 1 ? 's' : ''} broken</b>
          <ul>{e.violations.slice(0, 4).map((v, i) => <li key={i}>{v.text}</li>)}</ul>
        </div>
      )}
      <div className="cards">
        {e.cards.map((c) => {
          const pct = c.total ? c.value / c.total : 1
          const full = c.value === c.total
          return (
            <div key={c.key} className="card-row" title={c.extra}>
              <span className="card-ico">{CARD_ICON[c.key]}</span>
              <div className="card-body">
                <div className="card-line">
                  <span className="card-label">{c.label}</span>
                  <span className={`card-val${full ? ' is-full' : ''}`}>{fmtInt(c.value)}<span className="muted">/{fmtInt(c.total)}</span></span>
                </div>
                <div className="bar"><i style={{ width: `${pct * 100}%` }} className={full ? 'is-full' : pct < 0.7 ? 'is-low' : ''} /></div>
                {c.extra && <div className="card-extra">{c.extra}</div>}
              </div>
            </div>
          )
        })}
      </div>
      {plan.vsHandMade && plan.vsHandMade.rows.length > 0 && (
        <div className="vs-hand" aria-label="Compared with a hand-made chart">
          <div className="eyebrow">Versus a hand-made chart</div>
          <div className="vs-head"><span /><span>by hand</span><span>Baithak</span></div>
          {plan.vsHandMade.rows.slice(0, 4).map((r) => (
            <div key={r.key} className="vs-row">
              <span>{r.label}</span><b className="vs-bad">{r.handMade}</b><b className="vs-good">{r.baithak}</b>
            </div>
          ))}
          <div className="vs-foot">{plan.vsHandMade.label} · score {plan.vsHandMade.score} vs {plan.evaluation.score}</div>
        </div>
      )}
      {plan.narrative && (
        <blockquote className="narrative">
          <div className="eyebrow">Host summary · written by Amazon Nova</div>
          <p>{plan.narrative}</p>
        </blockquote>
      )}
    </div>
  )
}
