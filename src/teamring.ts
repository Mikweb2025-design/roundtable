// SPDX-License-Identifier: AGPL-3.0-or-later
// The geometry of the week as a round table: seven sectors, one ring for everybody who takes appointments.

export type Ranges = [number, number][]
export const SIZE = 600, MID = SIZE / 2
const INNER = 108, OUTER = 226, GAP = 5
const SECTOR = 360 / 7

/** The hours the sectors stand for: the earliest opening to the latest closing of the week, on full hours. */
export function span(days: { open: Ranges }[], dots: { at: number, mins: number }[] = []): [number, number] {
	const all = [...days.flatMap((d) => d.open), ...dots.map((d): [number, number] => [d.at, Math.min(1440, d.at + d.mins)])]
	if (!all.length) return [540, 1020]
	const lo = Math.floor(Math.min(...all.map((r) => r[0])) / 60) * 60
	const hi = Math.ceil(Math.max(...all.map((r) => r[1])) / 60) * 60
	return [lo, Math.max(hi, lo + 60)]
}

/** Degrees clockwise from the top. Times outside the span stay at its ends. */
export function angle(day: number, minute: number, [lo, hi]: [number, number]): number {
	const k = Math.max(0, Math.min(1, (minute - lo) / (hi - lo)))
	return day * SECTOR + GAP / 2 + k * (SECTOR - GAP)
}

/** The middle and the width of the ring of one seat: the first one outermost. */
export function ring(seat: number, seats: number): { r: number, w: number } {
	const band = (OUTER - INNER) / Math.max(1, seats), w = Math.min(30, band * .72)
	return { r: OUTER - band * seat - band / 2, w }
}

export function point(r: number, deg: number): [number, number] {
	const a = (deg - 90) * Math.PI / 180
	return [Math.round((MID + r * Math.cos(a)) * 100) / 100, Math.round((MID + r * Math.sin(a)) * 100) / 100]
}

export function arc(r: number, from: number, to: number): string {
	const end = Math.min(to, from + 359.9)
	const [x1, y1] = point(r, from), [x2, y2] = point(r, end)
	return `M${x1} ${y1}A${r} ${r} 0 ${end - from > 180 ? 1 : 0} 1 ${x2} ${y2}`
}

export const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
