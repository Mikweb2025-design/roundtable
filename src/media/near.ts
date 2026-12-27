import { useEffect, useState } from 'preact/hooks'

/**
 * How loud each person is for me, and from which side they come. I sit in the middle of a table of the size 1:
 * whoever stands on the ring HOME sounds as they are, closer is louder, further away is quieter, beyond the edge is silence.
 * Nothing of this leaves the browser.
 */
export interface Seat { x: number, y: number }
export const HOME = 0.6, NEAR = 0.27, EDGE = 0.9, OUT = 0.985, MOST = 2.5
const far = (s: Seat) => Math.hypot(s.x, s.y)
export const loud = (d: number) => (d >= OUT ? 0 : d <= HOME ? MOST ** ((HOME - Math.max(d, NEAR)) / (HOME - NEAR)) : 0.1 ** ((Math.min(d, EDGE) - HOME) / (EDGE - HOME)))
/** The other way round: where somebody has to stand to be that loud. */
export const reach = (g: number) => (g <= 0 ? 1.06 : g >= 1 ? HOME - (Math.log(Math.min(g, MOST)) / Math.log(MOST)) * (HOME - NEAR) : HOME + (Math.log(Math.max(g, 0.1)) / Math.log(0.1)) * (EDGE - HOME))
export const side = (x: number) => Math.max(-1, Math.min(1, x / 0.75))
/** Nobody sits on my lap, and nobody gets lost in the room. */
export const keep = (s: Seat): Seat => { const d = far(s), to = Math.max(NEAR, Math.min(1.1, d)); return d < 0.001 ? { x: 0, y: -NEAR } : { x: (s.x / d) * to, y: (s.y / d) * to } }
/** Places on the ring, from the left over the front to the right: nobody sits behind me. */
export const ring = (i: number, n: number): Seat => { const w = Math.min(2.3, 0.5 * Math.max(0, n - 1)), a = n < 2 ? 0 : -w + (2 * w * i) / (n - 1); return { x: Math.sin(a) * HOME, y: -Math.cos(a) * HOME } }

/** Learns how loud somebody usually speaks, from the moments in which they do, and says what brings them level with the others. */
export class Evener {
	private of = new Map<string, { mean: number, n: number }>()
	private static LEVEL = 0.5
	hear(who: string, v: number) {
		if (v < 0.05) return
		const x = this.of.get(who) ?? { mean: v, n: 0 }
		if (v < x.mean * 0.35) { x.mean += (v - x.mean) * 0.006; return } // a pause between the words, or one loud knock that slowly has to be forgotten
		x.n++; x.mean += (v - x.mean) * Math.max(0.025, 1 / x.n); this.of.set(who, x)
	}
	gain(who: string) { const x = this.of.get(who); return !x || x.n < 12 ? 1 : Math.max(0.55, Math.min(3, Evener.LEVEL / x.mean)) }
	forget() { this.of.clear() }
}

const KEY = 'roundtable.near'
const seats = new Map<string, Seat>(), told = new Set<() => void>(), evener = new Evener(), steady = new Map<string, number>()
let even = false, open = false
const good = (s: any): s is [number, number] => Array.isArray(s) && s.length === 2 && s.every((v) => typeof v === 'number' && Math.abs(v) < 1.2)
const load = () => { try { const d = JSON.parse(localStorage.getItem(KEY) ?? '{}'); even = !!d.even; for (const [k, s] of Object.entries(d.seats ?? {})) if (good(s)) seats.set(k, { x: s[0], y: s[1] }) } catch { /* private window */ } }
if (typeof localStorage !== 'undefined') load()
let later: ReturnType<typeof setTimeout> | undefined
const changed = () => {
	told.forEach((f) => f()); clearTimeout(later)
	// Silence is only for this call. Otherwise somebody would not be heard next week, and nobody would know why.
	later = setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify({ even, seats: Object.fromEntries([...seats].filter(([, s]) => far(s) < OUT).slice(-80).map(([k, s]) => [k, [+s.x.toFixed(3), +s.y.toFixed(3)]])) })) } catch { /* private window */ } }, 300)
}
export const near = {
	seat: (who: string) => seats.get(who),
	put(who: string, s: Seat | null) { seats.delete(who); if (s) seats.set(who, keep(s)); changed() },
	spread(all: string[]) { all.forEach((k, i) => seats.set(k, ring(i, all.length))); changed() },
	home(all: string[]) { all.forEach((k) => seats.delete(k)); changed() },
	get even() { return even },
	setEven(on: boolean) { even = on; steady.clear(); changed() },
	/** While the table is open every voice already takes the way it needs, so nothing stutters when the first one is moved. */
	setOpen(on: boolean) { open = on; told.forEach((f) => f()) },
	/** A new call: those who were silent are heard again. */
	fresh() { let any = false; for (const [k, s] of seats) if (far(s) >= OUT) { seats.delete(k); any = true } evener.forget(); steady.clear(); if (any) changed() },
	/** Ten times a second, for everybody in the call. */
	hear(who: string, v: number) {
		if (!even) return
		evener.hear(who, v); const g = evener.gain(who), was = steady.get(who) ?? 1
		if (Math.abs(g / was - 1) > 0.12) { steady.set(who, g); told.forEach((f) => f()) }
	},
	of(who: string): Voice {
		const s = seats.get(who), own = s ? loud(far(s)) : 1
		return { on: !!s || even || open, own, gain: Math.min(4, own * (even ? steady.get(who) ?? 1 : 1)), pan: s ? side(s.x) : null }
	},
}
export interface Voice { on: boolean, own: number, gain: number, pan: number | null }

/** Draws again when this person sounds different, and only then. */
export function useVoice(who: string): Voice | undefined {
	const [, set] = useState('')
	useEffect(() => { if (!who) return; const f = () => set(Object.values(near.of(who)).join()); told.add(f); f(); return () => { told.delete(f) } }, [who])
	return who ? near.of(who) : undefined
}
export function useNear() { const [, set] = useState(0); useEffect(() => { const f = () => set((x) => x + 1); told.add(f); return () => { told.delete(f) } }, []) }

/** The way of one voice to the loudspeaker. A limiter keeps a voice that is turned up from crackling. */
export function lift(c: AudioContext, gain: number) {
	const g = c.createGain(), l = c.createDynamicsCompressor(), back = c.createGain()
	g.gain.value = gain
	l.threshold.value = -6; l.knee.value = 3; l.ratio.value = 14; l.attack.value = 0.002; l.release.value = 0.12
	back.gain.value = 10 ** ((-6 * (1 - 1 / 14) * 0.6) / 20) // browsers make up for the limiter by themselves; this takes it back
	// One ear alone would otherwise get both sides on top of each other, and the middle less than before.
	back.channelCount = 1; back.channelCountMode = 'explicit'; back.gain.value *= Math.SQRT2
	g.connect(l).connect(back)
	return { in: g, out: back, set: (v: number) => g.gain.setTargetAtTime(v, c.currentTime, 0.06), free: () => { g.disconnect(); l.disconnect(); back.disconnect() } }
}
