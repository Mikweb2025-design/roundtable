// A thin line while recording, and a new film while the last one is still on its way: both are complete. node tests/e2e/slow.mjs <dir>
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { api, person, problems, URL_ } from './lib.mjs'
const dir = process.argv[2] ?? '.'; mkdirSync(dir, { recursive: true })
let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, x) }, wait = (ms) => new Promise((r) => setTimeout(r, ms))
const L = await person('lena')
try {
	const { token } = await api(L, 'POST', '/rooms', { name: 'Thin line', kind: 'space', members: [], points: [] }); L.page.setDefaultTimeout(30000)
	await L.app('/r/' + token); await L.page.locator('.rtv-room .acts .go, .rtv-room .acts .live').first().click(); await L.page.locator('.rtv-pre .go').click(); await L.page.waitForSelector('.rtv-stage'); await wait(1500)
	const cdp = await L.ctx.newCDPSession(L.page); await cdp.send('Network.enable'); const line = (up) => cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 40, downloadThroughput: -1, uploadThroughput: up })
	let gone = 0; const sizes = []; L.page.on('response', (r) => { if (/\/tapes\/\d+$/.test(r.url())) { if (r.status() === 410) gone++; sizes.push(+(r.request().headers()['content-length'] ?? 0)) } })
	const start = () => L.page.evaluate(() => window.__rtvCall.record()), ran = () => L.page.evaluate(() => { const c = window.__rtvCall, x = c.conn.now() - c.recorder.startedAt; c.recorder.stop(); return x })
	await line(60000); ok('begins', await start()); await wait(14000); const one = await ran(); await wait(300)
	ok('the first is still on its way', await L.page.evaluate(() => window.__rtvCall.saving)); ok('the second begins', await start()); await wait(6000); await line(-1); await wait(3000); const two = await ran()
	let films = []; for (let i = 0; i < 40 && films.length < 2; i++) { await wait(700); films = (await api(L, 'GET', `/r/${token}/state`)).messages.filter((x) => x.meta?.call && x.kind === 'file') }
	ok('two films', films.length === 2, films.length); ok('no part was refused', gone === 0, gone); ok('nothing is said to be lost', !(await L.page.evaluate(() => window.__rtvCall.problem)))
	const long = []; for (const f of films) { const name = `${dir}/slow-${f.id}.webm`; writeFileSync(name, Buffer.from(await L.page.evaluate(async (u) => { const a = new Uint8Array(await (await fetch(u, { headers: { requesttoken: OC.requestToken } })).arrayBuffer()); let s = ''; for (let i = 0; i < a.length; i += 32768) s += String.fromCharCode(...a.subarray(i, i + 32768)); return btoa(s) }, `${URL_}/index.php/apps/roundtable/api/r/${token}/files/${f.id}`), 'base64')); long.push(+execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', name])) }
	long.sort((a, b) => b - a); ok('both as long as they ran', Math.abs(long[0] - one) < 2.5 && Math.abs(long[1] - two) < 2.5, `${long.map((x) => x.toFixed(1))} of ${one.toFixed(1)}, ${two.toFixed(1)}`)
	await api(L, 'DELETE', '/r/' + token).catch(() => {})
} catch (e) { bad++; console.log('FAIL', String(e.message).slice(0, 400)) }
console.log('problems', [...new Set(problems)], 'FAILED', bad); await L.close()
