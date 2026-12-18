export const fmtInt = (n: number) => new Intl.NumberFormat('en-IN').format(Math.round(n))
export const fmtC = (c: number) => `${c.toFixed(1)}°C`
export const fmtSecs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`)
export const plural = (n: number, one: string, many?: string) => `${fmtInt(n)} ${n === 1 ? one : many ?? one + 's'}`
export const firstName = (name: string) => name.replace(/^Baby\s+/, '').split(/[\s']+/)[0]
