import { useEffect, useMemo, useRef, useState } from 'react'
import type { SeatLookup, SeatMatch } from '../types'
import { api, errorText } from '../api'
import { heatColor } from '../lib/colors'
import { fmtC } from '../lib/format'
import Logo from '../components/Logo'
import { PAD, VenueBase, VenueDefs } from '../components/VenueBase'

export default function FindSeat({ id }: { id: string }) {
  const [q, setQ] = useState('')
  const [data, setData] = useState<SeatLookup | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const seq = useRef(0)

  useEffect(() => {
    // load the venue/event header even before a search
    api.seat(id, '').then(setData).catch((e) => setErr(errorText(e)))
  }, [id])

  useEffect(() => {
    const n = ++seq.current
    if (q.trim().length < 2) { setPick(null); return }
    setBusy(true)
    const t = setTimeout(() => {
      api.seat(id, q).then((d) => { if (n === seq.current) { setData(d); setPick(d.matches[0]?.guestId ?? null) } })
        .catch((e) => n === seq.current && setErr(errorText(e)))
        .finally(() => n === seq.current && setBusy(false))
    }, 280)
    return () => clearTimeout(t)
  }, [q, id])

  const matches = q.trim().length >= 2 ? data?.matches ?? [] : []
  const chosen = matches.find((m) => m.guestId === pick) ?? matches[0]

  return (
    <div className="seat-page">
      <header className="seat-head">
        <Logo size={30} />
        <div>
          <div className="eyebrow">Welcome to</div>
          <h1>{data?.event.name ?? '…'}</h1>
          <div className="muted small">{data?.event.subtitle}</div>
        </div>
      </header>
      <div className="seat-search">
        <label htmlFor="seat-q">Aaiye! Find your table</label>
        <input id="seat-q" className="input input-big" placeholder="Type your name" value={q} autoFocus autoComplete="off"
          onChange={(e) => setQ(e.target.value)} />
        {busy && <div className="muted small">Looking…</div>}
        {err && <div className="alert alert-bad small">{err}</div>}
      </div>
      {q.trim().length >= 2 && !busy && matches.length === 0 && (
        <div className="empty">No one by that name yet. Try your first name, or ask the family at the gate. 🙏</div>
      )}
      {matches.length > 1 && (
        <div className="seat-matches">
          {matches.map((m) => (
            <button key={m.guestId} className={`chip${chosen?.guestId === m.guestId ? ' is-on' : ''}`} onClick={() => setPick(m.guestId)}>{m.name}</button>
          ))}
        </div>
      )}
      {chosen && data && <SeatCard m={chosen} data={data} />}
      <footer className="seat-foot muted small">Seating by Baithak · keeps you warm, and keeps the uncles apart</footer>
    </div>
  )
}

function SeatCard({ m, data }: { m: SeatMatch; data: SeatLookup }) {
  const v = data.venue
  const ramp = v.features.find((f) => f.type === 'ramp')
  const aisle = v.features.find((f) => f.type === 'aisle')
  const start: [number, number] = ramp && 'w' in ramp ? [ramp.x + ramp.w / 2, ramp.y + ramp.h / 2] : [v.width / 2, v.height]
  const ax = aisle && 'w' in aisle ? aisle.x + aisle.w / 2 : start[0]
  const path = useMemo(() => {
    const tx = m.table.x, ty = m.table.y
    const dir = tx < ax ? 1 : -1
    return `M${start[0]} ${start[1]} L${ax} ${start[1] - 1.5} L${ax} ${ty} L${tx + dir * 2.4} ${ty}`
  }, [m.table.x, m.table.y, ax, start])
  return (
    <div className="seat-card">
      <div className="seat-card-top">
        <div>
          <div className="eyebrow">{m.name} · {m.relation}</div>
          <div className="seat-table">Table <b>{m.table.label}</b></div>
          <div className="seat-temp" style={{ color: heatColor(m.feelsC) }}>feels like {fmtC(m.feelsC)} · {m.band}</div>
        </div>
      </div>
      <svg className="seat-map" viewBox={`${-PAD} ${-PAD} ${v.width + PAD * 2} ${v.height + PAD * 2}`}>
        <VenueDefs />
        <VenueBase venue={{ ...v, ambientC: 0, nightOf: '', wind: { fromDeg: 315, kmh: 8, label: '' } }} showHeat={false} showSmoke={false} showLabels />
        {v.tables.map((t) => (
          <g key={t.id}>
            <circle cx={t.x} cy={t.y} r={1.9} fill={t.id === m.table.id ? '#f5a524' : '#1b2442'} stroke={t.id === m.table.id ? '#fff2d6' : '#334068'} strokeWidth={0.2}
              className={t.id === m.table.id ? 'seat-target' : undefined} />
            <text x={t.x} y={t.y + 0.5} textAnchor="middle" className={`tbl-num${t.id === m.table.id ? ' tbl-num-dark' : ''}`}>{t.label}</text>
          </g>
        ))}
        <path d={path} className="seat-path" fill="none" />
        <g transform={`translate(${start[0]} ${start[1]})`}>
          <circle r={1.1} fill="#2bb3a3" stroke="#fff" strokeWidth={0.2} />
          <text y={-1.8} textAnchor="middle" className="map-label">You are here</text>
        </g>
      </svg>
      {m.tablemates.length > 0 && (
        <div className="mates">
          <div className="eyebrow">Sharing your table</div>
          <div className="mates-list">{m.tablemates.map((n) => <span key={n} className="pill">{n}</span>)}</div>
        </div>
      )}
    </div>
  )
}
