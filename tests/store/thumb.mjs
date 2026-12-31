// The small picture of the app in the store lists, 9:5, shown about 360 pixels wide: the hall, the burning sword, few and big words.
// blender -b --factory-startup -P tests/store/hero.py -- <people> 160 <hall.jpg> near && node tests/store/thumb.mjs <hall.jpg> <out.jpg>
import { chromium } from 'playwright-core'
import { readFileSync } from 'node:fs'
const [, , hall, out] = process.argv, root = new URL('../../', import.meta.url).pathname, data = (p, t) => `data:${t};base64,${readFileSync(p).toString('base64')}`
const scene = data(hall, 'image/jpeg')
const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
// What it does, each of it in the app and in docs/COMPARISON.md
const does = [['<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 'Shorter meetings'], ['<path d="M5 12.500 10 17.500 19.500 7"/>', 'Decisions that stay'], ['<path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h4"/>', 'The right file, by itself'], ['<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>', 'On your own server']]
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:B;src:url(${data(root + 'css/fonts/bricolage-grotesque-latin-wght-normal.woff2', 'font/woff2')});font-weight:200 800}
*{box-sizing:border-box;margin:0}body{width:1440px;height:800px;overflow:hidden;position:relative;background:#0b0c22;color:#fff;font-family:B;text-align:center;-webkit-font-smoothing:antialiased}svg{display:block}
.s,.g,.v{position:absolute;inset:0;background:url(${scene}) center/cover}.s{filter:saturate(1.12) contrast(1.04)}
.g{filter:brightness(.62) contrast(2.6) blur(26px);mix-blend-mode:screen;opacity:.62}
.h{position:absolute;inset:0;mix-blend-mode:screen;background:radial-gradient(8% 38% at 50% 24%,#ffa93070,#ff8a1f38 50%,#0000),radial-gradient(38% 50% at 50% 27%,#ff9a2e4a,#0000)}
.v{background:linear-gradient(#0b0c2200,#0b0c2200 36%,#0b0c22d8 56%,#0b0c22 74%),radial-gradient(90% 110% at 50% 26%,#0000 55%,#0b0c22b0)}
main{position:absolute;inset:auto 0 30px}h1{font-size:132px;line-height:1;font-weight:800;letter-spacing:-.052em;white-space:nowrap;text-shadow:0 6px 40px #0b0c22}
h1 b{background:linear-gradient(95deg,#ffe3a1,#ffc24f 45%,#ff8f3d);-webkit-background-clip:text;color:#0000;padding-right:.06em;text-shadow:none}
p{margin:12px 0 24px;font-size:52px;font-weight:620;letter-spacing:-.025em}ul{list-style:none;padding:0 64px;display:grid;grid-template-columns:auto auto;justify-content:space-between;gap:14px 24px}
li{display:flex;align-items:center;gap:20px;font-size:53px;font-weight:700;letter-spacing:-.03em;white-space:nowrap}li svg{flex:none;width:70px;height:70px;padding:13px;border-radius:50%;color:#2a1a00;background:linear-gradient(#ffdc8c,#ffb93f)}
</style><div class="s"></div><div class="g"></div><div class="h"></div><div class="v"></div><main><h1>Talk less. <b>Decide more.</b></h1><p>Video calls and chat, right in Nextcloud</p><ul>${does.map(([d, t]) => `<li>${icon(d)}${t}</li>`).join('')}</ul></main>`
const b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage({ viewport: { width: 1440, height: 800 } }); await p.setContent(html); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: out, type: 'jpeg', quality: 90 }); await b.close()
