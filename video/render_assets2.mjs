// v2 assets: two-phone overlay (guest + volunteer, transparent screen holes) and the end card.
import { chromium } from 'playwright'
const OUT = process.argv[2]
const FONTS = `<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,600;0,9..144,700;1,9..144,700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">`
const BASE = `*{box-sizing:border-box;margin:0}body{width:1920px;height:1080px;font-family:Inter,sans-serif;color:#f6efe2;overflow:hidden}
.h{font-family:Fraunces,serif;font-weight:700}.eb{color:#f5a524;font-weight:600;letter-spacing:.18em;font-size:20px;text-transform:uppercase}`
const FLAME = `<svg width="64" height="64" viewBox="0 0 64 64"><defs><radialGradient id="g" cx="50%" cy="60%" r="60%"><stop offset="0" stop-color="#ffe08a"/><stop offset=".6" stop-color="#f5a524"/><stop offset="1" stop-color="#e2562b"/></radialGradient></defs><path d="M32 6c4 10 14 14 14 28a14 14 0 0 1-28 0c0-8 5-11 6-18 3 4 3 8 6 10 1-8-1-14 2-20z" fill="url(#g)"/><rect x="14" y="48" width="36" height="9" rx="4.5" fill="#e8618c"/></svg>`
const holes = [[880, 64], [1400, 64]], HW = 440, HH = 952, R = 44
const mask = holes.map(([x, y]) => `<rect x="${x}" y="${y}" width="${HW}" height="${HH}" rx="${R}" fill="#000"/>`).join('')
const bezels = holes.map(([x, y]) => `<rect x="${x - 14}" y="${y - 14}" width="${HW + 28}" height="${HH + 28}" rx="${R + 12}" fill="none" stroke="#0a0e1c" stroke-width="28" mask="url(#m)"/><rect x="${x - 14}" y="${y - 14}" width="${HW + 28}" height="${HH + 28}" rx="${R + 12}" fill="none" stroke="#3a4a85" stroke-width="2"/>`).join('')
const phones = `<html><head>${FONTS}<style>${BASE}body{background:transparent}
.left{position:absolute;left:120px;top:250px;width:640px}h1{font-size:72px;line-height:1.05;margin:22px 0 26px}
p{font-size:28px;line-height:1.45;color:#c9cfe6}.tag{position:absolute;top:1030px;font-size:20px;font-weight:600;color:#aab4d4;letter-spacing:.12em;text-transform:uppercase;width:${HW}px;text-align:center}
</style></head><body>
<svg width="1920" height="1080" style="position:absolute;inset:0"><defs><radialGradient id="bgg" cx="22%" cy="35%" r="85%"><stop offset="0" stop-color="#1b2550"/><stop offset="1" stop-color="#0b1020"/></radialGradient>
<mask id="m"><rect width="1920" height="1080" fill="#fff"/>${mask}</mask></defs>
<rect width="1920" height="1080" fill="url(#bgg)" mask="url(#m)"/>${bezels}</svg>
<div class="left"><div class="eb">At the gate</div><h1 class="h">Aaiye! And if you need a hand, ask.</h1>
<p>Guests scan one QR code, find their table, and can ask for a wheelchair escort. Volunteers see the queue on their phones, with the table and the way there.</p></div>
<div class="tag" style="left:${holes[0][0]}px">Guest</div><div class="tag" style="left:${holes[1][0]}px">Volunteer</div>
</body></html>`
const end = `<html><head>${FONTS}<style>${BASE}
body{background:radial-gradient(1100px 700px at 50% 35%,#1d2752,#0b1020)}
.c{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.logo{display:flex;align-items:center;gap:18px;font-size:92px}.tag{font-family:Fraunces,serif;font-style:italic;font-size:44px;color:#f5a524;margin-top:18px}
.links{margin-top:50px;font-size:30px;line-height:1.8;color:#e9e2d2}.links b{color:#aab4d4;font-weight:500;margin-right:14px}
.aws{margin-top:40px;font-size:21px;color:#aab4d4;line-height:1.7;max-width:1500px}
.foot{position:absolute;bottom:46px;width:100%;text-align:center;font-size:20px;color:#7f8ab0}
</style></head><body><div class="c">
<div class="logo">${FLAME}<span class="h">Baithak</span></div>
<div class="tag">Keep Dadi warm. Keep the uncles apart.</div>
<div class="links"><div><b>Try it</b>baithak-dfbi9s.amplify.app</div><div><b>Code</b>github.com/VW100/baithak</div></div>
<div class="aws">AWS Amplify · Amazon API Gateway · AWS Lambda · AWS Step Functions · Amazon EventBridge Scheduler · Amazon SNS<br>Amazon DynamoDB · Amazon Bedrock (Amazon Nova) · Amazon Polly · Amazon CloudWatch · Strands Agents · AWS SAM</div>
</div><div class="foot">WeMakeDevs × AWS WinterHacks 2026 · Team LUVW</div></body></html>`
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } })
await p.setContent(phones, { waitUntil: 'networkidle' }); await p.waitForTimeout(600)
await p.screenshot({ path: `${OUT}/phones_overlay.png`, omitBackground: true })
await p.setContent(end, { waitUntil: 'networkidle' }); await p.waitForTimeout(600)
await p.screenshot({ path: `${OUT}/endcard.png` }); await b.close(); console.log('rendered')
