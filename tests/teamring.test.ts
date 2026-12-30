import { describe, expect, it } from 'vitest'
import { angle, arc, clock, ring, SIZE, span } from '../src/teamring'

const day = (open: [number, number][], shifts: [number, number][][] = []) => ({ open, shifts })

describe('the week as a round table', () => {
	it('falls back to office hours when nothing is open or booked', () => {
		expect(span([day([])], [])).toEqual([540, 1020])
		expect(span([], [])).toEqual([540, 1020])
	})
	it('takes the full hours around everything open and booked', () => {
		expect(span([day([[570, 720]])], [])).toEqual([540, 720])
		expect(span([day([[600, 660]])], [{ at: 1410, mins: 30 }])).toEqual([600, 1440])
	})
	it('gives seven equal days that do not overlap, today at the top', () => {
		const hours: [number, number] = [540, 1020]
		for (let k = 0; k < 7; k++) {
			expect(angle(k, 540, hours)).toBeLessThan(angle(k, 1020, hours))
			expect(angle(k, 1020, hours)).toBeLessThan(angle(k + 1, 540, hours))
		}
		expect(angle(0, 540, hours)).toBeGreaterThanOrEqual(0)
		expect(angle(6, 1020, hours)).toBeLessThan(360)
		expect(angle(0, 0, hours)).toBe(angle(0, 540, hours))
	})
	it('keeps one to eight rings inside the drawing, side by side', () => {
		for (const n of [1, 2, 8]) {
			const rings = Array.from({ length: n }, (_, i) => ring(i, n))
			for (const a of rings) expect(a.r + a.w / 2).toBeLessThanOrEqual(SIZE / 2)
			for (let i = 1; i < n; i++) expect(Math.abs(rings[i].r - rings[i - 1].r)).toBeGreaterThanOrEqual((rings[i].w + rings[i - 1].w) / 2)
		}
	})
	it('draws arcs and writes clock times', () => {
		expect(arc(100, 0, 90)).toMatch(/^M[\d. -]+A100[ ,]100 0 0 1 [\d. -]+$/)
		expect(clock(0)).toBe('00:00')
		expect(clock(605)).toBe('10:05')
	})
})
