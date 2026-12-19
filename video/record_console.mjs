// Films the AWS console for the video's AWS part, in dark mode, as sharp 1920x1080 stills:
//   1. a fresh seating run in Step Functions: the graph, captured every ~0.4 s while its
//      steps go green (played back later as a time-lapse)
//   2. the Baithak CloudWatch dashboard
// Headless Chrome films a full-screen element at 800x600, so screenshots it is.
// Writes <outdir>/graph/NNNN.png, <outdir>/dashboard.png and <outdir>/marks.json.
// usage: node record_console.mjs <stateMachineArn> <consoleLoginUrlFile> <outdir>
//   (the login file comes from console_login.sh)
import { chromium } from 'playwright'
import { readFileSync, writeFileSync, mkdirSync } from 'fs'

const [SM, loginFile, OUT] = process.argv.slice(2)
mkdirSync(`${OUT}/graph`, { recursive: true })
const API = 'https://0zz4tyksn1.execute-api.ap-southeast-2.amazonaws.com'
const REGION = 'ap-southeast-2'
const CON = `https://${REGION}.console.aws.amazon.com`
// the console's own dark mode (Cloudscape), switched on in this browser only
const DARK = `(() => { const on = () => document.body && document.body.classList.add('awsui-dark-mode', 'awsui-polaris-dark-mode');
  document.addEventListener('DOMContentLoaded', on); setInterval(on, 300); })();`

const KEYS = {}
const post = (p, b) => {
  const eid = (p.match(/ev_[0-9a-f]{8}/) || [])[0]
  const headers = { 'content-type': 'application/json', ...(KEYS[eid] ? { 'x-host-key': KEYS[eid] } : {}) }
  return fetch(API + p, { method: 'POST', headers, body: JSON.stringify(b) }).then(r => r.json())
    .then(d => { if (p === '/events' && d.hostKey) KEYS[d.id] = d.hostKey; return d })
}
const get = (p) => fetch(API + p).then(r => r.json())
async function waitJob(job) { for (let i = 0; i < 120; i++) { const s = await get(`/jobs/${job}`); if (s.status !== 'RUNNING') return s; await new Promise(r => setTimeout(r, 1000)) } }

// warm the solver so the filmed run isn't a cold start
{
  const { id } = await post('/events', { sample: true })
  await waitJob((await post(`/events/${id}/solve`, { mode: 'fresh' })).jobId)
}

const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 810 }, deviceScaleFactor: 4 / 3, colorScheme: 'dark' })
await ctx.addInitScript(DARK)
const p = await ctx.newPage()
const T0 = Date.now()
const at = () => +((Date.now() - T0) / 1000).toFixed(2)
const wait = (s) => p.waitForTimeout(s * 1000)
const marks = {}

// 1. sign in, landing on the state machine
const smUrl = `${CON}/states/home?region=${REGION}#/statemachines/view/${encodeURIComponent(SM)}`
const login = readFileSync(loginFile, 'utf8').trim()
await p.goto(login.replace(/Destination=[^&]+/, 'Destination=' + encodeURIComponent(smUrl)), { waitUntil: 'domcontentloaded', timeout: 60000 })
await wait(7)
const cookies = p.getByRole('button', { name: 'Accept all cookies' })
if (await cookies.isVisible().catch(() => false)) await cookies.click().catch(() => {})

// 2. a fresh seating run, captured while it runs
const { id } = await post('/events', { sample: true })
const { jobId } = await post(`/events/${id}/solve`, { mode: 'fresh' })
let finished = false
const done = waitJob(jobId).then(s => { marks.jobDone = at(); finished = true; return s })
const exec = SM.replace(':stateMachine:', ':execution:') + ':' + jobId
await p.goto(`${CON}/states/home?region=${REGION}#/v2/executions/details/${exec}`, { waitUntil: 'domcontentloaded' })
const expand = p.locator('button[aria-label="Expand graph"]').first()
await expand.waitFor({ state: 'visible', timeout: 20000 })
await expand.scrollIntoViewIfNeeded()
await expand.click()
await wait(1.5)
marks.graph0 = at()
const frames = []
let stopAt = Infinity
for (let n = 0; at() < stopAt && n < 400; n++) {
  const t = at()
  await p.screenshot({ path: `${OUT}/graph/${String(n).padStart(4, '0')}.png` })
  frames.push(t)
  if (finished && stopAt === Infinity) stopAt = at() + 4.5   // the console refreshes the graph every few seconds
  await wait(0.25)
}
const status = await done
marks.graph1 = at()
console.log('job', jobId, status.status, 'graph frames', frames.length, marks.graph0, '->', marks.graph1)

// 3. the dashboard
await p.keyboard.press('Escape')
await p.goto(`${CON}/cloudwatch/home?region=${REGION}#dashboards/dashboard/Baithak`, { waitUntil: 'domcontentloaded' })
await p.getByText('Last 48 hours', { exact: false }).first().waitFor({ timeout: 40000 })
await wait(5)
await p.mouse.move(720, 805)   // off the widgets, so none shows its hover tools
// the account menu (project and person's name) stays out of the video
// (found by its visible project label, searching shadow roots too)
const hid = await p.evaluate(() => {
  const all = []
  const walk = (root) => { for (const el of root.querySelectorAll('*')) { all.push(el); if (el.shadowRoot) walk(el.shadowRoot) } }
  walk(document)
  const hits = all.filter(el => el.children.length === 0 && /New Project/.test(el.textContent || ''))
  for (const el of hits) (el.closest('button, a, [role="button"]') || el.parentElement).style.visibility = 'hidden'
  return hits.length
})
if (!hid) console.log('WARNING: account menu not hidden')
await wait(0.5)
await p.screenshot({ path: `${OUT}/dashboard.png` })
await browser.close()

writeFileSync(`${OUT}/marks.json`, JSON.stringify({ ...marks, frames, jobId, eventId: id }, null, 1))
console.log('marks', JSON.stringify(marks))
