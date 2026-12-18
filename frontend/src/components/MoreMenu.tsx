import { useEffect, useRef, useState } from 'react'

export interface MoreItem { icon: string; label: string; hint?: string; onClick?: () => void; href?: string; disabled?: boolean }

/** "⋯" in the top bar: the less frequent things, so the bar stays calm. */
export default function MoreMenu({ items }: { items: MoreItem[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('mousedown', away)
    window.addEventListener('keydown', esc)
    box.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
    return () => { window.removeEventListener('mousedown', away); window.removeEventListener('keydown', esc) }
  }, [open])
  const nav = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const k = all.indexOf(document.activeElement as HTMLElement)
    all[(k + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
  }
  return (
    <div className="more" ref={box}>
      <button className="btn btn-ghost btn-small more-btn" aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div className="more-pop" role="menu" aria-label="More actions" onKeyDown={nav}>
          {items.map((it) => {
            const inner = <><span className="more-ico" aria-hidden="true">{it.icon}</span><span className="more-txt"><b>{it.label}</b>{it.hint && <span>{it.hint}</span>}</span></>
            return it.href
              ? <a key={it.label} role="menuitem" className={`more-item${it.disabled ? ' is-off' : ''}`} href={it.href} target="_blank" rel="noreferrer"
                aria-disabled={it.disabled} onClick={() => setOpen(false)}>{inner}</a>
              : <button key={it.label} role="menuitem" className="more-item" disabled={it.disabled} onClick={() => { setOpen(false); it.onClick?.() }}>{inner}</button>
          })}
        </div>
      )}
    </div>
  )
}
