import { describe, expect, it } from 'vitest'
import { again, alike, lit, pieces, places, wordsOf } from '../src/papers/find'
import { markdown } from '../src/papers/plain'

const text = ['Offer for the stage', 'Stage, 8 by 6 metres, set up and taken down: 2,400 euros.', 'Lights and sound for two evenings: 1,150 euros.', 'The town pays the electricity.', 'Payment within 30 days.'].join('\n')
describe('the right place in a document', () => {
	it('finds the sentence that was talked about', async () => {
		const all = await pieces({ text })
		expect(places(all, wordsOf('how much were the lights in the stage offer'), 'Stage offer.pdf')[0].text).toContain('Lights')
		expect(places(all, wordsOf('who pays the electricity'), 'Stage offer.pdf')[0].text).toContain('town')
	})
	it('says nothing when only the name fits', async () => { expect(places(await pieces({ text }), wordsOf('look at the stage offer'), 'Stage offer.pdf')).toEqual([]) })
	it('reads tables row by row', async () => {
		const x = { paper: { k: 'grid' as const, sheets: [{ name: 'A', cols: [], more: false, rows: [{ n: 1, cells: [{ v: 'Item' }, { v: 'Euro' }] }, { n: 7, cells: [{ v: 'Bühne' }, undefined, { v: '2400' }] }] }] } }
		expect(places(await pieces(x), ['buhne'])[0]).toMatchObject({ row: 7, sheet: 0, text: 'Bühne · 2400' })
	})
	it('reads Markdown', async () => { expect((await pieces({ marks: markdown('# Title\n\n- one **bold** thing\n\n| a | b |\n|---|---|\n| c | d |') })).map((p) => p.text)).toEqual(['Title', 'one bold thing', 'a · b', 'c · d']) })
	it('whoever asks for the price gets the sum', () => {
		const all = ['Bühne mit Dach · 2.400 €', 'Lichttechnik für zwei Abende · 1.150 €', 'Zahlung', 'Bei Sturm wird die Bühne kostenlos an einem anderen Tag aufgebaut.'].map((text) => ({ text, page: 1 }))
		expect(places(all, ['kostet', 'lichttechnik', 'angebot', 'marz', 'buhnenbau'], 'Angebot Bühnenbau März.pdf')[0].text).toContain('1.150')
		expect(alike('kostet', 'kostenlos')).toBe(false)
	})
	it('a heading brings what follows it', async () => { expect((await pieces({ text: 'Payment\nHalf of it with the order, the rest later.' }))[0].more).toContain('Half') })
	it('finds the same place again', async () => { const all = await pieces({ text }); expect(again(all, { ...all[2] })).toBe(all[2]); expect(again(all, { text: 'nothing like it', page: 1 })).toBeNull() })
	it('knows endings and long words', () => { expect(alike('lichter', 'licht')).toBe(true); expect(alike('buhnenbau', 'buhne')).toBe(true); expect(alike('content', 'contest')).toBe(false); expect(alike('2026', '2025')).toBe(false) })
	it('lights up words and shortens around them', () => {
		expect(lit('Lights and sound', ['light']).filter((p) => p.on).map((p) => p.t)).toEqual(['Lights'])
		const l = lit('a '.repeat(400) + 'electricity ' + 'b '.repeat(400), ['electricity']); expect(l.some((p) => p.on)).toBe(true); expect(l.map((p) => p.t).join('').length).toBeLessThan(290)
	})
})
describe('rows of a PDF', () => {
	const pdf = (items: [string, number, number, number][]) => ({ pdf: { numPages: 1, getPage: async () => ({ getViewport: () => ({ height: 800, convertToViewportPoint: (x: number, y: number) => [x, 800 - y] }), getTextContent: async () => ({ items: items.map(([str, x, y, width]) => ({ str, transform: [1, 0, 0, 1, x, y], height: 12, width })) }), cleanup() {} }) } }) as any
	it('keeps the price with its item', async () => { expect((await pieces(pdf([['Lights for two evenings', 60, 600, 150], ['1,150', 460, 600, 40], ['Taking down', 60, 560, 70], ['380', 460, 560, 25]]))).map((p) => p.text)).toEqual(['Lights for two evenings · 1,150', 'Taking down · 380']) })
	it('keeps two columns apart', async () => { expect((await pieces(pdf([['A long line in the left column here', 60, 600, 200], ['Another long line in the right column', 330, 600, 200]]))).length).toBe(2) })
})
