// A page that was open while the app was updated: the part for calls is gone, the page loads itself anew and the call opens.
import { chromium } from 'playwright-core'
const URL = process.env.ROUNDTABLE_URL || 'http://localhost:8497', PW = process.env.ROUNDTABLE_PASS
let bad = 0; const ok = (n, c) => { console.log((c ? 'ok   ' : 'FAIL ') + n); bad += c ? 0 : 1 }
const b = await chromium.launch({ channel: 'chrome', args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
const ctx = await b.newContext({ locale: 'en-US', permissions: ['camera', 'microphone'], serviceWorkers: 'block' }), P = await ctx.newPage()
P.setDefaultTimeout(20000)
await P.goto(URL + '/index.php/login'); await P.fill('#user', 'admin'); await P.fill('#password', PW); await P.locator('#password').press('Enter'); await P.waitForURL(/apps/)
let gone = true, loads = 0, missed = 0
await ctx.route(/\/js\/parts\/incall-.*\.mjs/, (r) => { if (gone) { missed++; return r.fulfill({ status: 404, body: '' }) } return r.continue() })
P.on('load', () => loads++)
await P.goto(URL + '/index.php/apps/roundtable'); await P.locator('.rtv-home .acts .me').waitFor()
loads = 0
await P.getByRole('button', { name: 'Start now' }).click()
for (let i = 0; i < 100 && loads === 0; i++) await P.waitForTimeout(150)
ok('the part was missing and the page loaded itself anew', missed > 0 && loads === 1)
gone = false
// The fresh page stands in the room that was just made; from there the call opens as always.
await P.getByRole('button', { name: 'Start call' }).click()
await P.locator('.mirrorbox').waitFor()
await P.getByRole('button', { name: /^(Join|Start call)$/ }).last().click()
await P.locator('.rtv-tile').first().waitFor()
ok('the call opens', true)
const token = new globalThis.URL(P.url()).pathname.split('/').pop()
await P.evaluate(async (t) => { await fetch(OC.generateUrl('/apps/roundtable/api/r/' + t), { method: 'DELETE', headers: { requesttoken: OC.requestToken } }) }, token)
await b.close(); process.exit(bad ? 1 : 0)
