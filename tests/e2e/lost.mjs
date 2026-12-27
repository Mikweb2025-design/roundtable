// What 0.31 put right in the chat: words that got lost, a page that got into the wrong message, answers without what they answer. node tests/e2e/lost.mjs <dir>
import { api, person, problems } from './lib.mjs'
const out = process.argv[2], sleep = (ms) => new Promise((r) => setTimeout(r, ms)); let bad = 0
const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, x) }
const [A, M] = await Promise.all([person('anna'), person('marco')]), P = A.page, field = (p = P) => p.locator('.rtv-chat textarea').first()
await A.app(); await M.app(); const mk = (name) => api(A, 'POST', '/rooms', { name, kind: 'space', members: ['marco'] }).then((x) => x.token), one = await mk('Lost one'), two = await mk('Lost two')
try {
	const first = await api(M, 'POST', `/r/${one}/messages`, { body: 'The very first words of all', key: 'k0' })
	for (let i = 0; i < 130; i += 10) await Promise.all(Array.from({ length: 10 }, (_, j) => api(M, 'POST', `/r/${one}/messages`, { body: `line ${i + j}`, key: `k${i + j + 1}` })))
	const answer = await api(M, 'POST', `/r/${one}/messages`, { body: 'I answer to the beginning', replyTo: first.id, key: 'ka' }); await api(M, 'POST', `/r/${one}/messages`, { body: 'the end', key: 'ke' })
	await A.app('/chat/' + one); await P.getByText('I answer to the beginning').waitFor(); ok('an answer shows what it answers, however far up', await P.locator('#m' + answer.id).getByText('The very first words of all').count() === 1)
	const at = Math.floor(Date.now() / 1000) + 3; await P.evaluate(async ([t, id, at]) => { await fetch(OC.generateUrl(`/apps/roundtable/api/r/${t}/later`), { method: 'POST', headers: { 'Content-Type': 'application/json', requesttoken: OC.requestToken }, body: JSON.stringify({ body: 'said later', at, replyTo: id }) }) }, [one, first.id, at])
	// the line breaks while something is sent, and somebody goes to another conversation meanwhile
	await P.route(/\/api\/r\/[^/]+\/(messages|state|sync)/, (r) => (r.request().url().includes(one) ? r.abort() : r.continue())); await field().fill('Do not lose me'); await P.keyboard.press('Enter'); await sleep(300)
	await P.evaluate((t) => { history.pushState(null, '', OC.generateUrl('/apps/roundtable/chat/' + t)); dispatchEvent(new PopStateEvent('popstate')) }, two); await sleep(1200); await P.evaluate((t) => { history.pushState(null, '', OC.generateUrl('/apps/roundtable/chat/' + t)); dispatchEvent(new PopStateEvent('popstate')) }, one)
	const back = await P.waitForFunction(() => document.querySelector('.rtv-chat textarea')?.value === 'Do not lose me', null, { timeout: 16000 }).then(() => true, () => false); ok('unsent words come back into the open field', back, await field().inputValue().catch(() => '')); await P.unroute(/\/api\/r\/[^/]+\/(messages|state|sync)/); if (!back) await P.screenshot({ path: out + '/lost1.png' })
	// a server in between gives up although the message arrives
	await A.app('/chat/' + two); await field().waitFor(); await field().fill(''); let cut = 1; await P.route(/\/api\/r\/[^/]+\/messages$/, async (r) => { if (r.request().method() === 'POST' && cut) { cut = 0; await r.fetch(); return r.fulfill({ status: 504, body: 'Gateway Time-out' }) } return r.continue() })
	await field().fill('Only once please'); await P.keyboard.press('Enter'); await sleep(4000); const st = await api(A, 'GET', `/r/${two}/state`); ok('after a gateway timeout the words stand there once, and the field is empty', st.messages.filter((m) => m.body === 'Only once please').length === 1 && await field().inputValue() === '' && await P.locator('.rtv-chat .log').getByText('Only once please').count() === 1); await P.unroute(/\/api\/r\/[^/]+\/messages$/)
	await sleep(500); await api(M, 'POST', `/r/${one}/messages`, { body: 'tick', key: 'kt' }); const late = (await api(M, 'GET', `/r/${one}/state`)).messages.find((m) => m.body === 'said later'); ok('what was said later is still an answer', late?.replyTo === first.id, JSON.stringify(late ?? 'not sent yet').slice(0, 90))
	// minutes that could not be kept
	await api(A, 'POST', `/r/${two}/points`, { title: 'Budget', minutes: 10 }); await A.app('/r/' + two); const box = P.locator('.rtv-min input').first(); await box.waitFor(); await P.route(/\/points\/\d+$/, (r) => r.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"forbidden"}' })); await P.locator('.rtv-min').first().getByRole('button', { name: 'More time' }).click(); await sleep(1800); ok('minutes that were refused jump back', await box.inputValue() === '10', await box.inputValue())
} catch (e) { bad++; console.log('FAIL', String(e.message).split('\n').slice(0, 4).join(' | ')); await P.screenshot({ path: out + '/lost-fail.png' }) }
await api(A, 'DELETE', '/r/' + one).catch(() => {}); await api(A, 'DELETE', '/r/' + two).catch(() => {})
console.log('problems', [...new Set(problems)].filter((x) => !/504|403|Failed to load|ERR_FAILED/.test(x)), 'FAILED', bad); await Promise.all([A, M].map((p) => p.close()))
