import { useState } from 'react'
import { api, errorText, MOCK } from '../api'
import { navigate } from '../lib/router'
import Logo from '../components/Logo'
import { useTitle } from '../lib/title'

const FEATURES = [
  {
    icon: '🌡',
    title: 'Micro-climate aware',
    body: 'Heaters, coal angithis, open gates and the night wind become a feels-like heat-map. Elders and infants get the warm tables, asthmatic guests stay out of the smoke.',
  },
  {
    icon: '🌙',
    title: 'Night Watch',
    body: "Plans for the real forecast and re-seats only who's affected when it turns colder or the smoke shifts. Checks every hour on the night and emails you if it moves anyone.",
  },
  {
    icon: '⚔️',
    title: 'Feuds as hard constraints',
    body: 'Pappu Chacha and Tinku Mama stay 18 m apart. Rules in plain words, turned into constraints by Amazon Nova. If two rules clash, Baithak names exactly which ones.',
  },
  {
    icon: '🔁',
    title: 'Minimal-disruption re-seating',
    body: 'The Guptas just confirmed +6, Bauji in a wheelchair. Re-seat in seconds while touching as few families as possible, and see every move.',
  },
  {
    icon: '▦',
    title: 'Find-my-seat QR for guests',
    body: 'One QR at the gate. Guests type their name and get their table, who they are sitting with, and a path from the entrance.',
  },
  {
    icon: '✦',
    title: 'Ask Baithak',
    body: '"Who is sitting near the side gate?" "Move the hostel gang somewhere warmer." An agent that reads the live plan, explains any seat and re-seats on request.',
  },
]

const AWS = [
  { name: 'AWS Amplify', what: 'hosts this app' },
  { name: 'Amazon API Gateway', what: 'HTTP API' },
  { name: 'AWS Lambda', what: 'API + CP-SAT solver' },
  { name: 'AWS Step Functions', what: '3 solvers race in parallel, then score & explain' },
  { name: 'Amazon DynamoDB', what: 'events & plan versions' },
  { name: 'Amazon Bedrock · Nova', what: 'plain-language rules & host summary' },
  { name: 'Strands Agents', what: '"Ask Baithak" agent' },
  { name: 'Amazon EventBridge Scheduler + Amazon SNS', what: 'Night Watch: hourly checks & email alerts' },
]

function HeroArt() {
  const tables = [
    [60, 70, 'warm'], [130, 62, 'warm'], [200, 70, 'okay'], [80, 140, 'okay'], [150, 135, 'warm'], [220, 142, 'cold'],
    [50, 205, 'cold'], [120, 210, 'okay'], [190, 205, 'warm'], [255, 210, 'cold'],
  ] as const
  const col = { warm: '#ffb347', okay: '#a88060', cold: '#3b6fd8' }
  return (
    <svg viewBox="0 0 300 260" className="hero-art" aria-hidden="true">
      <defs>
        <radialGradient id="hg"><stop offset="0%" stopColor="#ffcf7a" stopOpacity=".8" /><stop offset="100%" stopColor="#ff7a45" stopOpacity="0" /></radialGradient>
        <radialGradient id="cg"><stop offset="0%" stopColor="#5b8def" stopOpacity=".45" /><stop offset="100%" stopColor="#3b6fd8" stopOpacity="0" /></radialGradient>
        <clipPath id="heroCard"><rect x="6" y="6" width="288" height="248" rx="18" /></clipPath>
      </defs>
      <rect x="6" y="6" width="288" height="248" rx="18" fill="#101a31" stroke="#2c3a5e" />
      {/* the glows stay inside the card's rounded corners */}
      <g clipPath="url(#heroCard)">
        <circle cx="105" cy="100" r="70" fill="url(#hg)" className="heater-glow" />
        <circle cx="175" cy="175" r="62" fill="url(#hg)" className="heater-glow" style={{ animationDelay: '1s' }} />
        <circle cx="10" cy="210" r="80" fill="url(#cg)" />
      </g>
      <circle cx="105" cy="100" r="4" fill="#ffcf7a" />
      <circle cx="175" cy="175" r="4" fill="#ffcf7a" />
      {tables.map(([x, y, k], i) => (
        <g key={i}>
          {Array.from({ length: 8 }).map((_, s) => {
            const a = (s / 8) * Math.PI * 2
            const side = (i + s) % 3 === 0 ? '#2bb3a3' : (i + s) % 3 === 1 ? '#e8618c' : '#a99bd8'
            return <circle key={s} cx={x + Math.cos(a) * 17} cy={y + Math.sin(a) * 17} r={3.4} fill={side} className="hero-dot" style={{ animationDelay: `${i * 120 + s * 40}ms` }} />
          })}
          <circle cx={x} cy={y} r={11} fill="#151d36" stroke={col[k]} strokeWidth={2.4} />
        </g>
      ))}
      <path d="M8 196 q20 6 34 2 M8 214 q22 5 36 0 M8 232 q18 4 30 0" stroke="#9cc6ff" strokeWidth="1.6" fill="none" strokeDasharray="4 4" className="draught-line" />
    </svg>
  )
}

export default function Landing() {
  useTitle('Baithak · Winter-wedding seating, solved')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  async function open() {
    setBusy(true); setErr(null)
    try {
      const { id } = await api.createSample()
      navigate(`/e/${id}`)
    } catch (e) { setErr(errorText(e)); setBusy(false) }
  }
  return (
    <div className="landing">
      <nav className="land-nav">
        <span className="brand"><Logo /><span>Baithak</span></span>
        <span className="muted small">WeMakeDevs × AWS · WinterHacks 2026</span>
      </nav>
      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow">Shaadi season · December nights · 400 guests</div>
          <h1>Winter-wedding seating, <em>solved.</em></h1>
          <p className="lede">Keep Dadi warm. Keep the feuding uncles apart. Re-seat 400 guests in seconds when the Guptas show up with six extra.</p>
          <div className="row gap12 wrap">
            <button className="btn btn-glow btn-big" onClick={open} disabled={busy}>{busy ? 'Setting up the lawn…' : 'Open the demo wedding →'}</button>
            <button className="btn btn-ghost btn-big" onClick={() => navigate('/new')}>Plan your own lawn from a photo →</button>
          </div>
          <div className="hero-meta">
            <span className="muted small">Ananya weds Kabir · Phulkari Lawns, Amritsar · Wed 23 Dec, on the real forecast{MOCK ? ' · offline demo' : ''}</span>
          </div>
          {err && <div className="alert alert-bad small">{err}</div>}
        </div>
        <HeroArt />
      </section>
      <section className="features">
        {FEATURES.map((f) => (
          <div key={f.title} className="feature">
            <div className="feature-ico">{f.icon}</div>
            <h3>{f.title}</h3>
            <p>{f.body}</p>
          </div>
        ))}
      </section>
      <section className="aws-strip">
        <div className="eyebrow">How it runs on AWS</div>
        <div className="aws-flow">
          {AWS.map((a) => (
            <div key={a.name} className="aws-node">
              <b>{a.name}</b><span>{a.what}</span>
            </div>
          ))}
        </div>
      </section>
      <footer className="land-foot muted small">Made for families who have a seating chart, a cold lawn and at least one uncle nobody can sit next to.</footer>
    </div>
  )
}
