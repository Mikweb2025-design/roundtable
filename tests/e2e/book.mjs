// An appointment from both sides: made by the host, booked by somebody without an account on a phone. node tests/e2e/book.mjs <dir> <mailbox dir>
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { api, person, problems, URL_ } from './lib.mjs'
const [, , dir, box] = process.argv, until = async (f, ms = 12000) => { const e = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() > e) return null; await new Promise((r) => setTimeout(r, 250)) } }
let bad = 0; const ok = (n, x, more = '') => { console.log(x ? 'ok   ' : 'FAIL ', n, x ? '' : more); if (!x) bad++ }
const php = (code) => execFileSync('docker', ['exec', '-i', '-u', 'www-data', 'nc-roundtable', 'php'], { input: `<?php require '/var/www/html/lib/base.php'; \\OC_App::loadApps(); ${code}`, encoding: 'utf8' })
php(`$b=\\OCP\\Server::get(\\OCA\\DAV\\CalDAV\\CalDavBackend::class); if (!$b->getCalendarByUri('principals/users/anna','personal')) $b->createCalendar('principals/users/anna','personal',[]); \\OCP\\Server::get(\\OCP\\IUserManager::class)->get('anna')->setSystemEMailAddress('anna@example.test'); $d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); foreach(['rtv_pages','rtv_bookings','rtv_cells'] as $t) $d->delete($t,['id'=>['>',0]]);`)
const mails = (to) => readdirSync(box).filter((f) => f.includes(to)).sort().map((f) => readFileSync(`${box}/${f}`, 'latin1').replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))))
const tag = Date.now().toString(36), lena = `lena.${tag}@outside.test`, shot = (p, n) => p.page.screenshot({ path: `${dir}/${n}.png`, fullPage: false })
const A = await person('anna'); let G
try {
	const P = A.page; await P.goto('about:blank'); await A.app('/#bookings')
	await P.getByRole('button', { name: /New appointment type|Create/ }).first().click()
	await P.getByLabel('Title').fill('First talk ' + tag); await shot(A, 'host-new')
	await P.getByRole('button', { name: 'Create', exact: true }).click()
	const list = await until(async () => (await api(A, 'GET', '/pages')).pages.find((p) => p.title === 'First talk ' + tag)); ok('the kind of appointment is there and on', !!list?.on, JSON.stringify(list)); await shot(A, 'host-list')
	G = await person('guest', { guest: true, w: 390, h: 844, lang: 'de-DE' }); const Q = G.page, t0 = Date.now()
	await Q.goto(list.link.replace(/^https?:\/\/[^/]+/, URL_)); await Q.locator('.bk-grid button:not(:disabled)').first().waitFor({ timeout: 20000 }); await shot(G, 'guest-pick')
	await Q.locator('.bk-list button').first().click(); await Q.locator('input[name="name"]').fill('Lena Test'); await Q.locator('input[name="mail"]').fill(lena); await Q.locator('textarea[name="note"]').fill('About the offer'); await shot(G, 'guest-form')
	await Q.locator('.bk-form button[type="submit"]').click()
	await Q.locator('.ticket').waitFor(); ok(`booked on a phone in ${((Date.now() - t0) / 1000).toFixed(1)} s`, Date.now() - t0 < 30000); await shot(G, 'guest-ticket')
	const sent = await until(() => mails(lena).length && mails(lena)); ok('one mail, not two', sent?.length === 1, String(sent?.length))
	const m = sent?.[0] ?? '', link = m.match(/https?:\/\/[^\s"<>]+\/booking\/\w+#c=\w{32}/)?.[0]; ok('the mail brings the own page and a calendar file', !!link && /text\/calendar/.test(m), m.slice(0, 200))
	ok('the host hears of it by mail', !!(await until(() => mails('anna@example.test').length)))
	const rows = async () => (await api(A, 'GET', '/bookings?past=0')).bookings
	const b = (await rows()).find((x) => x.clientMail === lena); ok('it stands with the host', b?.state === 'booked' && b.post === 'sent', JSON.stringify(b))
	// move by the client
	await Q.getByRole('button', { name: /Verschieben|Reschedule/ }).click(); await Q.locator('.bk-list button').first().waitFor(); await Q.locator('.bk-list button').nth(3).click()
	await Q.getByRole('button', { name: /^(Verschieben auf|Move to)/ }).click()
	const moved = await until(async () => (await rows()).find((x) => x.id === b.id && x.start !== b.start)); ok('moved by the client', !!moved); ok('a mail about the new time', !!(await until(() => mails(lena).length === 2)))
	await shot(G, 'guest-moved')
	// move by the host in the calendar
	const d = php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); $r=$d->one('rtv_rooms',['id'=>$d->one('rtv_bookings',['id'=>${b.id}])['room_id']]); echo json_encode([$r['cal_uri'],$r['cal_object']]);`)
	const [cal, obj] = JSON.parse(d)
	php(`$u=\\OCP\\Server::get(\\OCP\\IUserManager::class)->get('anna'); \\OCP\\Server::get(\\OCP\\IUserSession::class)->setUser($u); $bk=\\OCP\\Server::get(\\OCA\\DAV\\CalDAV\\CalDavBackend::class); $c=$bk->getCalendarByUri('principals/users/anna','${cal}'); $o=$bk->getCalendarObject($c['id'],'${obj}'); $v=\\Sabre\\VObject\\Reader::read($o['calendardata']); $e=$v->VEVENT; $s=$e->DTSTART->getDateTime()->modify('+1 day'); $f=$e->DTEND->getDateTime()->modify('+1 day'); $e->DTSTART->setDateTime($s); $e->DTEND->setDateTime($f); $bk->updateCalendarObject($c['id'],'${obj}',$v->serialize());`)
	ok('moved in the calendar: the client is told and the booking follows', !!(await until(async () => mails(lena).length === 3 && (await rows()).find((x) => x.id === b.id && x.start !== moved.start))), String(mails(lena).length))
	// the door opens: enter without knocking
	const now = Math.floor(Date.now() / 1000)
	php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); $d->update('rtv_bookings',['starts_at'=>${now + 300},'ends_at'=>${now + 2100}],['id'=>${b.id}]);`)
	await Q.goto(link.replace(/^https?:\/\/[^/]+/, URL_)); await Q.reload()
	const enter = Q.getByRole('link', { name: /Eintreten|Enter/ }); ok('the door shows ten minutes before', !!(await until(() => enter.isVisible())))
	await shot(G, 'guest-door')
	await enter.click(); await Q.locator('.rtv-gate, .rtv-room').first().waitFor({ timeout: 20000 }); ok('no password and no knocking', !(await Q.getByRole('button', { name: /Anklopfen|Knock/ }).count())); await shot(G, 'guest-room')
	// cancel
	await Q.goto(link.replace(/^https?:\/\/[^/]+/, URL_)); await Q.reload()
	await Q.getByRole('button', { name: /^Absagen|Cancel appointment/ }).click(); await Q.getByRole('button', { name: /Ja, |Yes, cancel/ }).click()
	ok('cancelled by the client', !!(await until(async () => (await rows()).every((x) => x.id !== b.id || x.state === 'off')))); ok('the host hears of it', !!(await until(() => mails('anna@example.test').length >= 3)))
	await shot(G, 'guest-off')
} catch (e) { ok('no step failed', false, String(e).slice(0, 900)); await shot(A, 'fail-host'); G && await shot(G, 'fail-guest') }
ok('no errors in the browser', !problems.length, problems.slice(0, 6).join(' | '))
console.log(bad ? `FAILED ${bad}` : 'FAILED 0')
await A.close(); await G?.close()
