import type { Side } from '../types'

export const SIDE_COLOR: Record<Side, string> = {
  bride: '#e8618c',
  groom: '#2bb3a3',
  both: '#a99bd8',
}

export const SIDE_LABEL: Record<Side, string> = {
  bride: "Bride's side",
  groom: "Groom's side",
  both: 'Friends of both',
}

type Stop = [number, [number, number, number]]
// feels-like °C → colour. Icy blue at ≤9°C, slate at 13°C, amber at 17°C, ember at ≥20°C.
const STOPS: Stop[] = [
  [8, [44, 86, 196]],
  [9, [59, 111, 216]],
  [11, [72, 108, 170]],
  [13, [92, 104, 132]],
  [15, [168, 128, 96]],
  [17, [255, 179, 71]],
  [20, [255, 122, 69]],
  [22, [244, 90, 60]],
]

export function heatRGB(c: number): [number, number, number] {
  if (c <= STOPS[0][0]) return STOPS[0][1]
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i]
    const [t0, c0] = STOPS[i - 1]
    if (c <= t1) {
      const f = (c - t0) / (t1 - t0)
      return [0, 1, 2].map((k) => Math.round(c0[k] + (c1[k] - c0[k]) * f)) as [number, number, number]
    }
  }
  return STOPS[STOPS.length - 1][1]
}

export function heatColor(c: number, alpha = 1): string {
  const [r, g, b] = heatRGB(c)
  return alpha >= 1 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${alpha})`
}

export const BAND_LABEL: Record<string, string> = { cozy: 'cozy', okay: 'okay', chilly: 'chilly' }
