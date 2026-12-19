import { useEffect, useRef, useState } from 'react'
import type { PlanSummary } from '../types'
import { api, errorText } from '../api'

function when(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).replace(/\s?([ap])m/i, ' $1m').toLowerCase()
}

function kind(p: PlanSummary): { icon: string; label: string } {
  if (p.changeSummary?.startsWith('Drill')) return { icon: '🧪', label: 'drill' }
  if (p.changeSummary?.startsWith('Restored')) return { icon: '↺', label: 'restored' }
  if (p.mode === 'fresh') return { icon: '✦', label: 'from scratch' }
  if (p.mode === 'repair') return { icon: '🔁', label: 'minimal moves' }
  return { icon: '✋', label: 'by hand' }
}

/** "Plan v3 ▾" in the top bar: every version is kept, any of them can be brought back. */
export default function PlanHistory({ eventId, version, busy, onRestore }: {
  eventId: string
  version: number
  busy: boolean
  onRestore: (version: number) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<PlanSummary[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [restoring, setRestoring] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setErr(null)
    api.plans(eventId).then((r) => setList(r.plans)).catch((e) => setErr(errorText(e)))
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', away)
    window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc) }
  }, [open, eventId, version])

  async function restore(v: number) {
    setRestoring(v); setErr(null)
    try { await onRestore(v); setOpen(false) } catch (e) { setErr(errorText(e)) } finally { setRestoring(null) }
  }

  return (
    <div className="hist" ref={box}>
      <button className={`pill pill-gold hist-btn${open ? ' is-open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}
        title="Plan history: every version is kept and can be restored">
        Plan v{version} <span className="hist-caret">▾</span>
      </button>
      {open && (
        <div className="hist-pop" role="dialog" aria-label="Plan history">
          <div className="hist-head">
            <b>Plan history</b>
            <span>Every version is kept. Bring any of them back; drills included.</span>
          </div>
          {err && <div className="alert alert-bad small">{err}</div>}
          {!list && !err && <div className="hist-loading muted small">Fetching versions…</div>}
          {list && (
            <ul>
              {list.map((p) => {
                const k = kind(p)
                const drill = k.label === 'drill'
                const summary = p.changeSummary ? p.changeSummary.replace(/^Drill \(([^)]*)\):\s*/, '')
                  : p.mode === 'fresh' ? 'Seated from scratch' : p.mode === 'repair' ? 'Re-seated with minimal moves' : 'Edited by hand'
                return (
                  <li key={p.version} className={p.current ? 'is-current' : undefined}>
                    <span className={`hist-ico${drill ? ' is-drill' : ''}`} title={k.label}>{k.icon}</span>
                    <div className="hist-body">
                      <div className="hist-top">
                        <b>v{p.version}</b>
                        <span className="muted">{when(p.createdAt)} · {k.label}</span>
                        {p.current && <span className="pill pill-gold tiny">now</span>}
                        {drill && <span className="pill pill-drill tiny">DRILL</span>}
                      </div>
                      <div className="hist-sum" title={p.changeSummary ?? undefined}>{summary}</div>
                      <div className="hist-meta">
                        score {p.score}
                        {p.moves > 0 && <> · {p.moves} moved</>}
                        {p.newlySeated > 0 && <> · +{p.newlySeated} seated</>}
                      </div>
                    </div>
                    {!p.current && (
                      <button className="btn btn-ghost btn-small" disabled={busy || restoring != null} onClick={() => restore(p.version)}>
                        {restoring === p.version ? 'Restoring…' : 'Restore'}
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
