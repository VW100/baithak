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
const b = await chromium.launch(); const errs = []
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } }); p.on('pageerror', e => errs.push(String(e)))
await p.addInitScript(() => localStorage.setItem('baithak.tour.done', '1'))
await p.goto(`${URL}/#/e/${id}`, { waitUntil: 'networkidle' }); await p.waitForTimeout(2500)
await p.locator('.vs-hand').screenshot({ path: 'rec/vs-hand.png' }).catch(e => errs.push('vs ' + e))
const m = await b.newPage({ viewport: { width: 390, height: 844 } }); m.on('pageerror', e => errs.push(String(e)))
await m.goto(`${URL}/#/e/${id}/seat`, { waitUntil: 'networkidle' }); await m.fill('input', 'Kamla Devi'); await m.waitForTimeout(2500)
await m.locator('.say-btn').scrollIntoViewIfNeeded(); await m.screenshot({ path: 'rec/say.png' })
const r = await m.evaluate(async (id) => (await fetch(`${'https://0zz4tyksn1.execute-api.ap-southeast-2.amazonaws.com'}/events/${id}/say`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestId: 'G004', lang: 'hi' }) })).status, id)
console.log('say from browser (CORS):', r, '| errors', JSON.stringify(errs)); await b.close()
