// The small picture of the app in the store lists, 2:1: a comparison that can still be read when small. node tests/store/thumb.mjs <out.jpg> [hall.jpg]
// What is said about the others comes from docs/COMPARISON.md: what is not listed there is not claimed here.
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
const [, , out, hall] = process.argv, root = new URL('../../', import.meta.url).pathname, data = (p, t) => `data:${t};base64,${readFileSync(p).toString('base64')}`
const mark = readFileSync(root + 'img/app.svg', 'utf8').replace('fill="#fff"', 'fill="currentColor"')
const rows = [['Shorter meetings', [2, 0, 0, 0]], ['Minutes per topic', [2, 0, 1, 0]], ['The right file, by itself', [2, 0, 1, 1]], ['Sealed decisions', [2, 0, 0, 0]], ['Your own server', [2, 2, 0, 0]]]
const sign = (v) => v === 2 ? '<i class="yes"><svg viewBox="0 0 24 24"><path d="M5 12.5 10 17.5 19.5 7"/></svg></i>' : v === 1 ? '<i class="half"></i>' : '<i class="no"></i>'
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:B;src:url(${data(root + 'css/fonts/bricolage-grotesque-latin-wght-normal.woff2', 'font/woff2')});font-weight:200 800}
*{box-sizing:border-box;margin:0}body{width:1440px;height:720px;overflow:hidden;font-family:B;color:#fff;background:#0b0c22 ${hall ? `url(${data(hall, 'image/jpeg')}) center 30%/cover` : ''};position:relative;-webkit-font-smoothing:antialiased}svg{display:block}
.veil{position:absolute;inset:0;background:linear-gradient(#0b0c22c9,#0b0c22f2 42%)}
header{position:relative;display:flex;justify-content:space-between;align-items:center;padding:28px 44px 22px}.logo{display:flex;gap:20px;align-items:center;font-size:66px;font-weight:780;letter-spacing:-.035em}.logo svg{width:72px;height:72px;color:#ffc65c}
header p{font-size:50px;font-weight:720;letter-spacing:-.03em;color:#ffc65c}
table{position:relative;margin:0 32px;width:1376px;border-collapse:collapse;table-layout:fixed}col.a{width:540px}col.o{width:209px}
thead td{height:96px;text-align:center;font-size:38px;font-weight:650;line-height:1.05;color:#d5d8f8}thead td.us{color:#2a1a00;font-weight:800;background:#ffc65c;border-radius:30px 30px 0 0}
th{text-align:left;font-size:45px;font-weight:700;letter-spacing:-.025em;padding-left:14px;white-space:nowrap}tbody tr{border-top:2px solid #ffffff24}tbody th,tbody td{height:96px;text-align:center}tbody th{text-align:left}td.us{background:#ffc65c}tr:last-child td.us{border-radius:0 0 30px 30px}
i{display:inline-grid;place-items:center;vertical-align:middle}.yes{width:62px;height:62px;border-radius:50%;background:#a3a8ea}.yes svg{width:42px;fill:none;stroke:#10122e;stroke-width:4.2;stroke-linecap:round;stroke-linejoin:round}.us .yes{background:#2a1a00}.us .yes svg{stroke:#ffd27a}.no{width:36px;height:7px;border-radius:4px;background:#7f84c2}.half{width:46px;height:46px;border-radius:50%;border:5px solid #a3a8ea;background:linear-gradient(90deg,#a3a8ea 50%,#0000 50%)}
</style><div class="veil"></div><header><div class="logo">${mark}Round Table</div><p>Talk less. Decide more.</p></header>
<table><colgroup><col class="a"><col class="o"><col class="o"><col class="o"><col class="o"></colgroup><thead><tr><td></td><td class="us">Round<br>Table</td><td>Nextcloud<br>Talk</td><td>Google<br>Meet</td><td>Microsoft<br>Teams</td></tr></thead><tbody>${rows.map(([h, v]) => `<tr><th>${h}</th>${v.map((x, i) => `<td class="${i ? '' : 'us'}">${sign(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage({ viewport: { width: 1440, height: 720 } }); await p.setContent(html); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: out, type: 'jpeg', quality: 90 }); await b.close()
