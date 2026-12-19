// v2 demo recording on the live app: desktop scenes s1..s7 timed to narration, then the
// two-phone escort round trip (guest asks, volunteer accepts) for s8.
// usage: node record_v2.mjs <durations.json> <outdir> [desktop|phones|all]
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'fs'

const URL = 'https://baithak-dfbi9s.amplify.app'
const API = 'https://0zz4tyksn1.execute-api.ap-southeast-2.amazonaws.com'
const dur = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const OUT = process.argv[3]
const WHAT = process.argv[4] || 'all'
mkdirSync(OUT, { recursive: true })
const GAP = 0.8
const CURSOR = readFileSync(new globalThis.URL('./record_main.mjs', import.meta.url), 'utf8').match(/const CURSOR = `([\s\S]*?)`/)[1]
// the API only lets the creator of a wedding change it: keep the key POST /events hands back
const KEYS = {}
const post = (p, b) => {
  const eid = (p.match(/ev_[0-9a-f]{8}/) || [])[0]
  const headers = { 'content-type': 'application/json', ...(KEYS[eid] ? { 'x-host-key': KEYS[eid] } : {}) }
  return fetch(API + p, { method: 'POST', headers, body: JSON.stringify(b) }).then(r => r.json())
    .then(d => { if (p === '/events' && d.hostKey) KEYS[d.id] = d.hostKey; return d })
}
const get = (p) => fetch(API + p).then(r => r.json())
async function waitJob(job) { for (let i = 0; i < 120; i++) { const s = await get(`/jobs/${job}`); if (s.status !== 'RUNNING') return s; await new Promise(r => setTimeout(r, 1000)) } }

const browser = await chromium.launch()
const log = { marks: {}, errs: [] }

if (WHAT !== 'phones') {
  // warm every Lambda the scenes touch, so no cold start lands on camera
  const { id } = await post('/events', { sample: true })
  await waitJob((await post(`/events/${id}/solve`, { mode: 'fresh' })).jobId)
  await post(`/events/${id}/heaters/plan`, { pricePerHeater: 2000 })
  console.log('warm')
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: `${OUT}/desktop`, size: { width: 1920, height: 1080 } } })
  await ctx.addInitScript(CURSOR)
  await ctx.addInitScript(() => { try { localStorage.setItem('baithak.tour.done', '1') } catch {} })
  const p = await ctx.newPage()
  const t0 = Date.now(), now = () => (Date.now() - t0) / 1000
  const wait = (s) => p.waitForTimeout(s * 1000)
  const move = (x, y, ms = 700) => p.mouse.move(x, y, { steps: Math.max(6, Math.round(ms / 45)) })
  async function center(loc) { const b = await loc.boundingBox({ timeout: 4000 }); if (!b) throw new Error('no box'); return [b.x + b.width / 2, b.y + b.height / 2] }
  async function click(loc, ms = 650) {
    try {
      await loc.scrollIntoViewIfNeeded({ timeout: 4000 })
      let [x, y] = await center(loc); await move(x, y, ms)
      // the page may have shifted while the cursor glided over (images loading, panels opening): re-aim
      for (let i = 0; i < 4; i++) {
        await wait(0.12)
        const [nx, ny] = await center(loc)
        if (Math.hypot(nx - x, ny - y) < 3) break
        x = nx; y = ny; await move(x, y, 250)
      }
      await loc.waitFor({ state: 'visible', timeout: 4000 })
      for (let i = 0; i < 40 && !(await loc.isEnabled()); i++) await wait(0.1)
      await p.mouse.down(); await wait(0.07); await p.mouse.up()
    } catch (e) { log.errs.push(String(e).slice(0, 160)) }
  }
  async function hover(loc, ms = 700) { try { const [x, y] = await center(loc); await move(x, y, ms) } catch (e) { log.errs.push(String(e).slice(0, 160)) } }
  const btn = (re) => p.locator('button', { hasText: re }).first()
  const table = (n) => p.locator('svg text').filter({ hasText: new RegExp(`^${n}$`) }).first()
  const until = (fn, s = 90) => p.waitForFunction(fn, null, { timeout: s * 1000 })
  const dismiss = async () => { try { await p.locator('[aria-label="Dismiss"]').first().click({ timeout: 1200 }) } catch {} }
  async function seg(id, fn) {
    log.marks[id] = now(); const st = Date.now()
    try { await fn() } catch (e) { log.errs.push(id + ': ' + String(e).slice(0, 200)) }
    const left = dur[id] + GAP - (Date.now() - st) / 1000; if (left > 0) await wait(left)
    log.marks[id + '_end'] = now(); console.log(id, log.marks[id].toFixed(1), '->', log.marks[id + '_end'].toFixed(1))
  }

  await p.goto(URL + '/#/', { waitUntil: 'networkidle' }); await wait(1.2); await move(960, 760, 10); await wait(0.6)
  await seg('s1', async () => {
    await move(620, 240, 1500); await wait(2.0); await move(1290, 320, 1500); await wait(2.0)
    await hover(btn(/Open the demo wedding/), 1300)
  })
  await seg('s2', async () => {
    await click(btn(/Open the demo wedding/), 300)
    await p.waitForSelector('text=Seat everyone', { timeout: 30000 }); await wait(1.0)
    try { await btn(/Skip|No thanks|Maybe later/).click({ timeout: 1500 }) } catch {}
    await click(p.locator('button', { hasText: 'Heat' }).first(), 900); await wait(0.9)
    await click(p.locator('button', { hasText: 'Heat' }).first(), 200); await wait(0.9)
    await move(360, 600, 1100); await wait(1.4)
    await hover(table(15), 900); await wait(1.6)
    await move(760, 700, 1000); await wait(1.2)
    await hover(table(24), 900); await wait(1.6)
  })
  await seg('s3', async () => {
    await click(p.locator('.right button', { hasText: 'Seat everyone' }).first(), 1000); await wait(1.2)
    await move(1730, 380, 1000)
    await until(() => /Guests seated/.test(document.body.innerText) && !document.querySelector('.map-cta'), 120); await wait(1.5)
    await move(1610, 175, 800); await wait(1.0)
    await click(p.locator('.left .tab', { hasText: 'Guests' }), 800)
    await click(p.locator('input[placeholder^="Search guests"]'), 600); await p.keyboard.type('Kamla Devi', { delay: 55 }); await wait(0.6)
    await click(p.locator('.grow-item', { hasText: 'Kamla Devi Sharma' }).first(), 700); await wait(1.0); await move(1730, 420, 800)
  })
  await seg('s4', async () => {
    await click(btn(/RSVP inbox|^.?\s*Inbox/), 900); await wait(0.8)
    await click(btn(/Try the demo screenshot/), 800); await wait(0.8)
    await click(btn(/Read messages/), 600)
    await until(() => /Apply \d+ change/.test(document.body.innerText), 60); await wait(1.0)
    await move(1150, 330, 900); await wait(1.2); await move(1150, 520, 800); await wait(1.0)
    await click(btn(/Apply \d+ change/), 800)
    await until(() => /untouched/.test(document.body.innerText), 90); await wait(2.0)
  })
  await seg('s5', async () => {
    await dismiss()
    await click(p.locator('.right .tab', { hasText: 'Night watch' }), 900); await wait(1.2)
    await move(1730, 300, 900); await wait(1.0)
    await click(p.locator('.right .nw-toggle .switch').first(), 800); await wait(1.5)
    // pick the smallest drill that affects someone on today's forecast (dry runs change nothing)
    const eid5 = (p.url().match(/ev_[0-9a-f]{8}/) || [''])[0]
    const hk = await p.evaluate((e) => localStorage.getItem('baithak.hostKey.' + e), eid5)
    let pick = { hour: 23, chip: /^11 pm$/, deltaC: -3, delta: /3\s*°C colder/, impact: [] }
    for (const c of [{ hour: 23, chip: /^11 pm$/, deltaC: -3, delta: /3\s*°C colder/ }, { hour: 23, chip: /^11 pm$/, deltaC: -5, delta: /5\s*°C colder/ },
                     { hour: 25, chip: /^1 am$/, deltaC: -3, delta: /3\s*°C colder/ }, { hour: 25, chip: /^1 am$/, deltaC: -5, delta: /5\s*°C colder/ }]) {
      const r = await fetch(`${API}/events/${eid5}/watch/check`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-host-key': hk },
        body: JSON.stringify({ hour: c.hour, whatIf: { deltaC: c.deltaC }, dryRun: true }) }).then(r => r.json())
      if ((r.impact || []).length) { pick = { ...c, impact: r.impact }; break }
    }
    await click(btn(pick.chip), 800); await wait(0.5)
    await click(btn(pick.delta), 700); await wait(0.4)
    await click(btn(/Run drill/), 600)
    // only the Night Watch panel: the inbox scene leaves an "N untouched" banner on the map
    await until(() => /\buntouched\b|No warmer seat|plan stays|Nobody vulnerable/.test((document.querySelector('.right') || document.body).innerText), 90)
    try { await p.locator('text=/\\buntouched\\b|No warmer seat/').first().scrollIntoViewIfNeeded({ timeout: 3000 }) } catch {}
    await wait(2.0)
    // what actually happened, so the narration never claims more than the screen shows
    const after = await get(`/events/${eid5}`)
    const hit = new Set(pick.impact.flatMap(i => i.guests || []))
    writeFileSync(`${OUT}/drill.json`, JSON.stringify({ hour: pick.hour, deltaC: pick.deltaC, impact: pick.impact,
      moved: (after.plan?.moves || []).length, stillCold: (after.plan?.stillCold || []).filter(c => hit.has(c.name)).map(c => c.name) }))
  })
  let EID = ''
  await seg('s5b', async () => {
    EID = (p.url().match(/ev_[0-9a-f]+/) || [''])[0]
    await p.goto(`${URL}/#/e/${EID}/live`, { waitUntil: 'networkidle' }); await wait(1.2)
    await click(p.locator('button.cr-play'), 900)
    await move(1730, 300, 1500)
  })
  await seg('s6', async () => {
    await p.goto(`${URL}/#/e/${EID}`, { waitUntil: 'networkidle' })
    await p.waitForSelector('.right .tab', { timeout: 30000 }); await wait(0.8)
    await click(p.locator('.right .tab', { hasText: 'Heaters' }), 900); await wait(0.8)
    await click(btn(/Plan heaters|Plan again/), 800)
    await until(() => /fewer than today|in the right spots|fix that|right number/.test(document.body.innerText), 60); await wait(1.2)
    await click(btn(/Compare with today/), 900); await wait(2.0)
    await move(1730, 420, 900); await wait(1.0)
    // what the screen showed, so the heater narration can quote the same numbers
    const eid = (p.url().match(/ev_[0-9a-f]+/) || [''])[0]
    if (eid) writeFileSync(`${OUT}/heaters.json`, JSON.stringify(await post(`/events/${eid}/heaters/plan`, { pricePerHeater: 2000 })))
  })
  await seg('s7', async () => {
    await p.goto(URL + '/#/new', { waitUntil: 'networkidle' }); await wait(1.0)
    await click(btn(/Try a sample sketch/), 900); await wait(1.0)
    await click(btn(/Read the layout/), 700)
    await until(() => /seats/.test(document.body.innerText) && document.querySelectorAll('svg text').length > 30, 60)
    await wait(1.0); await move(760, 560, 1200); await wait(1.2)
  })
  log.marks.end = now()
  await ctx.close()
}

if (WHAT !== 'desktop') {
  const { id } = await post('/events', { sample: true })
  await waitJob((await post(`/events/${id}/solve`, { mode: 'fresh' })).jobId)
  // guest phone: 390px layout rendered at 2x (headless video ignores devicePixelRatio)
  const gctx = await browser.newContext({ viewport: { width: 780, height: 1688 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, recordVideo: { dir: `${OUT}/guest`, size: { width: 780, height: 1688 } } })
  await gctx.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.zoom = '2' }) })
  // the volunteer queue switches layout on viewport width, so record it at a true phone width
  const uctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, recordVideo: { dir: `${OUT}/volunteer`, size: { width: 390, height: 844 } } })
  const g = await gctx.newPage(); const G0 = Date.now(); const u = await uctx.newPage()
  await Promise.all([g.goto(`${URL}/#/e/${id}/seat`, { waitUntil: 'networkidle' }), u.goto(`${URL}/#/e/${id}/ushers`, { waitUntil: 'networkidle' })])
  const T0 = Date.now(), since = () => (Date.now() - T0) / 1000
  log.phones = { pageToT0: (T0 - G0) / 1000 }
  await g.waitForTimeout(800)
  await g.locator('input').first().tap(); await g.keyboard.type('Kamla Devi', { delay: 100 })
  await g.waitForSelector('text=/Table\\s*\\d+/', { timeout: 15000 }); await g.waitForTimeout(800)
  try { await g.locator('.lang-toggle button[lang="hi"]').first().tap({ timeout: 4000 }) } catch (e) { log.errs.push('hindi ' + e) }
  // the Hindi voice line itself: same request the button makes, saved for the soundtrack
  const say = await post(`/events/${id}/say`, { guestId: 'G004', lang: 'hi' })
  writeFileSync(`${OUT}/say_hi.mp3`, Buffer.from(say.audio, 'base64'))
  while (since() < (dur.s8a || 7) + 0.6) await g.waitForTimeout(100)
  try { await g.locator('.say-btn').scrollIntoViewIfNeeded(); await g.locator('.say-btn').tap() } catch (e) { log.errs.push('say ' + e) }
  log.phones.say = since()
  await g.waitForTimeout(5200)
  try { await g.locator('.lang-toggle button').first().tap({ timeout: 3000 }) } catch {}
  await g.waitForTimeout(400)
  try { await g.getByText(/Need help getting there/).first().scrollIntoViewIfNeeded(); await g.waitForTimeout(400) } catch {}
  try { await g.getByText(/Wheelchair escort/i).first().tap() } catch (e) { log.errs.push('wheelchair ' + e) }
  await g.waitForTimeout(600)
  try { await g.getByRole('button', { name: /Ask a volunteer/ }).tap() } catch (e) { log.errs.push('ask ' + e) }
  try {
    await u.getByRole('button', { name: /I'm on it/ }).first().waitFor({ timeout: 15000 }); await u.waitForTimeout(700)
    await u.getByRole('button', { name: /I'm on it/ }).first().tap()
    try { const name = u.locator('input').first(); if (await name.isVisible({ timeout: 1500 })) { await name.fill('Arjun'); await u.keyboard.press('Enter') } } catch {}
  } catch (e) { log.errs.push('onit ' + e) }
  try { await g.getByText(/on the way|coming to the gate/i).first().waitFor({ timeout: 15000 }) } catch (e) { log.errs.push('guest status ' + e) }
  await g.waitForTimeout(2500)
  Object.assign(log.phones, { seconds: since(), eid: id })
  await gctx.close(); await uctx.close()
}
await browser.close()
const files = (d) => { try { return readdirSync(`${OUT}/${d}`).filter(f => f.endsWith('.webm')) } catch { return [] } }
log.files = { desktop: files('desktop'), guest: files('guest'), volunteer: files('volunteer') }
writeFileSync(`${OUT}/marks.json`, JSON.stringify(log, null, 1))
console.log('done', JSON.stringify(log.files), 'errors', JSON.stringify(log.errs))
