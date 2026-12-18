// Records (a) the phone find-my-seat clip and (b) AWS console footage.
// usage: node record_side.mjs <eventId> <consoleLoginUrlFile> <executionArn> <tableName> <outdir>
import { chromium } from 'playwright'
import { readFileSync, readdirSync, renameSync, mkdirSync } from 'fs'
const [eid, loginFile, execArn, tableName, OUT] = process.argv.slice(2)
mkdirSync(OUT, { recursive: true })
const URL = 'https://baithak-dfbi9s.amplify.app'
const CURSOR = readFileSync(new URL_('./record_main.mjs', import.meta.url), 'utf8').match(/const CURSOR = `([\s\S]*?)`/)[1]
function URL_(p, base) { return new globalThis.URL(p, base) }
const wait = (p, s) => p.waitForTimeout(s * 1000)
const browser = await chromium.launch()

// ---- phone -------------------------------------------------------------------
{
  // headless screencast ignores devicePixelRatio, so render a 390px-wide phone layout at 2x via CSS zoom
  const ctx = await browser.newContext({ viewport: { width: 780, height: 1688 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    recordVideo: { dir: `${OUT}/phone`, size: { width: 780, height: 1688 } } })
  await ctx.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.zoom = '2' }) })
  const p = await ctx.newPage()
  await p.goto(`${URL}/#/e/${eid}/seat`, { waitUntil: 'networkidle' })
  await wait(p, 1.0)
  await p.locator('input').first().tap()
  await p.keyboard.type('Kamla Devi', { delay: 90 })
  await p.waitForSelector('text=/Table\\s*\\d+/', { timeout: 15000 })
  await wait(p, 2.6)
  await p.mouse.wheel(0, 900)
  await wait(p, 3.2)
  await ctx.close()
}

// ---- AWS console -------------------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: `${OUT}/console`, size: { width: 1920, height: 1080 } } })
  await ctx.addInitScript(CURSOR)
  const p = await ctx.newPage()
  const login = readFileSync(loginFile, 'utf8').trim()
  const dest = `https://ap-southeast-2.console.aws.amazon.com/states/home?region=ap-southeast-2#/v2/executions/details/${execArn}`
  await p.goto(login.replace(/Destination=[^&]+/, 'Destination=' + encodeURIComponent(dest)), { waitUntil: 'domcontentloaded', timeout: 60000 })
  await p.waitForTimeout(9000)
  console.log('console url', p.url().slice(0, 100))
  await p.mouse.move(1200, 400); await p.mouse.wheel(0, 540); await wait(p, 0.8)
  try { await p.locator('button[aria-label="Expand graph"]').click({ timeout: 5000 }) } catch (e) { console.log('no expand', String(e).slice(0, 80)) }
  await wait(p, 1.5)
  try { await p.locator('button[aria-label="Zoom in"]').first().click({ timeout: 3000 }) } catch {}
  await wait(p, 1.0)
  await p.screenshot({ path: `${OUT}/console_graph.png` })
  const t1 = Date.now()
  for (const [x, y] of [[900, 300], [960, 480], [980, 640], [1000, 800]]) { await p.mouse.move(x, y, { steps: 18 }); await wait(p, 0.9) }
  await wait(p, 1.5)
  const graphSecs = (Date.now() - t1) / 1000
  await p.goto(`https://ap-southeast-2.console.aws.amazon.com/dynamodbv2/home?region=ap-southeast-2#item-explorer?table=${tableName}`, { waitUntil: 'domcontentloaded' })
  await p.waitForTimeout(7000)
  for (const [x, y] of [[800, 600], [1000, 640]]) { await p.mouse.move(x, y, { steps: 18 }); await wait(p, 1.0) }
  await wait(p, 2.0)
  console.log('graphSecs', graphSecs)
  await p.screenshot({ path: `${OUT}/console_last.png` })
  await ctx.close()
}
await browser.close()
console.log('phone', readdirSync(`${OUT}/phone`), 'console', readdirSync(`${OUT}/console`))
