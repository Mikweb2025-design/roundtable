// The transcript button is always in the bar of a call. Needs an AI service for speech. node tests/e2e/bar.mjs <dir>
import { api, person, problems, tool } from './lib.mjs'
const dir = process.argv[2]; let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : x) }, wait = (ms) => new Promise((r) => setTimeout(r, ms))
const A = await person('anna'), P = A.page; let tk = ''
try {
	tk = (await api(A, 'POST', '/rooms', { name: 'Bar', kind: 'space', members: ['marco'], points: [] })).token
	await A.app('/r/' + tk); await P.evaluate(() => localStorage.setItem('roundtable.speak', 'en')); await P.reload()
	await P.locator('.rtv-btn.go').filter({ hasText: /call|Start/i }).first().click(); await P.locator('.rtv-pre button.go').last().click(); await P.locator('.rtv-stage').waitFor(); await wait(1500)
	const bar = P.locator('.rtv-stage > footer'), b = (name) => bar.getByRole('button', { name, exact: true }), shot = async (n) => { await wait(400); await P.screenshot({ path: `${dir}/bar-${n}.png` }) }
	const fits = () => bar.evaluate((f) => { const r = f.getBoundingClientRect(), last = f.querySelector('.hang').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && last.right <= innerWidth && f.scrollWidth <= f.clientWidth + 1 })
	// The map of the realm needs the transcript, and says so with a button.
	await tool(A, 'Map of the realm'); const go = P.locator('.rtv-realm .empty button'); await go.waitFor(); await shot('map-empty'); await go.click(); await go.waitFor({ state: 'detached' }); ok('the empty map starts the transcript', true)
	await P.locator('.rtv-realm .tags li').first().waitFor({ timeout: 45000 }); ok('and land rises from what was said', true); await wait(1500); await shot('map-land'); await P.getByRole('button', { name: 'Close the map' }).click(); await tool(A, 'Stop the transcript'); await b('Hide the captions').waitFor({ state: 'detached' })
	ok('there before anything is written down', await b('Write down what is said').isVisible()); await shot('off')
	for (const w of [390, 360, 320]) { await P.setViewportSize({ width: w, height: 760 }); await wait(300); ok(`also on a phone ${w} wide`, await b('Write down what is said').isVisible() && await fits()) } await P.setViewportSize({ width: 390, height: 844 }); await shot('phone')
	await b('Write down what is said').click(); await b('Hide the captions').waitFor(); await P.locator('.rtv-caps').waitFor(); ok('one touch starts it', true); await shot('phone-on'); await P.setViewportSize({ width: 1440, height: 900 }); await shot('on')
	await b('Hide the captions').click(); await wait(300); ok('hides the captions', !await P.locator('.rtv-caps').count()); ok('and says it still runs', await b('Show the captions').evaluate((e) => e.classList.contains('writes') && getComputedStyle(e, '::after').content !== 'none')); await shot('hidden')
	await b('Show the captions').click(); await tool(A, 'Stop the transcript'); await b('Write down what is said').waitFor(); ok('stopped: it stays in the bar', true); await wait(300); ok('captions are gone', !await P.locator('.rtv-caps').count())
	await b('Write down what is said').click(); await P.locator('.rtv-caps').waitFor(); ok('and starts it once more', true)
} catch (e) { bad++; console.log('FAIL', String(e.message).slice(0, 400)); await P.screenshot({ path: dir + '/bar-fail.png' }).catch(() => {}) }
if (tk) await api(A, 'DELETE', '/r/' + tk).catch(() => {}); console.log('problems', [...new Set(problems)], 'FAILED', bad); await A.close()
