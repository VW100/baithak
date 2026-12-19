// YouTube thumbnail: control-room frame + title.
import { chromium } from 'playwright'
import { readFileSync } from 'fs'
const bg = 'data:image/png;base64,' + readFileSync('tmp/thumb_bg.png').toString('base64')
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
await p.setContent(`<html><head><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,800;1,9..144,800&family=Inter:wght@600;700&display=swap" rel="stylesheet">
<style>body{margin:0;width:1280px;height:720px;overflow:hidden;font-family:Inter,sans-serif;position:relative}
.bg{position:absolute;inset:0;background:url(${bg}) center/cover;filter:saturate(1.15)}
.shade{position:absolute;inset:0;background:linear-gradient(90deg,rgba(8,12,26,.96) 0%,rgba(8,12,26,.85) 42%,rgba(8,12,26,.15) 75%)}
.t{position:absolute;left:56px;top:110px;width:640px;color:#f6efe2}
.e{color:#f5a524;font-weight:700;letter-spacing:.16em;font-size:22px;text-transform:uppercase}
h1{font-family:Fraunces,serif;font-size:88px;line-height:.98;margin:18px 0 22px}
h1 i{color:#f5a524}
p{font-size:30px;font-weight:600;line-height:1.3;margin:0;color:#e9e2d2}
.aws{position:absolute;left:56px;bottom:46px;font-size:20px;font-weight:700;color:#aab4d4;letter-spacing:.04em}</style></head>
<body><div class="bg"></div><div class="shade"></div><div class="t"><div class="e">Baithak · winter weddings</div>
<h1>Keep Dadi <i>warm.</i><br>Keep the uncles apart.</h1><p>Seating that watches the night's real forecast</p></div>
<div class="aws">Built on AWS · Step Functions · Lambda · Amazon Nova · EventBridge · Polly</div></body></html>`, { waitUntil: 'networkidle' })
await p.waitForTimeout(500); await p.screenshot({ path: 'out/youtube-thumbnail.png' }); await b.close(); console.log('ok')
