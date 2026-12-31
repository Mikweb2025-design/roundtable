// A new profile picture is seen at once, also after the page is opened again: node tests/e2e/face.mjs <picture.png>
import { chromium } from 'playwright-core'
const URL = process.env.ROUNDTABLE_URL || 'http://localhost:8497', PW = process.env.ROUNDTABLE_PASS, [pic] = process.argv.slice(2)
let bad = 0; const ok = (n, c, i = '') => { console.log((c ? 'ok   ' : 'FAIL ') + n + (c ? '' : '  ' + i)); bad += c ? 0 : 1 }
const b = await chromium.launch({ channel: 'chrome' }), P = await (await b.newContext({ locale: 'en-US' })).newPage()
P.setDefaultTimeout(15000)
await P.goto(URL + '/index.php/login'); await P.fill('#user', 'admin'); await P.fill('#password', PW); await P.locator('#password').press('Enter'); await P.waitForURL(/apps/)
const home = P.locator('.rtv-home .acts .me'), dialog = P.locator('.rtv-me .rtv-portrait .pick img')
// The middle pixel of a shown picture: red for the one that is uploaded here.
const red = (l) => l.evaluate(async (i) => { await i.decode(); const c = document.createElement('canvas'); c.width = c.height = 9; const g = c.getContext('2d'); g.drawImage(i, 0, 0, 9, 9); const [r, gg, bb] = g.getImageData(4, 4, 1, 1).data; return r > 180 && gg < 80 && bb < 80 })
await P.goto(URL + '/index.php/apps/roundtable'); await home.locator('img').waitFor()
ok('before: not the new picture', !(await red(home.locator('img'))))
await home.click(); await dialog.waitFor(); await dialog.evaluate((i) => i.decode())
await P.locator('.rtv-me .rtv-portrait input[type=file]').setInputFiles(pic); await P.getByRole('button', { name: 'Take this one' }).click()
await P.locator('.rtv-me .rtv-portrait').getByRole('button', { name: 'Remove it' }).waitFor()
ok('in the dialog at once', await red(dialog))
await P.locator('.rtv-me footer .go').click(); await P.locator('.rtv-me').waitFor({ state: 'detached' })
ok('on the start page at once', await red(home.locator('img')))
await home.click(); await dialog.waitFor(); ok('the dialog opened again', await red(dialog)); await P.keyboard.press('Escape')
await P.reload(); await home.locator('img').waitFor(); ok('after opening the page again', await red(home.locator('img')))
await P.evaluate(async () => { await fetch(OC.generateUrl('/apps/roundtable/api/look/picture'), { method: 'DELETE', headers: { requesttoken: OC.requestToken } }) })
await b.close(); process.exit(bad ? 1 : 0)
