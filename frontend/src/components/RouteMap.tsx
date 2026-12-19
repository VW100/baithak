import { useMemo } from 'react'
import type { SeatLookup } from '../types'
import { PAD, VenueBase, VenueDefs } from './VenueBase'

type LiteVenue = SeatLookup['venue']

/** Where guests come in: the ramp if there is one, else the main gate, else the middle of the bottom edge. */
export function entrance(v: LiteVenue): [number, number] {
  const ramp = v.features.find((f) => f.type === 'ramp')
  if (ramp && 'w' in ramp) return [ramp.x + ramp.w / 2, ramp.y + ramp.h / 2]
  const gates = v.features.filter((f) => f.type === 'gate')
  const gate = gates.find((g) => /main/i.test(g.label)) ?? gates[0]
  if (gate) return [Math.min(Math.max(gate.x, 1.5), v.width - 1.5), Math.min(Math.max(gate.y, 1.5), v.height - 1.5)]
  return [v.width / 2, v.height]
}

/** A small map of the lawn with the walk from the entrance to one table. */
export default function RouteMap({ venue, table, className, startLabel = 'Entrance' }: {
  venue: LiteVenue
  table: { id: string; x: number; y: number }
  className?: string
  startLabel?: string
}) {
  const start = entrance(venue)
  const aisle = venue.features.find((f) => f.type === 'aisle')
  const ax = aisle && 'w' in aisle ? aisle.x + aisle.w / 2 : start[0]
  const path = useMemo(() => {
    const dir = table.x < ax ? 1 : -1
    // along the paved path first (step-free), then across to the table
    return `M${start[0]} ${start[1]} L${ax} ${Math.min(start[1], venue.height) - 1.5} L${ax} ${table.y} L${table.x + dir * 2.4} ${table.y}`
  }, [table.x, table.y, ax, start, venue.height])
  return (
    <svg className={className ?? 'seat-map'} viewBox={`${-PAD} ${-PAD} ${venue.width + PAD * 2} ${venue.height + PAD * 2}`} role="img"
      aria-label={`Map from the entrance to table ${venue.tables.find((t) => t.id === table.id)?.label ?? ''}`}>
      <VenueDefs />
      <VenueBase venue={{ ...venue, ambientC: 0, nightOf: '', wind: { fromDeg: 315, kmh: 8, label: '' } }} showHeat={false} showSmoke={false} showLabels />
      {venue.tables.map((t) => (
        <g key={t.id}>
          <circle cx={t.x} cy={t.y} r={2.3} fill={t.id === table.id ? '#f5a524' : '#1b2442'} stroke={t.id === table.id ? '#fff2d6' : '#4a5888'} strokeWidth={0.22}
            className={t.id === table.id ? 'seat-target' : undefined} />
          <text x={t.x} y={t.y + 0.62} textAnchor="middle" className={`tbl-num route-num${t.id === table.id ? ' tbl-num-dark' : ''}`}>{t.label}</text>
        </g>
      ))}
      <path d={path} className="seat-path" fill="none" />
      <g transform={`translate(${start[0]} ${start[1]})`}>
        <circle r={1.1} fill="#2bb3a3" stroke="#fff" strokeWidth={0.2} />
        <text y={-1.8} textAnchor="middle" className="map-label">{startLabel}</text>
      </g>
    </svg>
  )
}
