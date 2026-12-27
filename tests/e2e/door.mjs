// Who may read what at the door, and that nobody knocks by themselves. node tests/e2e/door.mjs <dir>
import { api, person, problems, URL_ } from './lib.mjs'
import { execFileSync } from 'node:child_process'
const sql = (q) => execFileSync('docker', ['exec', process.env.ROUNDTABLE_BOX + '-db', 'psql', '-U', 'nc', '-d', 'nc', '-Atqc', q]).toString().trim()
let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : x) }, wait = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, ms = 12000) => { const e = Date.now() + ms; for (;;) { const v = await f().catch(() => null); if (v || Date.now() > e) return v; await wait(200) } }
const [A, L] = await Promise.all([person('anna'), person('lena')])
try {
	const make = (more) => api(A, 'POST', '/rooms', { name: 'Door', kind: 'space', members: [], points: [], guests: true, lobby: false, password: '', ...more })
	// A visitor answers something from long ago.
	const r = await make({}), post = (i) => api(A, 'POST', `/r/${r.token}/messages`, { body: 'secret ' + i }).then((m) => m.id), ids = [await post(0), await post(1)]; await wait(1100)
	sql(`insert into oc_rtv_messages (room_id, actor, actor_name, kind, body, meta, reply_to, created_at, edited_at, deleted) select room_id, actor, actor_name, kind, 'filler', meta, 0, created_at, 0, 0 from oc_rtv_messages, generate_series(1, 125) where id=${ids[0]}`); ids.push(await post(2)); await wait(1100)
	const http = async (p, h, b) => { const x = await fetch(`${URL_}/index.php/apps/roundtable/api/r/${r.token}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'OCS-APIRequest': 'true', ...h }, body: JSON.stringify(b) }); return { s: x.status, j: await x.json().catch(() => ({})) } }
	const j = (await http('/join', {}, { name: 'Guest' })).j, h = { 'X-RoundTable-Sid': j.sid, 'X-RoundTable-Key': j.key }
	const now = await http('/messages', h, { body: 'hello', replyTo: ids[2] }), old = await http('/messages', h, { body: 'hello', replyTo: ids[0] }), thr = await http('/messages', h, { body: 'hello', thread: ids[1] })
	ok('a visitor answers what they see', now.s === 200, JSON.stringify(now)); ok('but not what was before them', old.s === 404 && !JSON.stringify(old.j).includes('secret'), JSON.stringify(old)); ok('nor in an old thread', thr.s === 404, JSON.stringify(thr))
	// Sent away means sent away.
	const q = await make({ lobby: true }), state = async () => (await api(A, 'GET', `/r/${q.token}/state`))
	await A.app('/r/' + q.token); await L.app('/r/' + q.token); await L.page.locator('.rtv-gate button.go, .rtv-gate .rtv-btn').first().click()
	const waits = () => sql(`select sid from oc_rtv_sessions where actor='lena' and admitted=0`); const sid = await until(async () => waits()); await api(A, 'POST', `/r/${q.token}/admit`, { sid, yes: false })
	ok('is told so', await until(async () => (await L.page.getByText('You were not let in.').count()) > 0)); await wait(7000)
	ok('and does not knock again', (await L.page.getByText('You were not let in.').count()) > 0 && !waits())
	// Only gone quiet: that is not being sent away.
	const g = await make({ lobby: true }); await L.app('/r/' + g.token); await L.page.locator('.rtv-gate button.go, .rtv-gate .rtv-btn').first().click(); const one = await until(async () => waits())
	sql(`delete from oc_rtv_sessions where sid='${one}'`); const two = await until(async () => waits()); ok('knocks again when the line was gone', !!two && two !== one, two); ok('and is not told a refusal', !(await L.page.getByText('You were not let in.').count()))
	sql(`update oc_rtv_sessions set seen_at = seen_at - 90 where sid='${two}'`); await api(A, 'GET', `/r/${g.token}/state`); ok('a page in the background may be quiet for longer', waits() === two)
	await api(A, 'POST', `/r/${g.token}/admit`, { sid: two, yes: true }); ok('and is let in', await until(async () => (await L.page.locator('.rtv-room').count()) > 0))
	// Back after a long sleep, into a room with a password.
	const w = await make({ password: 'Lantern-7421' }); await L.app('/r/' + w.token); await L.page.locator('.rtv-gate input[type=password]').fill('Lantern-7421'); await L.page.locator('.rtv-gate button.go, .rtv-gate .rtv-btn').first().click(); ok('in with the password', await until(async () => (await L.page.locator('.rtv-room').count()) > 0))
	let tries = 0; L.page.on('request', (x) => { if (x.url().endsWith('/join')) tries++ })
	sql("delete from oc_rtv_sessions where actor='lena'")
	ok('comes back by itself', await until(async () => tries > 0)); await wait(6000); ok('once, with the password it knew', tries === 1 && (await L.page.locator('.rtv-room').count()) > 0, tries)
} catch (e) { bad++; console.log('FAIL', String(e.message).slice(0, 500)); await L.page.screenshot({ path: process.argv[2] + '/fail-door.png' }).catch(() => {}); await A.page.screenshot({ path: process.argv[2] + '/fail-door-a.png' }).catch(() => {}) }
console.log('problems', [...new Set(problems)], 'FAILED', bad); await Promise.all([A.close(), L.close()])
