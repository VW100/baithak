import { chromium } from 'playwright'
const [eid] = process.argv.slice(2); const URL = process.argv[3] || 'https://baithak-dfbi9s.amplify.app'
const b = await chromium.launch()
for (const path of [`/#/e/${eid}`, `/#/e/${eid}/print`, `/#/e/${eid}/caterer`]) {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } })
  await p.goto(URL + path, { waitUntil: 'networkidle' }); await p.waitForTimeout(1200)
  const r = await p.evaluate(() => {
    const W = window.innerWidth, out = []
    for (const el of document.querySelectorAll('body *')) {
      const b = el.getBoundingClientRect()
      if (b.right > W + 2 && b.width > 0) {
        const parentOver = el.parentElement && el.parentElement.getBoundingClientRect().right > W + 2
        if (!parentOver) out.push(`${el.tagName.toLowerCase()}.${(el.className && el.className.baseVal === undefined ? el.className : '').toString().split(' ').slice(0, 2).join('.')} w=${Math.round(b.width)} right=${Math.round(b.right)}`)
      }
    }
    return out.slice(0, 6)
  })
  console.log(path, JSON.stringify(r)); await p.close()
}
await b.close()
