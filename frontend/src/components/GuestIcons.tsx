import type { Guest } from '../types'
import { guestIcons } from '../lib/guests'

export default function GuestIcons({ g }: { g: Guest }) {
  const icons = guestIcons(g)
  if (!icons.length) return null
  return (
    <span className="gicons">
      {icons.map((i, k) => <span key={k} title={i.label} aria-label={i.label}>{i.icon}</span>)}
    </span>
  )
}
