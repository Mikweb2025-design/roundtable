// Twenty people want the same time at once: exactly one gets it. node tests/e2e/rush.mjs  (test server, rate limits off)
import { execFileSync } from 'node:child_process'
const URL_ = process.env.ROUNDTABLE_URL ?? 'http://localhost:8495', php = (code) => execFileSync('docker', ['exec', '-i', '-u', 'www-data', 'nc-roundtable', 'php'], { input: `<?php require '/var/www/html/lib/base.php'; \\OC_App::loadApps(); ${code}`, encoding: 'utf8' })
const make = (n) => JSON.parse(php(`$u=\\OCP\\Server::get(\\OCP\\IUserManager::class)->get('anna'); $u->setSystemEMailAddress('anna@example.test'); \\OCP\\Server::get(\\OCP\\IUserSession::class)->setUser($u); $c=\\OCP\\Server::get(\\OCA\\DAV\\CalDAV\\CalDavBackend::class); if (!$c->getCalendarByUri('principals/users/anna','personal')) $c->createCalendar('principals/users/anna','personal',[]); $p=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\PageService::class); echo json_encode(array_map(fn($i)=>$p->create('anna',['title'=>"Rush $i",'notice'=>0,'zone'=>'Europe/Berlin','mins'=>$i?60:30]), range(0,${n - 1})));`))
let bad = 0; const ok = (n, x, more = '') => { console.log(x ? 'ok   ' : 'FAIL ', n, x ? '' : more); if (!x) bad++ }
const pages = make(2)
async function visitor(slug) {
	const r = await fetch(`${URL_}/index.php/apps/roundtable/book/${slug}`), html = await r.text()
	const cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; '), token = html.match(/data-requesttoken="([^"]+)"/)[1]
	const headers = { cookie, requesttoken: token, 'Content-Type': 'application/json' }
	return { get: async (p) => (await fetch(`${URL_}/index.php/apps/roundtable/api${p}`, { headers })).json(), post: async (p, b) => { const x = await fetch(`${URL_}/index.php/apps/roundtable/api${p}`, { method: 'POST', headers, body: JSON.stringify(b) }); return { s: x.status, ...(await x.json().catch(() => ({}))) } } }
}
const count = (sql) => Number(php(`echo \\OCP\\Server::get(\\OCP\\IDBConnection::class)->executeQuery("${sql}")->fetchOne();`))
const who = await Promise.all(Array.from({ length: 20 }, () => visitor(pages[0].slug)))
const now = Math.floor(Date.now() / 1000), { slots } = await who[0].get(`/book/${pages[0].slug}/free?from=${now}&to=${now + 9 * 86400}`)
ok('there are free times', slots?.length > 5, JSON.stringify(slots))
const start = slots[2], tag = Date.now().toString(36)
const res = await Promise.all(who.map((v, i) => v.post(`/book/${pages[0].slug}`, { start, name: 'R' + i, mail: `r${i}.${tag}@outside.test`, note: '', zone: 'Europe/Berlin', lang: 'en', site: '' })))
const won = res.filter((r) => r.s === 200), lost = res.filter((r) => r.s === 409 && r.error === 'slot_taken')
ok('exactly one of twenty books it', won.length === 1 && lost.length === 19, JSON.stringify(res.map((r) => `${r.s} ${r.error ?? ''}`)))
ok('one room, one booking', count(`select count(*) from oc_rtv_bookings where starts_at=${start} and uid='anna'`) === 1 && count(`select count(*) from oc_rtv_rooms where name like 'Rush%' and starts_at=${start} and state='open'`) === 1)
// two kinds of appointment of one host, overlapping times
const b = await Promise.all([visitor(pages[0].slug), visitor(pages[1].slug)])
const later = slots[10]
const two = await Promise.all([b[0].post(`/book/${pages[0].slug}`, { start: later, name: 'A', mail: `a.${tag}@outside.test` }), b[1].post(`/book/${pages[1].slug}`, { start: later, name: 'B', mail: `b.${tag}@outside.test` })])
ok('two kinds of one host never overlap', two.filter((r) => r.s === 200).length === 1, JSON.stringify(two.map((r) => r.s + (r.error ?? ''))))
// cleaned up, so the next run finds the same free times
php(`$s=\\OCP\\Server::get(\\OCA\\RoundTable\\Service\\PageService::class); foreach ([${pages.map((p) => p.id)}] as $id) $s->remove('anna', $id);`)
console.log(bad ? `FAILED ${bad}` : 'FAILED 0')
