import { describe, expect, it } from 'vitest'
import { EDGE, Evener, HOME, keep, loud, MOST, NEAR, reach, ring, side } from '../src/media/near'

describe('voices around me', () => {
	it('sounds as usual on the ring, louder inside, quieter outside, silent beyond the table', () => {
		expect(loud(HOME)).toBeCloseTo(1); expect(loud(NEAR)).toBeCloseTo(MOST); expect(loud(0)).toBeCloseTo(MOST); expect(loud(EDGE)).toBeCloseTo(0.1); expect(loud(1)).toBe(0)
		for (let d = 0; d < 1.1; d += 0.01) expect(loud(d + 0.01)).toBeLessThanOrEqual(loud(d) + 1e-9)
	})
	it('finds the place for a loudness again', () => { for (const g of [0.1, 0.3, 1, 1.7, 2.5]) expect(loud(reach(g))).toBeCloseTo(g); expect(loud(reach(0))).toBe(0) })
	it('keeps everybody off my lap and in the room', () => { expect(Math.hypot(...Object.values(keep({ x: 0, y: 0 })))).toBeCloseTo(NEAR); expect(Math.hypot(...Object.values(keep({ x: 9, y: 9 })))).toBeCloseTo(1.1) })
	it('spreads them from the left to the right and nobody on the same spot', () => {
		for (const n of [1, 2, 3, 8, 30]) { const p = Array.from({ length: n }, (_, i) => ring(i, n)); p.forEach((s) => expect(loud(Math.hypot(s.x, s.y))).toBeCloseTo(1)); expect(new Set(p.map((s) => s.x.toFixed(4) + s.y.toFixed(4))).size).toBe(n); if (n > 1) { expect(side(p[0].x)).toBeLessThan(0); expect(side(p[n - 1].x)).toBeGreaterThan(0) } }
		expect(ring(0, 1).x).toBe(0)
	})
	it('brings quiet and loud voices together, and pauses do not count', () => {
		const e = new Evener()
		for (let i = 0; i < 400; i++) { e.hear('quiet', i % 4 ? 0.2 : 0.01); e.hear('loud', i % 4 ? 0.9 : 0.06) }
		expect(0.2 * e.gain('quiet')).toBeCloseTo(0.5, 1); expect(0.9 * e.gain('loud')).toBeCloseTo(0.5, 1); expect(e.gain('nobody')).toBe(1)
	})
	it('does not blow up a murmur without end', () => { const e = new Evener(); for (let i = 0; i < 99; i++) e.hear('a', 0.06); expect(e.gain('a')).toBe(3) })
	it('forgets a knock and hears when somebody becomes quieter', () => { const e = new Evener(); e.hear('a', 1); for (let i = 0; i < 1500; i++) e.hear('a', 0.2 + (i % 5) / 50); expect(e.gain('a')).toBeGreaterThan(1.7); for (let i = 0; i < 300; i++) e.hear('b', 0.6); for (let i = 0; i < 1500; i++) e.hear('b', 0.2); expect(e.gain('b')).toBeGreaterThan(2.2) })
})
