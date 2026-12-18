// Records the desktop walkthrough (scenes s1..s6) of the live app, timed to narration clip lengths.
// usage: node record_main.mjs <durations.json> <outdir>
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'

const URL = 'https://baithak-dfbi9s.amplify.app'
const API = 'https://0zz4tyksn1.execute-api.ap-southeast-2.amazonaws.com'
const dur = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const OUT = process.argv[3]
mkdirSync(OUT, { recursive: true })
const GAP = 0.8

const CURSOR = `
(() => {
  const init = () => {
    if (document.getElementById('__cur')) return;
    const c = document.createElement('div'); c.id = '__cur';
    c.innerHTML = '<svg width="30" height="30" viewBox="0 0 24 24"><path d="M4 2 L4 20 L9 15.5 L12.2 22.5 L15.2 21.2 L12 14.3 L18.5 14.3 Z" fill="#fff" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, {position:'fixed', left:'0', top:'0', zIndex:'2147483647', pointerEvents:'none',
      transform:'translate(-200px,-200px)', filter:'drop-shadow(0 2px 4px rgba(0,0,0,.55))'});
    document.documentElement.appendChild(c);
    document.addEventListener('mousemove', e => { c.style.transform = 'translate(' + (e.clientX - 5) + 'px,' + (e.clientY - 3) + 'px)'; }, true);
    document.addEventListener('mousedown', e => {
      const r = document.createElement('div');
      Object.assign(r.style, {position:'fixed', left:(e.clientX - 20) + 'px', top:(e.clientY - 20) + 'px', width:'40px', height:'40px',
        borderRadius:'50%', border:'3px solid #f5a524', zIndex:'2147483646', pointerEvents:'none',
        transition:'transform .55s ease-out, opacity .55s ease-out'});
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = 'scale(1.9)'; r.style.opacity = '0'; });
      setTimeout(() => r.remove(), 700);
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();`

// warm the Lambdas so the recorded solve isn't a cold start
async function warm() {
  try {
    const r = await fetch(`${API}/events`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"sample":true}' })
    const { id } = await r.json()
    const j = await (await fetch(`${API}/events/${id}/solve`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"mode":"fresh"}' })).json()
    for (let i = 0; i < 60; i++) {
      const s = await (await fetch(`${API}/jobs/${j.jobId}`)).json()
      if (s.status !== 'RUNNING') break
      await new Promise((r) => setTimeout(r, 1000))
    }
    await fetch(`${API}/events/${id}/ask`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"message":"How many guests are there?"}' })
  } catch (e) { console.log('warm failed', e) }
}
console.log('warming…'); await warm(); console.log('warm')

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: OUT, size: { width: 1920, height: 1080 } } })
await ctx.addInitScript(CURSOR)
const p = await ctx.newPage()
const t0 = Date.now()
const now = () => (Date.now() - t0) / 1000
const marks = {}
const errs = []
let mx = 960, my = 700

async function move(x, y, ms = 700) {
  const steps = Math.max(6, Math.round(ms / 45))
  await p.mouse.move(x, y, { steps })
  mx = x; my = y
}
async function center(loc) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('no box')
  return [b.x + b.width / 2, b.y + b.height / 2]
}
async function clickLoc(loc, ms = 650) {
  try {
    await loc.scrollIntoViewIfNeeded({ timeout: 5000 })
    const [x, y] = await center(loc)
    await move(x, y, ms); await p.waitForTimeout(120)
    await p.mouse.down(); await p.waitForTimeout(70); await p.mouse.up()
  } catch (e) { errs.push(String(e).slice(0, 160)) }
}
async function hoverLoc(loc, ms = 700) {
  try { const [x, y] = await center(loc); await move(x, y, ms) } catch (e) { errs.push(String(e).slice(0, 160)) }
}
const wait = (s) => p.waitForTimeout(s * 1000)
function tableLoc(n) { return p.locator('svg text').filter({ hasText: new RegExp(`^${n}$`) }).first() }

async function seg(id, fn) {
  marks[id] = now()
  const start = Date.now()
  try { await fn() } catch (e) { errs.push(id + ': ' + String(e).slice(0, 200)) }
  const left = dur[id] + GAP - (Date.now() - start) / 1000
  if (left > 0) await wait(left)
  marks[id + '_end'] = now()
  console.log(id, marks[id].toFixed(1), '->', marks[id + '_end'].toFixed(1))
}

await p.goto(URL + '/#/', { waitUntil: 'networkidle' })
await wait(1.2)
await move(960, 760, 10)
await wait(0.8)

await seg('s1', async () => {
  await wait(0.8)
  await move(620, 240, 1600); await wait(2.2)
  await move(1290, 320, 1800); await wait(2.4)
  await move(1150, 650, 1500); await wait(1.5)
  await hoverLoc(p.getByText('Open the demo wedding'), 1400)
})

await seg('s2', async () => {
  await clickLoc(p.getByText('Open the demo wedding'), 300)
  await p.waitForSelector('text=Seat everyone', { timeout: 20000 })
  await wait(1.2)
  await clickLoc(p.locator('button', { hasText: 'Heat' }).first(), 900); await wait(1.1)
  await clickLoc(p.locator('button', { hasText: 'Heat' }).first(), 200); await wait(1.0)
  await move(360, 600, 1200); await wait(1.6)                    // side gate draught
  await hoverLoc(tableLoc(15), 900); await wait(1.8)              // chilly table tooltip
  await move(760, 700, 1100); await wait(1.4)                     // angithi
  await hoverLoc(tableLoc(24), 900); await wait(2.0)              // cozy table tooltip
})

await seg('s3', async () => {
  await clickLoc(p.locator('.left .tab', { hasText: 'Rules' }), 1000); await wait(1.2)
  await move(150, 260, 900); await wait(1.6)
  const input = p.locator('input[placeholder^="e.g. Keep the two"]')
  await clickLoc(input, 900)
  await p.keyboard.type("Bunty and Riya shouldn't sit together, they fight over the aux cord", { delay: 38 })
  await wait(0.5)
  await clickLoc(p.locator('.left button', { hasText: /^Add$/ }), 500)
  await p.waitForSelector('text=Add rule', { timeout: 20000 })
  await wait(1.6)
  await clickLoc(p.locator('button', { hasText: 'Add rule' }), 700)
})

await seg('s4a', async () => {
  await wait(0.6)
  await clickLoc(p.locator('.right button', { hasText: 'Seat everyone' }).first(), 1000)
  await wait(1.5)
  await move(1730, 420, 1200)
  await p.waitForFunction(() => /Guests seated/.test(document.body.innerText) && !/Seat everyone/.test(document.querySelector('.map-cta')?.textContent || ''), null, { timeout: 120000 })
  await wait(2.0)
})

await seg('s4b', async () => {
  await move(1610, 175, 900); await wait(1.2)
  await move(1740, 360, 900); await wait(0.9)
  await move(1740, 540, 900); await wait(1.0)
  await clickLoc(p.locator('.left .tab', { hasText: 'Guests' }), 1000)
  const search = p.locator('input[placeholder^="Search guests"]')
  await clickLoc(search, 700)
  await p.keyboard.type('Kamla Devi', { delay: 60 })
  await wait(0.7)
  await clickLoc(p.locator('.grow-item', { hasText: 'Kamla Devi Sharma' }).first(), 800)
  await wait(1.0)
  await move(1730, 420, 900)
})

await seg('s5', async () => {
  await clickLoc(p.locator('.right .tab', { hasText: 'Plan' }), 900)
  await wait(0.6)
  const apply = p.locator('button', { hasText: 'Apply & re-seat' }).first()
  await apply.scrollIntoViewIfNeeded()
  await hoverLoc(apply, 900); await wait(5.5)
  await clickLoc(apply, 300)
  await wait(1.2)
  await move(1000, 150, 1200)
  await p.waitForFunction(() => /untouched/.test(document.body.innerText), null, { timeout: 90000 })
  await wait(2.5)
  await clickLoc(p.locator('button', { hasText: 'Show moves' }), 900)
  await wait(2.5)
})

await seg('s6', async () => {
  try { await p.locator('[aria-label="Dismiss"]').first().click({ timeout: 2000 }) } catch {}
  await clickLoc(p.locator('.ask-fab'), 1000)
  await wait(0.8)
  await clickLoc(p.locator('.ask-input input'), 600)
  await p.keyboard.type('Neelam Mausi sprained her ankle at the sangeet, she needs a wheelchair now', { delay: 34 })
  await wait(0.3)
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => document.querySelectorAll('.bubble-assistant:not(.typing)').length > 0, null, { timeout: 40000 })
  await wait(1.0)
})
// let the agent's re-seat land on screen (silent tail)
marks.s6_tail = now()
try { await p.waitForFunction(() => /needs now wheelchair|Neelam/.test(document.querySelector('.diff')?.textContent || ''), null, { timeout: 4000 }) } catch {}
await wait(1.5)
marks.end = now()
const eid = (p.url().match(/ev_[0-9a-f]+/) || [''])[0]
await ctx.close(); await browser.close()
const video = (await import('fs')).readdirSync(OUT).find((f) => f.endsWith('.webm'))
writeFileSync(`${OUT}/marks.json`, JSON.stringify({ marks, eid, video, errs }, null, 1))
console.log('done', eid, video, 'errors', errs)
