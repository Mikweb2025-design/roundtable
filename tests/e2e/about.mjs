// A document is laid on the table from inside the Files app, and what was decided stands next to it. node tests/e2e/about.mjs <dir for pictures>
import { api, person, problems, URL_ } from './lib.mjs'
const out = process.argv[2]; let bad = 0; const ok = (n, v, x = '') => { console.log(v ? 'ok  ' : 'FAIL', n, v ? '' : x); if (!v) bad++ }
const [A, S] = await Promise.all([person('anna', { lang: 'de-DE' }), person('sofia', { w: 390, h: 844, dark: true })]), P = A.page, tag = Date.now().toString(36), name = `Angebot Küche ${tag}.txt`
const shot = (p, n) => p.screenshot({ path: `${out}/about-${n}.png` })
const row = (p, n) => p.locator(`[data-cy-files-list-row-name="${n}"]`)
const menu = async (p, n) => { await row(p, n).locator('[data-cy-files-list-row-actions] button').last().click(); await p.waitForTimeout(500) }
const details = async (p, n) => { await menu(p, n); await p.locator('[data-cy-files-list-row-action="details"] button, [data-cy-files-list-row-action="details"]').last().click() }
try {
	const id = await P.evaluate(async ([name]) => {
		const h = { requesttoken: OC.requestToken }, r = await fetch(`/remote.php/dav/files/anna/${encodeURIComponent(name)}`, { method: 'PUT', body: 'Eiche oder Buche? 12.400 Euro.\n'.repeat(12), headers: h })
		for (const u of ['marco', 'sofia', 'lena']) await fetch('/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json', { method: 'POST', headers: { ...h, 'Content-Type': 'application/json', 'OCS-APIRequest': 'true' }, body: JSON.stringify({ path: '/' + name, shareType: 0, shareWith: u, permissions: 17 }) })
		return parseInt(r.headers.get('OC-FileId'))
	}, [name])
	await P.goto(URL_ + '/index.php/apps/files/files'); await row(P, name).waitFor({ timeout: 30000 }); await menu(P, name); await shot(P, '1-menu')
	const act = P.locator('[data-cy-files-list-row-action="roundtable-about"]').last(); ok('the menu of a file offers it', await act.count() === 1); await act.click()
	const box = P.locator('.rta-plan'); await box.locator('.rta-chip').nth(2).waitFor(); await P.waitForTimeout(700); ok('those who have it are proposed', await box.locator('.rta-chip[aria-pressed=true]').count() === 3); await shot(P, '2-plan')
	await box.locator('.rta-chip', { hasText: 'Lena' }).click(); await box.locator('input[type=search]').fill('jon'); await box.locator('.rta-found button', { hasText: 'Jonas' }).click(); ok('one can be added and one left out', (await box.locator('.rta-chip[aria-pressed=true]').allTextContents()).sort().join() === 'Jonas,Marco,Sofia')
	await box.locator('.rta-go').click(); await P.waitForURL(/\/r\/\w+/, { timeout: 20000 }); const tk = P.url().match(/\/r\/(\w+)/)[1]; ok('the table opens', !!tk)
	await P.locator('.rtv-pre button.go, .rtv-prejoin button.go, dialog button.go, .rtv-btn.go').first().waitFor({ timeout: 20000 }); await P.waitForTimeout(1200); await shot(P, '3-door')
	await P.getByRole('button', { name: 'Anruf starten', exact: true }).last().click(); await P.locator('.rtv-found').waitFor({ timeout: 25000 }); await P.waitForTimeout(1500); ok('the document lies there when one sits down', (await P.locator('.rtv-found h3').innerText()).includes(tag)); await shot(P, '4-table')
	await api(A, 'POST', `/r/${tk}/moments`, { kind: 'decision', body: 'Wir nehmen die Front in Eiche' }); await api(A, 'POST', `/r/${tk}/moments`, { kind: 'task', body: 'Preis noch einmal verhandeln', assignee: 'marco', due: '2027-01-15' })
	await P.goto('about:blank'); await P.goto(URL_ + '/index.php/apps/files/files'); await row(P, name).waitFor({ timeout: 30000 }); await details(P, name)
	const tab = async (p, label) => { const t = p.getByRole('tab', { name: label }); await t.waitFor({ timeout: 15000 }); await t.click() }
	await tab(P, /Runder Tisch|Round Table/); await P.locator('.rta-decided li').waitFor(); await P.waitForTimeout(500); ok('the decision stands next to the file', (await P.locator('.rta-tab').innerText()).includes('Front in Eiche')); await shot(P, '5-tab')
	// Somebody who has the file and is at the table, on a phone; then somebody who is not.
	const Q = S.page; await Q.goto(URL_ + '/index.php/apps/files/files'); await row(Q, name).waitFor({ timeout: 30000 }); await details(Q, name); await tab(Q, /Round Table/); await Q.locator('.rta-decided li').waitFor(); await Q.waitForTimeout(700); await shot(Q, '6-phone-tab'); ok('nothing hangs over the edge', await Q.evaluate(() => { const r = document.querySelector('.rta-tab').getBoundingClientRect(); return r.right <= innerWidth + 1 && r.left >= -1 }))
	await Q.locator('.rta-tab .rta-go').click(); await Q.locator('.rta-plan .rta-chip').first().waitFor(); await Q.waitForTimeout(700); await shot(Q, '7-phone-plan'); ok('it is said that there is a table already', await Q.locator('.rta-before a').count() === 1)
	await Q.getByRole('button', { name: 'Later' }).click(); await Q.locator('.rta-plan .rta-go').click(); await Q.locator('.rta-done').waitFor({ timeout: 15000 }); await Q.waitForTimeout(400); await shot(Q, '8-phone-planned'); ok('planned for later', true)
	await P.locator('.rta-show input').check(); await P.waitForTimeout(600); const L = await person('lena'); await L.page.goto(URL_ + '/index.php/apps/files/files'); await row(L.page, name).waitFor({ timeout: 30000 }); await details(L.page, name); await tab(L.page, /Round Table/); await L.page.locator('.rta-decided li').waitFor(); ok('shown to whoever has the file, without a way in', await L.page.locator('.rta-in').count() === 0); await shot(L.page, '9-shown'); await L.close()
} catch (e) { bad++; console.log('STOPPED', String(e).slice(0, 700)); await shot(P, 'x-anna'); await shot(S.page, 'x-sofia') } finally { console.log('problems', problems.filter((x) => !/ERR_ABORTED/.test(x)).slice(0, 8)); await Promise.all([A.close(), S.close()]); process.exit(bad ? 1 : 0) }
