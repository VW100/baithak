import { useMemo } from 'react'
import type { Feature, HeatGrid, PointFeature, RectFeature, Venue } from '../types'
import { heatRGB } from '../lib/colors'

export const PAD = 3

/** Paints the feels-like grid into a tiny canvas; the SVG stretches it smoothly. */
function useHeatImage(grid: HeatGrid | undefined, kind: 'heat' | 'smoke'): string | null {
  return useMemo(() => {
    if (!grid) return null
    const c = document.createElement('canvas')
    c.width = grid.nx
    c.height = grid.ny
    const ctx = c.getContext('2d')
    if (!ctx) return null
    const img = ctx.createImageData(grid.nx, grid.ny)
    for (let j = 0; j < grid.ny; j++) {
      for (let i = 0; i < grid.nx; i++) {
        const k = j * grid.nx + i
        const p = k * 4
        if (kind === 'heat') {
          const [r, g, b] = heatRGB(grid.feelsC[k])
          img.data[p] = r; img.data[p + 1] = g; img.data[p + 2] = b; img.data[p + 3] = 255
        } else {
          const s = grid.smoke[k]
          img.data[p] = 190; img.data[p + 1] = 190; img.data[p + 2] = 200; img.data[p + 3] = s ? 150 : 0
        }
      }
    }
    ctx.putImageData(img, 0, 0)
    return c.toDataURL()
  }, [grid, kind])
}

function windVector(venue: Venue): [number, number] {
  const rad = ((venue.wind?.fromDeg ?? 0) * Math.PI) / 180
  // towards-vector in screen space (+x east, +y south)
  return [-Math.sin(rad), Math.cos(rad)]
}

export function VenueDefs() {
  return (
    <defs>
      <radialGradient id="heaterGlow">
        <stop offset="0%" stopColor="#ffcf7a" stopOpacity="0.85" />
        <stop offset="35%" stopColor="#ffb347" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#ff7a45" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="fireGlow">
        <stop offset="0%" stopColor="#ffd38a" stopOpacity="0.95" />
        <stop offset="40%" stopColor="#ff8a3d" stopOpacity="0.4" />
        <stop offset="100%" stopColor="#ff5a2a" stopOpacity="0" />
      </radialGradient>
      <radialGradient id="smokePuff">
        <stop offset="0%" stopColor="#c9ccd6" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#c9ccd6" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="lawnGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#13203a" />
        <stop offset="100%" stopColor="#0f1a2c" />
      </linearGradient>
      <linearGradient id="stageGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#7a2341" />
        <stop offset="100%" stopColor="#4a1428" />
      </linearGradient>
      <pattern id="stones" width="2" height="2" patternUnits="userSpaceOnUse">
        <rect width="2" height="2" fill="#2a3147" />
        <path d="M0 1h2M1 0v1M0 2h2M0 1v1" stroke="#364062" strokeWidth="0.08" />
      </pattern>
      <pattern id="chevrons" width="1.5" height="1.5" patternUnits="userSpaceOnUse">
        <rect width="1.5" height="1.5" fill="#2a3147" />
        <path d="M0.2 1.1 L0.75 0.5 L1.3 1.1" fill="none" stroke="#f5a524" strokeOpacity="0.55" strokeWidth="0.12" />
      </pattern>
      <filter id="blur06" x="-10%" y="-10%" width="120%" height="120%">
        <feGaussianBlur stdDeviation="0.7" />
      </filter>
      <filter id="blur15" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="1.2" />
      </filter>
      <filter id="glow" x="-80%" y="-80%" width="260%" height="260%">
        <feGaussianBlur stdDeviation="0.6" result="b" />
        <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
      <linearGradient id="draught" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#7fb4ff" stopOpacity="0.55" />
        <stop offset="100%" stopColor="#7fb4ff" stopOpacity="0" />
      </linearGradient>
    </defs>
  )
}

interface BaseProps {
  venue: Venue
  heatGrid?: HeatGrid
  showHeat?: boolean
  showSmoke?: boolean
  showLabels?: boolean
  dim?: boolean
  /** fade today's heaters (while a new heater layout is previewed) */
  dimHeaters?: boolean
}

export function VenueBase({ venue, heatGrid, showHeat = true, showSmoke = true, showLabels = true, dim = false, dimHeaters = false }: BaseProps) {
  const heat = useHeatImage(heatGrid, 'heat')
  const smoke = useHeatImage(heatGrid, 'smoke')
  const step = heatGrid?.step ?? 1
  const [wx, wy] = windVector(venue)
  const rects = venue.features.filter((f): f is RectFeature => 'w' in f)
  const points = venue.features.filter((f): f is PointFeature => !('w' in f))
  const cx = venue.width / 2
  const cy = venue.height / 2

  return (
    <g className={dim ? 'venue-dim' : undefined}>
      <rect x={-1.2} y={-1.2} width={venue.width + 2.4} height={venue.height + 2.4} rx={2.2} fill="#0a1222" stroke="#2c3a5e" strokeWidth={0.25} />
      <rect x={0} y={0} width={venue.width} height={venue.height} rx={1.2} fill="url(#lawnGrad)" />
      {showHeat && heat && (
        <image href={heat} x={-step / 2} y={-step / 2} width={heatGrid!.nx * step} height={heatGrid!.ny * step}
          preserveAspectRatio="none" opacity={0.5} filter="url(#blur06)" style={{ imageRendering: 'auto' }}
/>
      )}
      {showSmoke && smoke && (
        <image href={smoke} x={-step / 2} y={-step / 2} width={heatGrid!.nx * step} height={heatGrid!.ny * step}
          preserveAspectRatio="none" opacity={0.55} filter="url(#blur15)" />
      )}

      {/* rectangular features */}
      {rects.map((f) => <RectFeatureShape key={f.id} f={f} showLabels={showLabels} />)}

      {/* gates: draught cones blowing inwards */}
      {points.filter((f) => f.type === 'gate').map((f) => {
        const ang = Math.atan2(cy - f.y, cx - f.x) * 180 / Math.PI
        const len = Math.max(6, f.radius * 0.75)
        const half = len * 0.38
        return (
          <g key={f.id} className="gate">
            <g transform={`translate(${f.x} ${f.y}) rotate(${ang})`}>
              <path d={`M0 ${-1.4} L${len} ${-half} L${len} ${half} L0 1.4 Z`} fill="url(#draught)" />
              {[-0.55, 0, 0.55].map((o, i) => (
                <path key={i} className="draught-line" d={`M0.6 ${o * 1.4} Q ${len * 0.45} ${o * half * 1.4 + 0.6} ${len * 0.85} ${o * half * 1.2}`}
                  fill="none" stroke="#9cc6ff" strokeOpacity={0.75} strokeWidth={0.16} strokeDasharray="1 1.2"
                  style={{ animationDelay: `${i * 0.35}s` }} />
              ))}
              <rect x={-0.5} y={-1.6} width={1} height={3.2} rx={0.3} fill="#0b1020" stroke="#9cc6ff" strokeWidth={0.18} />
            </g>
            {showLabels && <GateLabel f={f} venue={venue} />}
          </g>
        )
      })}

      {/* heaters */}
      {points.filter((f) => f.type === 'heater').map((f, i) => (
        <g key={f.id} className={dimHeaters ? 'heater-faded' : undefined}>
          <circle cx={f.x} cy={f.y} r={f.radius * 0.42} fill="url(#heaterGlow)" className="heater-glow" style={{ animationDelay: `${i * 0.4}s` }} />
          <circle cx={f.x} cy={f.y} r={0.55} fill="#ffcf7a" stroke="#fff2d6" strokeWidth={0.12} filter="url(#glow)" />
          <title>{f.label}</title>
        </g>
      ))}

      {/* angithis: flame + smoke drifting downwind */}
      {points.filter((f) => f.type === 'angithi').map((f) => (
        <g key={f.id}>
          {showSmoke && [0, 1, 2, 3].map((k) => (
            <circle key={k} className="smoke-puff" cx={f.x} cy={f.y} r={1.4 + k * 0.7} fill="url(#smokePuff)"
              style={{
                ['--dx' as string]: `${wx * (f.smokeRadius ?? 6) * 0.9}px`,
                ['--dy' as string]: `${wy * (f.smokeRadius ?? 6) * 0.9}px`,
                animationDelay: `${k * 1.1}s`,
              }} />
          ))}
          <circle cx={f.x} cy={f.y} r={f.radius * 0.38} fill="url(#fireGlow)" className="heater-glow" />
          <g transform={`translate(${f.x} ${f.y})`} className="flame">
            <ellipse cx={0} cy={0.75} rx={1.05} ry={0.38} fill="#3a2a22" stroke="#7a5a40" strokeWidth={0.1} />
            <path d="M0 -1.5 C0.75 -0.6 0.95 0 0.6 0.55 C0.35 0.85 -0.35 0.85 -0.6 0.55 C-0.95 0 -0.5 -0.45 -0.2 -0.75 C-0.15 -0.35 0.05 -0.2 0.15 -0.25 C0.15 -0.7 -0.05 -1.1 0 -1.5Z"
              fill="#ff8a3d" stroke="#ffd38a" strokeWidth={0.1} />
          </g>
          <title>{f.label}</title>
        </g>
      ))}
    </g>
  )
}

function GateLabel({ f, venue }: { f: PointFeature; venue: Venue }) {
  // Labels sit just outside the lawn so they never collide with tables.
  const text = `${f.label} ❄`
  if (f.x <= 0.5) return <text x={-1.9} y={f.y} className="map-label gate-label" textAnchor="middle" transform={`rotate(-90 -1.9 ${f.y})`}>{text}</text>
  if (f.x >= venue.width - 0.5) return <text x={venue.width + 1.9} y={f.y} className="map-label gate-label" textAnchor="middle" transform={`rotate(90 ${venue.width + 1.9} ${f.y})`}>{text}</text>
  if (f.y >= venue.height - 0.5) return <text x={f.x} y={venue.height + 2.4} className="map-label gate-label" textAnchor="middle">{text}</text>
  return <text x={f.x} y={-1.6} className="map-label gate-label" textAnchor="middle">{text}</text>
}

function RectFeatureShape({ f, showLabels }: { f: RectFeature; showLabels: boolean }) {
  const mx = f.x + f.w / 2
  const my = f.y + f.h / 2
  switch (f.type) {
    case 'aisle':
      return <rect x={f.x} y={f.y} width={f.w} height={f.h} fill="url(#stones)" opacity={0.55} rx={0.4} />
    case 'ramp':
      return (
        <g>
          <rect x={f.x} y={f.y} width={f.w} height={f.h} fill="url(#chevrons)" rx={0.3} />
          {showLabels && <text x={mx} y={f.y - 0.5} className="map-label" textAnchor="middle">Entrance ramp ♿</text>}
        </g>
      )
    case 'stage':
      return (
        <g>
          <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={0.6} fill="url(#stageGrad)" stroke="#f5a524" strokeWidth={0.2} />
          <path d={`M${f.x + 0.6} ${f.y + 0.6} h${f.w - 1.2}`} stroke="#f5a524" strokeOpacity={0.5} strokeWidth={0.12} strokeDasharray="0.3 0.5" />
          {showLabels && <text x={mx} y={my + 0.55} className="map-label stage-label" textAnchor="middle">Stage</text>}
        </g>
      )
    case 'dj':
      return (
        <g>
          {[2.4, 4, 5.6].map((r, i) => (
            <path key={r} className="sound-arc" style={{ animationDelay: `${i * 0.5}s` }}
              d={`M${f.x + f.w + 0.2} ${my - r * 0.7} A ${r} ${r} 0 0 1 ${f.x + f.w + 0.2} ${my + r * 0.7}`}
              fill="none" stroke="#a99bd8" strokeWidth={0.16} strokeOpacity={0.6} />
          ))}
          <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={0.5} fill="#241c3d" stroke="#a99bd8" strokeWidth={0.18} />
          {showLabels && <text x={mx} y={my + 0.45} className="map-label" textAnchor="middle">DJ ♪</text>}
        </g>
      )
    case 'buffet':
      return (
        <g>
          <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={0.5} fill="#2b2417" stroke="#b8893a" strokeWidth={0.18} />
          {Array.from({ length: Math.floor(f.h / 3.5) }).map((_, i) => (
            <circle key={i} cx={mx} cy={f.y + 2 + i * 3.5} r={0.5} fill="#b8893a" opacity={0.5} />
          ))}
          {showLabels && <text x={mx} y={my} className="map-label" textAnchor="middle" transform={`rotate(90 ${mx} ${my})`}>Buffet &amp; chaat counters</text>}
        </g>
      )
    case 'washroom':
      return (
        <g>
          <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={0.5} fill="#1d2a3e" stroke="#6f86b3" strokeWidth={0.18} />
          {showLabels && <text x={mx} y={my + 0.45} className="map-label" textAnchor="middle">Washrooms</text>}
        </g>
      )
    default:
      return null
  }
}

export function featureLabel(features: Feature[], id: string | null | undefined): string {
  if (!id) return ''
  return features.find((f) => f.id === id)?.label ?? id
}
