import type { Age, EventView, Guest, Need } from '../types'

export const NEED_ICON: Record<Need, string> = {
  wheelchair: '♿',
  walker: '🦯',
  hearing: '🦻',
  smoke_sensitive: '🫁',
  cold_sensitive: '🧣',
}
export const NEED_LABEL: Record<Need, string> = {
  wheelchair: 'Wheelchair',
  walker: 'Uses a walker',
  hearing: 'Hearing aid',
  smoke_sensitive: 'Asthma: keep away from smoke',
  cold_sensitive: 'Feels the cold',
}
export const AGE_ICON: Partial<Record<Age, string>> = { elder: '👵', infant: '👶', child: '🧒' }
export const AGE_LABEL: Record<Age, string> = { elder: 'Elder', adult: 'Adult', teen: 'Teen', child: 'Child', infant: 'Infant' }

export function guestIcons(g: Guest): { icon: string; label: string }[] {
  const out: { icon: string; label: string }[] = []
  if (g.age === 'elder' || g.age === 'infant') out.push({ icon: AGE_ICON[g.age]!, label: AGE_LABEL[g.age] })
  for (const n of g.needs) out.push({ icon: NEED_ICON[n] ?? '•', label: NEED_LABEL[n] ?? n })
  return out
}

export function attending(view: EventView): Guest[] {
  return view.event.guests.filter((g) => g.rsvp === 'yes')
}

export function guestMap(view: EventView): Map<string, Guest> {
  return new Map(view.event.guests.map((g) => [g.id, g]))
}

/** guests at a table grouped by household (in seat order) */
export function groupByHousehold(view: EventView, guestIds: string[]) {
  const gm = guestMap(view)
  const hh = new Map(view.event.households.map((h) => [h.id, h]))
  const groups: { householdId: string; label: string; guests: Guest[] }[] = []
  for (const id of guestIds) {
    const g = gm.get(id)
    if (!g) continue
    let grp = groups.find((x) => x.householdId === g.household)
    if (!grp) {
      grp = { householdId: g.household, label: hh.get(g.household)?.label ?? g.household, guests: [] }
      groups.push(grp)
    }
    grp.guests.push(g)
  }
  return groups
}

export function tableGuests(view: EventView, tableId: string): string[] {
  const plan = view.plan
  if (!plan) return []
  const fromEval = plan.evaluation.tables[tableId]?.guests
  if (fromEval) return fromEval
  return Object.entries(plan.assignment).filter(([, t]) => t === tableId).map(([g]) => g)
}
