import { useEffect, useState } from 'react'

export type Route =
  | { name: 'landing' }
  | { name: 'planner'; id: string }
  | { name: 'seat'; id: string }
  | { name: 'print'; id: string; sheet: 'cards' | 'caterer' }
  | { name: 'ushers'; id: string }
  | { name: 'send'; id: string }
  | { name: 'live'; id: string }
  | { name: 'new' }
  | { name: 'notfound' }

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '').split('?')[0] || '/'
  const parts = path.split('/').filter(Boolean)
  if (parts.length === 0) return { name: 'landing' }
  if (parts[0] === 'new' && parts.length === 1) return { name: 'new' }
  if (parts[0] === 'e' && parts[1]) {
    const id = decodeURIComponent(parts[1])
    if (parts[2] === 'seat') return { name: 'seat', id }
    if (parts[2] === 'print') return { name: 'print', id, sheet: 'cards' }
    if (parts[2] === 'caterer') return { name: 'print', id, sheet: 'caterer' }
    if (parts[2] === 'ushers') return { name: 'ushers', id }
    if (parts[2] === 'send') return { name: 'send', id }
    if (parts[2] === 'live') return { name: 'live', id }
    if (!parts[2]) return { name: 'planner', id }
  }
  return { name: 'notfound' }
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(window.location.hash))
  useEffect(() => {
    const on = () => setRoute(parseHash(window.location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}

export function navigate(path: string) {
  const q = window.location.hash.includes('mock=1') ? '?mock=1' : ''
  window.location.hash = path + q
}

/** Absolute URL for a hash route, e.g. for the find-my-seat QR code. */
export function absoluteUrl(path: string): string {
  const { origin, pathname, search } = window.location
  return `${origin}${pathname}${search}#${path}`
}
