// Scene captions for the demo video: what the feature is, and which AWS service does it.
// usage: node render_captions.mjs <assets dir>
import { chromium } from 'playwright'
const OUT = process.argv[2]
const CAPS = {
  s2: ['Micro-climate map', 'Live forecast + heaters, angithis, gates and wind = a feels-like °C for every table'],
  s3: ['AWS Step Functions · AWS Lambda', 'Three CP-SAT optimisers race in parallel; the best plan wins'],
  s4: ['Amazon Bedrock · Amazon Nova', 'Reads a WhatsApp screenshot in Hinglish and turns it into seating changes'],
  s5: ['Amazon EventBridge Scheduler · Amazon SNS', 'Night Watch checks the forecast hourly and re-seats only who is affected'],
  s5b: ['Control room', 'Plays the real forecast hour by hour and shows who would feel it, and when'],
  s6: ['Heater planner', 'Sized for the coldest forecast hour, checked by seating every guest'],
  s7: ['Amazon Nova (vision)', 'A tent-house sketch becomes a venue you can seat'],
}
const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: 1400, height: 200 } })
for (const [id, [eyebrow, text]] of Object.entries(CAPS)) {
  await p.setContent(`<html><head><link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700&display=swap" rel="stylesheet">
  <style>body{margin:0;background:transparent;font-family:Inter,sans-serif;display:flex;justify-content:center;padding:20px}
  .cap{display:inline-flex;flex-direction:column;gap:4px;padding:14px 26px 16px;border-radius:18px;background:rgba(11,16,32,.88);
    border:1.5px solid rgba(245,165,36,.65);box-shadow:0 12px 40px rgba(0,0,0,.5)}
  .e{color:#f5a524;font-weight:700;font-size:16px;letter-spacing:.14em;text-transform:uppercase}
  .t{color:#f6efe2;font-weight:600;font-size:25px}</style></head>
  <body><div class="cap"><div class="e">${eyebrow}</div><div class="t">${text}</div></div></body></html>`, { waitUntil: 'networkidle' })
  await p.waitForTimeout(300)
  await p.locator('.cap').screenshot({ path: `${OUT}/cap_${id}.png`, omitBackground: true })
}
await b.close(); console.log('captions', Object.keys(CAPS).join(' '))
