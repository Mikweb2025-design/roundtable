// What somebody speaks: asked once when a call is written down, to be changed at any time. node tests/e2e/tongue.mjs <dir>
import { api, person, problems, tool } from './lib.mjs'
const dir = process.argv[2]; let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : x) }, wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, ms = 12000) => { const e = Date.now() + ms; for (;;) { const v = await f().catch(() => null); if (v || Date.now() > e) return v; await wait(200) } }
const A = await person('anna'), P = A.page; let tk = ''
try {
	tk = (await api(A, 'POST', '/rooms', { name: 'Tongues', kind: 'space', members: ['marco'], points: [] })).token
	await A.app('/r/' + tk); await P.evaluate(() => { for (const k of ['speak', 'read']) localStorage.removeItem('roundtable.' + k) }); await P.reload()
	// The browser hides the body of an upload with sound in it, so the form is watched.
	await P.evaluate(() => { window.__lang = []; const a = FormData.prototype.append; FormData.prototype.append = function (k, ...v) { if (k === 'lang') window.__lang.push(v[0]); return a.call(this, k, ...v) } })
	const told = () => P.evaluate(() => window.__lang), fresh = () => P.evaluate(() => { window.__lang = [] })
	await P.locator('.rtv-btn.go').filter({ hasText: /call|Start/i }).first().click(); await P.getByRole('button', { name: /Join|Start|Enter/ }).last().click().catch(() => {}); await P.locator('.rtv-stage').waitFor()
	await tool(A, 'Captions and translation'); const card = P.locator('.ask-tongue'); await card.waitFor({ timeout: 15000 }); ok('asks what I speak', await card.isVisible()); await wait(500); await P.screenshot({ path: dir + '/t1-ask.png' })
	await P.setViewportSize({ width: 390, height: 844 }); await wait(500); await P.screenshot({ path: dir + '/t2-phone.png' }); ok('fits on a phone', await card.evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top > 0 })); await P.setViewportSize({ width: 1440, height: 900 })
	await card.locator('select').selectOption('de'); ok('and only once', await until(async () => !(await card.count()))); await fresh()
	const pick = P.getByRole('combobox', { name: 'I speak' }).first(); ok('shows what was chosen', await pick.inputValue() === 'de'); await wait(400); await P.screenshot({ path: dir + '/t3-chosen.png' })
	ok('the recognition is told so', await until(async () => (await told()).at(-1) === 'de', 14000), (await told()).join())
	await pick.selectOption(''); await fresh(); ok('several languages: it finds out', await until(async () => (await told()).at(-1) === '', 14000), (await told()).join())
	await P.reload(); await wait(1500); ok('is remembered', await P.evaluate(() => localStorage.getItem('roundtable.speak')) === '')
} catch (e) { bad++; console.log('FAIL', String(e.message).slice(0, 400)); await P.screenshot({ path: dir + '/tongue-fail.png' }).catch(() => {}) }
if (tk) await api(A, 'DELETE', '/r/' + tk).catch(() => {}); console.log('problems', [...new Set(problems)], 'FAILED', bad); await A.close()
