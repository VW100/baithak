// Renders the phone-scene overlay (transparent screen hole) and the end card as 1920x1080 PNGs.
import { chromium } from 'playwright'
import { readFileSync } from 'fs'
const OUT = process.argv[2]
const qr = readFileSync(`${OUT}/qr.txt`, 'utf8')
const FONTS = `<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,600;0,9..144,700;1,9..144,700&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">`
const BASE = `*{box-sizing:border-box;margin:0}body{width:1920px;height:1080px;font-family:Inter,sans-serif;color:#f6efe2;overflow:hidden}
.h{font-family:Fraunces,serif;font-weight:700}.eb{color:#f5a524;font-weight:600;letter-spacing:.18em;font-size:20px;text-transform:uppercase}`
const FLAME = `<svg width="64" height="64" viewBox="0 0 64 64"><defs><radialGradient id="g" cx="50%" cy="60%" r="60%"><stop offset="0" stop-color="#ffe08a"/><stop offset=".6" stop-color="#f5a524"/><stop offset="1" stop-color="#e2562b"/></radialGradient></defs><path d="M32 6c4 10 14 14 14 28a14 14 0 0 1-28 0c0-8 5-11 6-18 3 4 3 8 6 10 1-8-1-14 2-20z" fill="url(#g)"/><rect x="14" y="48" width="36" height="9" rx="4.5" fill="#e8618c"/></svg>`

// phone hole: video is placed at x=1180,y=40 scaled to 462x1000
const HX = 1180, HY = 40, HW = 462, HH = 1000, R = 46
const phone = `<html><head>${FONTS}<style>${BASE}
body{background:transparent}
.bg{position:absolute;inset:0;background:radial-gradient(1200px 800px at 20% 30%,#1b2550,#0b1020);
  -webkit-mask: radial-gradient(#000 0 0) , radial-gradient(#000 0 0);}
.left{position:absolute;left:150px;top:210px;width:820px}
h1{font-size:78px;line-height:1.05;margin:22px 0 26px}
p{font-size:30px;line-height:1.45;color:#c9cfe6}
.qr{margin-top:46px;display:flex;align-items:center;gap:30px}
.qr img{width:210px;height:210px;border-radius:18px;box-shadow:0 0 0 10px #f6efe2}
.qr span{font-size:24px;color:#aab4d4;line-height:1.5}
.bezel{position:absolute;left:${HX - 16}px;top:${HY - 16}px;width:${HW + 32}px;height:${HH + 32}px;border-radius:${R + 14}px;
  box-shadow:0 0 0 2px #3a4a85, 0 30px 80px rgba(0,0,0,.6), 0 0 120px rgba(245,165,36,.18)}
</style></head><body>
<svg width="1920" height="1080" style="position:absolute;inset:0">
  <defs><radialGradient id="bgg" cx="25%" cy="30%" r="80%"><stop offset="0" stop-color="#1b2550"/><stop offset="1" stop-color="#0b1020"/></radialGradient>
  <mask id="m"><rect width="1920" height="1080" fill="#fff"/><rect x="${HX}" y="${HY}" width="${HW}" height="${HH}" rx="${R}" fill="#000"/></mask></defs>
  <rect width="1920" height="1080" fill="url(#bgg)" mask="url(#m)"/>
  <rect x="${HX - 16}" y="${HY - 16}" width="${HW + 32}" height="${HH + 32}" rx="${R + 14}" fill="none" stroke="#0a0e1c" stroke-width="32" mask="url(#m)"/>
  <rect x="${HX - 16}" y="${HY - 16}" width="${HW + 32}" height="${HH + 32}" rx="${R + 14}" fill="none" stroke="#3a4a85" stroke-width="2"/>
</svg>
<div class="left"><div class="eb">Find my seat</div><h1 class="h">Aaiye! Your table<br>is ready.</h1>
<p>One QR code at the gate. Guests type their name and get their table, who they're sitting with, and the way there from the entrance.</p>
<div class="qr"><img src="${qr}"><span>Scan to try it<br>on your phone</span></div></div>
</body></html>`

const end = `<html><head>${FONTS}<style>${BASE}
body{background:radial-gradient(1100px 700px at 50% 35%,#1d2752,#0b1020)}
.c{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}
.logo{display:flex;align-items:center;gap:18px;font-size:92px}
.tag{font-family:Fraunces,serif;font-style:italic;font-size:44px;color:#f5a524;margin-top:18px}
.links{margin-top:54px;font-size:30px;line-height:1.8;color:#e9e2d2}
.links b{color:#aab4d4;font-weight:500;margin-right:14px}
.aws{margin-top:46px;font-size:22px;color:#aab4d4;letter-spacing:.02em}
.foot{position:absolute;bottom:46px;width:100%;text-align:center;font-size:20px;color:#7f8ab0}
</style></head><body><div class="c">
<div class="logo">${FLAME}<span class="h">Baithak</span></div>
<div class="tag">Keep Dadi warm. Keep the uncles apart.</div>
<div class="links"><div><b>Try it</b>baithak-dfbi9s.amplify.app</div><div><b>Code</b>github.com/VW100/baithak</div></div>
<div class="aws">AWS Amplify · Amazon API Gateway · AWS Lambda · AWS Step Functions · Amazon DynamoDB · Amazon Bedrock (Nova) · Strands Agents · AWS SAM</div>
</div><div class="foot">WeMakeDevs × AWS WinterHacks 2026 · Team LUVW</div></body></html>`

const b = await chromium.launch()
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } })
await p.setContent(phone, { waitUntil: 'networkidle' }); await p.waitForTimeout(600)
await p.screenshot({ path: `${OUT}/phone_overlay.png`, omitBackground: true })
await p.setContent(end, { waitUntil: 'networkidle' }); await p.waitForTimeout(600)
await p.screenshot({ path: `${OUT}/endcard.png` })
await b.close()
console.log('rendered')
