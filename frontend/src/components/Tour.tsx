import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

export interface TourStep {
  /** CSS selectors to ring; the first one found anchors the card */
  targets: string[]
  title: string
  body: string
  /** used when none of `targets` is on screen (e.g. "Seat everyone" after seating) */
  alt?: { targets: string[]; title?: string; body: string }
}

interface Box { top: number; left: number; width: number; height: number }

const PAD = 6
const CARD_W = 330

function boxesFor(selectors: string[]): Box[] {
  const out: Box[] = []
  for (const s of selectors) {
    const el = document.querySelector(s)
    if (!el) continue
    const r = el.getBoundingClientRect()
    if (r.width < 2 || r.height < 2) continue
    out.push({ top: r.top - PAD, left: r.left - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 })
  }
  return out
}

/** Where the card goes: below the target if there's room, else above, else beside, always on screen. */
function place(anchor: Box | undefined, cardH: number): { top: number; left: number } {
  const vw = window.innerWidth, vh = window.innerHeight, m = 12
  const w = Math.min(CARD_W, vw - m * 2)
  if (!anchor) return { top: Math.max(m, vh / 2 - cardH / 2), left: Math.max(m, vw / 2 - w / 2) }
  const clampX = (x: number) => Math.min(Math.max(m, x), vw - w - m)
  const clampY = (y: number) => Math.min(Math.max(m, y), vh - cardH - m)
  const cx = anchor.left + anchor.width / 2 - w / 2
  if (anchor.top + anchor.height + 10 + cardH < vh - m) return { top: anchor.top + anchor.height + 10, left: clampX(cx) }
  if (anchor.top - 10 - cardH > m) return { top: anchor.top - 10 - cardH, left: clampX(cx) }
  if (anchor.left - 10 - w > m) return { top: clampY(anchor.top), left: anchor.left - 10 - w }
  if (anchor.left + anchor.width + 10 + w < vw - m) return { top: clampY(anchor.top), left: anchor.left + anchor.width + 10 }
  // a huge target (the map): sit inside its top-left corner
  return { top: clampY(anchor.top + 16), left: clampX(anchor.left + 16) }
}

/** Coach marks: points at things, never clicks them. Arrow keys / Enter to move, Esc to leave. */
export default function Tour({ steps, onClose, link }: { steps: TourStep[]; onClose: () => void; link?: { label: string; onClick: () => void } }) {
  const [i, setI] = useState(0)
  const [boxes, setBoxes] = useState<Box[]>([])
  const [usingAlt, setUsingAlt] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const opener = useRef<Element | null>(typeof document !== 'undefined' ? document.activeElement : null)
  const step = steps[i]
  const last = i === steps.length - 1

  const measure = useCallback(() => {
    let b = boxesFor(step.targets)
    let alt = false
    if (!b.length && step.alt) { b = boxesFor(step.alt.targets); alt = true }
    setBoxes(b); setUsingAlt(alt)
    setPos(place(b[0], card.current?.offsetHeight ?? 180))
  }, [step])

  useLayoutEffect(() => { measure() }, [measure])
  useEffect(() => {
    const t = window.setInterval(measure, 400)     // the app keeps moving underneath (tabs, banners)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => { window.clearInterval(t); window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true) }
  }, [measure])
  useEffect(() => { next.current?.focus() }, [i])

  const close = useCallback(() => {
    onClose()
    const o = opener.current as HTMLElement | null
    if (o && typeof o.focus === 'function') o.focus()
  }, [onClose])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close() }
      else if (e.key === 'ArrowRight') { e.preventDefault(); if (last) close(); else setI((x) => x + 1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); setI((x) => Math.max(0, x - 1)) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [close, last])

  const title = usingAlt && step.alt?.title ? step.alt.title : step.title
  const body = usingAlt && step.alt ? step.alt.body : step.body

  return (
    <div className="tour" aria-live="polite">
      {boxes.map((b, k) => (
        <div key={`${i}-${k}`} className={`tour-ring${k === 0 ? ' is-main' : ''}`} style={{ top: b.top, left: b.left, width: b.width, height: b.height }} />
      ))}
      {!boxes.length && <div className="tour-dim" />}
      <div ref={card} className="tour-card" role="dialog" aria-modal="false" aria-labelledby="tour-title" aria-describedby="tour-body"
        style={pos ? { top: pos.top, left: pos.left, width: Math.min(CARD_W, window.innerWidth - 24) } : { visibility: 'hidden' }}>
        <div className="tour-top">
          <span className="eyebrow">Tour · {i + 1} of {steps.length}</span>
          <button className="icon-btn" onClick={close} aria-label="Close the tour">✕</button>
        </div>
        <h3 id="tour-title">{title}</h3>
        <p id="tour-body">{body}</p>
        {last && link && <button className="btn-link tour-link" onClick={() => { onClose(); link.onClick() }}>{link.label}</button>}
        <div className="tour-dots" aria-hidden="true">{steps.map((_, k) => <i key={k} className={k === i ? 'is-on' : k < i ? 'is-past' : undefined} />)}</div>
        <div className="tour-actions">
          <button className="btn-link" onClick={close}>Skip tour</button>
          <span className="grow" />
          {i > 0 && <button className="btn btn-ghost btn-small" onClick={() => setI(i - 1)}>Back</button>}
          <button ref={next} className="btn btn-small" onClick={() => (last ? close() : setI(i + 1))}>{last ? 'Done' : 'Next'}</button>
        </div>
      </div>
    </div>
  )
}

export const PLANNER_TOUR: TourStep[] = [
  {
    targets: ['.venue-svg', '.map-wind'],
    title: 'Feels-like, table by table',
    body: 'The heat-map is the feels-like °C at every table, worked out from the patio heaters, coal angithis, open gates and the real forecast for the night (top right).',
  },
  {
    targets: ['.map-cta .btn'],
    title: 'Seat everyone',
    body: 'One tap seats all 400 guests: families together, feuds kept apart, elders and babies somewhere cozy, wheelchairs on the paved path. Three solvers race on AWS and the best plan wins.',
    alt: { targets: ['.score'], title: 'Everyone is seated', body: 'This is how well the plan looks after everyone. Click any table on the map to see who sits there, and why.' },
  },
  {
    targets: ['[data-tour="inbox"]'],
    title: 'RSVP inbox',
    body: 'Paste the family WhatsApp group, or try the demo screenshot. Amazon Nova reads the Hinglish and suggests who joins, who drops out and who needs what. You approve every change.',
  },
  {
    targets: ['[data-tour="nightwatch"]'],
    title: 'Night watch',
    body: 'Baithak plans for the real forecast and keeps checking it on the night. Once everyone is seated, rehearse a bad night here with a drill (say, 3°C colder) and see exactly who would move. Plan history undoes it.',
  },
  {
    targets: ['[data-tour="heaters"]'],
    title: 'How many heaters?',
    body: 'Sizes patio heaters for the coldest hour (with a safety margin), tests every option by seating everyone, and previews the layout on the map before you rent anything.',
  },
  {
    targets: ['[data-tour="qr"]'],
    title: 'On the night',
    body: 'Print the find-my-seat QR for the gate. Guests find their table (in Hindi too) and can ask for a wheelchair escort; cousins at the gate see it in the volunteer queue. And put the control room on a TV to watch the whole night.',
  },
]
