// Loads every page of the live app at laptop and phone sizes; reports errors and sideways overflow.
import { chromium } from 'playwright'
const URL = 'https://baithak-dfbi9s.amplify.app', API = 'https://0zz4tyksn1.execute-api.ap-southeast-2.amazonaws.com'
// the API only lets the creator of a wedding change it: keep the key POST /events hands back
const KEYS = {}
const post = (p, b) => {
  const eid = (p.match(/ev_[0-9a-f]{8}/) || [])[0]
  const headers = { 'content-type': 'application/json', ...(KEYS[eid] ? { 'x-host-key': KEYS[eid] } : {}) }
  return fetch(API + p, { method: 'POST', headers, body: JSON.stringify(b) }).then(r => r.json())
    .then(d => { if (p === '/events' && d.hostKey) KEYS[d.id] = d.hostKey; return d })
}
const { id } = await post('/events', { sample: true }); const { jobId } = await post(`/events/${id}/solve`, { mode: 'fresh' })
for (let i = 0; i < 90; i++) { const s = await (await fetch(`${API}/jobs/${jobId}`)).json(); if (s.status !== 'RUNNING') break; await new Promise(r => setTimeout(r, 1000)) }
const b = await chromium.launch(); const errs = [], over = []
for (const path of ['/#/', '/#/new', `/#/e/${id}`, `/#/e/${id}/live`, `/#/e/${id}/seat`, `/#/e/${id}/ushers`, `/#/e/${id}/send`, `/#/e/${id}/print`, `/#/e/${id}/caterer`])
  for (const [w, h] of [[1366, 768], [390, 844]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } })
    p.on('pageerror', e => errs.push(`${path}@${w} ${e}`)); p.on('console', m => { if (m.type() === 'error') errs.push(`${path}@${w} ${m.text()}`) })
    p.on('response', x => { if (x.status() >= 400) errs.push(`${path}@${w} HTTP ${x.status()}`) })
    await p.goto(URL + path, { waitUntil: 'networkidle' }); await p.waitForTimeout(1200)
    const o = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    if (o > 2) over.push(`${path}@${w}: ${o}px`)
    await p.close()
  }
await b.close(); console.log('errors:', JSON.stringify(errs), '| overflow:', JSON.stringify(over))
