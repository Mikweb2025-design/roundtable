// Preparing and closing an appointment: questions, files, running late, topics, video, agreement, earlier times, languages, embedding. node tests/e2e/book2.mjs <dir> <mailbox dir>
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { api, person, problems, URL_ } from './lib.mjs'
const [, , dir, box] = process.argv, until = async (f, ms = 12000) => { const e = Date.now() + ms; for (;;) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; if (Date.now() > e) return null; await new Promise((r) => setTimeout(r, 250)) } }
let bad = 0; const ok = (n, x, more = '') => { console.log(x ? 'ok   ' : 'FAIL ', n, x ? '' : more); if (!x) bad++ }
const php = (code) => execFileSync('docker', ['exec', '-i', '-u', 'www-data', 'nc-roundtable', 'php'], { input: `<?php require '/var/www/html/lib/base.php'; \\OC_App::loadApps(); ${code}`, encoding: 'utf8' })
php(`$b=\\OCP\\Server::get(\\OCA\\DAV\\CalDAV\\CalDavBackend::class); if (!$b->getCalendarByUri('principals/users/anna','personal')) $b->createCalendar('principals/users/anna','personal',[]); $d=\\OCP\\Server::get(\\OCP\\IDBConnection::class); foreach (['rtv_cells','rtv_bookings','rtv_pages'] as $t) $d->executeStatement('DELETE FROM *PREFIX*'.$t);`)
const mails = (to) => readdirSync(box).filter((f) => f.includes(to)).sort().map((f) => readFileSync(`${box}/${f}`, 'latin1').replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))))
const tag = Date.now().toString(36), shot = (p, n) => p.page.screenshot({ path: `${dir}/${n}.png` })
const A = await person('anna'); let G, H
try {
	await A.app('/#bookings'); await A.page.locator('.rtv-bk').waitFor()
	const all = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [d, [['00:00', '24:00']]]))
	const page = await api(A, 'POST', '/pages', { title: 'Beratung ' + tag, mins: 30, step: 30, notice: 0, padBefore: 5, padAfter: 15, zone: 'Europe/Berlin', hours: all, on: true, uploads: true, waits: true, embed: 'example.com, javascript:alert(1)', asks: [{ q: 'Worum geht es?', type: 'text', required: true }, { q: 'Schon Kunde?', type: 'yesno' }, { q: 'Bereich', type: 'choice', opts: ['Netz', 'Cloud'] }, { q: 'leer', type: 'choice', opts: ['x', 'y'] }] })
	ok('an appointment type with questions, files and one allowed website', page.asks?.length === 4 && page.uploads && page.embed === 'https://example.com', JSON.stringify(page))
	const words = await api(A, 'PUT', `/pages/${page.id}`, { words: { fr: { title: 'Conseil ' + tag, about: '', asks: ['De quoi s’agit-il ?'] } } })
	ok('its words in another language are kept', words.words?.fr?.title === 'Conseil ' + tag, JSON.stringify(words.words))
	const head = await fetch(`${URL_}/index.php/apps/roundtable/book/${page.slug}?embed=1`), plain = await fetch(`${URL_}/index.php/apps/roundtable/book/${page.slug}`)
	ok('only the embedded page may be framed, and only by that website', /frame-ancestors[^;]*https:\/\/example\.com/.test(head.headers.get('content-security-policy')) && !/example\.com/.test(plain.headers.get('content-security-policy')), head.headers.get('content-security-policy'))
	const link = page.link.replace(/^https?:\/\/[^/]+/, URL_)
	const book = async (who, mail, pick = 'last', lang = 'de-DE') => {
		const P = await person('guest' + who, { guest: true, w: 390, h: 844, lang }); const Q = P.page
		await Q.goto(link); await Q.locator('.bk-grid button:not(:disabled)').first().waitFor({ timeout: 20000 })
		const days = Q.locator('.bk-grid button:not(:disabled)'); await (pick === 'last' ? days.last() : days.first()).click()
		await Q.locator('.bk-list button').first().waitFor(); await (pick === 'last' ? Q.locator('.bk-list button').last() : Q.locator('.bk-list button').first()).click()
		await Q.locator('input[name="name"]').fill(who + ' Test'); await Q.locator('input[name="mail"]').fill(mail)
		return P
	}
	G = await book('Lena', `lena.${tag}@outside.test`, 'first'); let Q = G.page
	await Q.locator('.bk-form button[type="submit"]').click()
	ok('a question that must be answered is asked for', await until(() => Q.locator('.bk-alert').count()))
	await Q.locator('textarea[name="ask0"]').fill('Angebot für das neue Netz'); await Q.getByRole('radio', { name: 'Ja' }).check(); await Q.getByRole('radio', { name: 'Netz' }).check(); await shot(G, 'b2-form')
	await Q.locator('.bk-form button[type="submit"]').click(); await Q.locator('.ticket').waitFor(); ok('booked with the answers', true)
	const rows = async () => (await api(A, 'GET', '/bookings?past=0')).bookings
	let b = (await rows()).find((x) => x.clientName === 'Lena Test'); ok('the host reads them', b?.answers?.length === 3 && b.answers[0].a.startsWith('Angebot'), JSON.stringify(b?.answers))
	writeFileSync(`${dir}/plan.pdf`, '%PDF-1.4 test'); writeFileSync(`${dir}/evil.html`, '<script>1</script>')
	await Q.locator('.bk-box input[type=file]').setInputFiles(`${dir}/plan.pdf`); await Q.locator('.bk-files li').waitFor()
	await Q.locator('.bk-box input[type=file]').setInputFiles(`${dir}/evil.html`); ok('a web page is refused', !!(await until(() => Q.locator('.bk-alert').filter({ hasText: /Art Datei|kind of file/ }).count())))
	b = (await rows()).find((x) => x.id === b.id); ok('the file is with the host', b.files.length === 1 && b.files[0].name === 'plan.pdf' && /\/f\/\d+/.test(b.files[0].link), JSON.stringify(b.files))
	const code = new URL(Q.url()).hash.slice(3), token = new URL(Q.url()).pathname.split('/').pop()
	const post = (what, body, c = code) => Q.evaluate(async ([u, x]) => { const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(x) }); return [r.status, r.headers.get('content-type')?.includes('json') ? await r.json() : (await r.arrayBuffer()).byteLength] }, [`/index.php/apps/roundtable/api/booking/${token}/${what}`, { code: c, ...body }])
	ok('a wrong secret gets nothing', (await post('unfile', { id: 1 }, 'x'.repeat(32)))[0] === 404)
	ok('no other file of the host can be taken away', (await post('unfile', { id: 3 }))[0] === 404)
	const topics = await api(A, 'POST', `/bookings/${b.id}/propose`); ok('topics are proposed from the answers', topics.topics.length >= 1 && topics.topics.reduce((s, x) => s + x.minutes, 0) <= 30, JSON.stringify(topics))
	ok('and put on the table once', (await api(A, 'POST', `/bookings/${b.id}/topics`, { items: topics.topics })).set >= 1 && (await api(A, 'POST', `/bookings/${b.id}/topics`, { items: topics.topics })).error === 'not_now')
	// video instead
	await A.page.reload(); await A.page.locator('.rtv-bk-list').first().waitFor()
	await A.page.getByRole('button', { name: 'Answer by video' }).first().click(); await A.page.getByRole('button', { name: 'Start recording' }).click(); await A.page.waitForTimeout(2500)
	await A.page.getByRole('button', { name: /^Stop/ }).click(); await A.page.getByRole('button', { name: 'Send to them' }).click()
	ok('the video is sent', !!(await until(async () => (await rows()).find((x) => x.id === b.id)?.video)))
	await Q.reload(); await Q.getByRole('button', { name: /Video ansehen/ }).click(); ok('and plays on the client’s page', !!(await until(() => Q.locator('.bk-box video').evaluate((v) => v.readyState >= 1))))
	await shot(G, 'b2-ticket')
	// running late
	const now = Math.floor(Date.now() / 1000)
	php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); $d->update('rtv_bookings',['starts_at'=>${now + 600},'ends_at'=>${now + 2400}],['id'=>${b.id}]);`)
	await Q.reload(); await Q.getByRole('button', { name: '5 Min.', exact: true }).click(); ok('the client says they are late', !!(await until(async () => (await rows()).find((x) => x.id === b.id)?.late === 5)))
	H = await book('Omar', `omar.${tag}@outside.test`, 'first'); await H.page.locator('textarea[name="ask0"]').fill('Frage'); await H.page.locator('.bk-form button[type="submit"]').click(); await H.page.locator('.ticket').waitFor()
	let o = (await rows()).find((x) => x.clientName === 'Omar Test')
	php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); $d->update('rtv_bookings',['starts_at'=>${now + 2400},'ends_at'=>${now + 4200}],['id'=>${o.id}]);`)
	const late = await api(A, 'POST', `/bookings/${b.id}/late`, { minutes: 10 }); ok('the next one is offered a later start', late.asked === 1, JSON.stringify(late))
	await H.page.reload(); await H.page.getByRole('button', { name: /Späteren Beginn annehmen/ }).click()
	ok('which moves only when they say yes', !!(await until(async () => (await rows()).find((x) => x.id === o.id)?.start >= now + 2400 + 600)))
	// earlier time: Lena gives hers back, Omar waits
	php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); $d->update('rtv_bookings',['starts_at'=>${now + 20 * 86400},'ends_at'=>${now + 20 * 86400 + 1800},'wait'=>1,'client_zone'=>'UTC'],['id'=>${o.id}]);`)
	const hour = new Date().getUTCHours(), zone = hour >= 8 && hour < 21 ? 'UTC' : 'Asia/Tokyo'
	const free = Number(php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); echo \\OCP\\Server::get(\\OCA\\RoundTable\\Service\\SlotService::class)->free($d->one('rtv_pages',['id'=>${page.id}]),time(),time()+2*86400,time()+4*86400)[0] ?? 0;`))
	php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); $d->update('rtv_bookings',['client_zone'=>'${zone}'],['id'=>${o.id}]); \\OCP\\Server::get(\\OCA\\RoundTable\\Service\\BookingService::class)->offerFreed('anna', ${free});`)
	await H.page.reload(); await shot(H, 'b2-earlier'); await H.page.getByRole('button', { name: /Diesen Termin nehmen/ }).click()
	ok('the freed time is taken with one tap', !!(await until(async () => (await rows()).find((x) => x.id === o.id)?.start === free)))
	// inside another website: the appointment is looked after in a tab of its own
	const E = await person('guestEmbed', { guest: true, w: 390, h: 844, lang: 'de-DE' }); await E.page.goto(link + '?embed=1'); await E.page.locator('.bk-list button').first().click()
	await E.page.locator('input[name="name"]').fill('Ida Test'); await E.page.locator('input[name="mail"]').fill(`ida.${tag}@outside.test`); await E.page.locator('textarea[name="ask0"]').fill('Frage'); await E.page.locator('.bk-form button[type="submit"]').click()
	const out = E.page.getByRole('link', { name: 'Zu Ihrem Termin' }); await out.waitFor().catch(async (e) => { await shot(E, 'b2-embed'); throw e }); ok('embedded: booked, with a link out of the frame', (await out.getAttribute('target')) === '_blank' && /\/booking\/\w+#c=\w{32}/.test(await out.getAttribute('href'))); await E.close()
	// agreement after the meeting
	php(`$d=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\Db::class); $d->update('rtv_bookings',['starts_at'=>${now - 3600},'ends_at'=>${now - 1800},'state'=>'done'],['id'=>${b.id}]); $r=$d->one('rtv_bookings',['id'=>${b.id}])['room_id']; $d->insert('rtv_moments',['room_id'=>$r,'call_id'=>0,'point_id'=>0,'kind'=>'decision','body'=>'Angebot bis Freitag','assignee'=>'','due'=>'','actor'=>'anna','actor_name'=>'Anna','created_at'=>time(),'task_uri'=>'']);`)
	const draft = await api(A, 'POST', `/bookings/${b.id}/propose`); ok('the agreement starts from the decisions', draft.deal?.[0]?.text === 'Angebot bis Freitag', JSON.stringify(draft))
	await Q.reload(); ok('nothing reaches the client before the host sends it', !(await Q.locator('.bk-box.deal').count()))
	await api(A, 'POST', `/bookings/${b.id}/deal`, { items: draft.deal }); await Q.reload(); await Q.getByRole('button', { name: 'Einverstanden' }).click()
	await Q.locator('.bk-ok').waitFor(); await shot(G, 'b2-deal')
	ok('both have confirmed', !!(await until(async () => (await api(A, 'GET', '/bookings?past=1')).bookings.find((x) => x.id === b.id)?.deal?.agreed)))
	await A.page.reload(); await A.page.locator('.rtv-bk-list').first().waitFor(); await A.page.waitForTimeout(800); await shot(A, 'b2-host')
	await A.page.getByRole('button', { name: /Settings of/ }).first().click(); await A.page.getByRole('button', { name: 'More settings' }).click(); await A.page.locator('.rtv-bk-rest .ask').first().scrollIntoViewIfNeeded(); await shot(A, 'b2-settings')
} catch (e) { await shot(A, 'b2-fail').catch(() => {}); ok('the run finished', false, String(e).slice(0, 600)) } finally {
	const real = problems.filter((p) => !/status of 4(09|15|00)|console:.*(409|415|400)/.test(p))
	ok('no errors in the browsers', !real.length, real.slice(0, 5).join(' | '))
	await Promise.all([A, G, H].filter(Boolean).map((p) => p.close())); console.log('FAILED', bad)
}
