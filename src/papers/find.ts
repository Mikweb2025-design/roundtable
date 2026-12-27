import type { Block, Paper } from './model'
import type { Read } from './open'
import type { Inline, Mark } from './plain'

/** A place in a document: the words that stand there, and on which page. `band` is where they are on the page of a PDF, in parts of it; `sheet` and `row` in a table; `more` is what follows a heading. */
export interface Spot { text: string, page: number, band?: [top: number, height: number], sheet?: number, row?: number, more?: string }

export const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
export const wordsOf = (s: string) => plain(s).match(/[\p{L}\p{N}]+/gu) ?? []
/** The same word, perhaps with another ending or inside a longer one. */
export function alike(a: string, b: string) {
	if (a === b) return true
	const short = Math.min(a.length, b.length); if (short < 4 || /^\d+$/.test(a) || /^\d+$/.test(b)) return false
	let same = 0; while (same < short && a[same] === b[same]) same++
	return (same >= Math.max(4, short - 1) && Math.abs(a.length - b.length) <= (same === short ? 3 : 2)) || (short >= 5 && (a.includes(b) || b.includes(a)))
}

const line = (s: string) => s.replace(/\s+/g, ' ').trim()
const inline = (l: Inline[]): string => l.map((x) => (typeof x === 'string' ? x : typeof x.c === 'string' ? x.c : inline(x.c as Inline[]))).join('')
const block = (b: Block): string[] => (b.k === 'p' ? [line(b.runs.map((r) => r.t).join(''))] : b.k === 't' ? b.rows.map((r) => line(r.cells.map((c) => c.body.flatMap(block).join(' ')).join(' · '))) : [])
const marks = (l: Mark[]): string[] => l.flatMap((m) => (m.k === 'h' || m.k === 'p' ? [line(inline(m.c))] : m.k === 'code' ? m.text.split('\n').map(line) : m.k === 'quote' ? marks(m.c) : m.k === 'table' ? m.rows.map((r) => line(r.map(inline).join(' · '))) : m.k === 'list' ? m.items.flatMap((i) => marks(i.c)) : []))
const paper = (p: Paper): Spot[] => (p.k === 'text' ? p.pages.flatMap((l, i) => l.flatMap(block).map((text) => ({ text, page: i + 1 })))
	: p.k === 'slides' ? p.slides.flatMap((s, i) => s.shapes.flatMap((x) => (x.body ?? []).flatMap(block)).map((text) => ({ text, page: i + 1 })))
	: p.sheets.flatMap((g, sheet) => g.rows.map((r) => ({ text: line(r.cells.filter((c) => c && !c.gone && c.v).map((c) => c!.v).join(' · ')), page: 1, sheet, row: r.n }))))

/** Everything a document says, piece by piece. A long book is read up to a point where nobody waits for it. */
export async function pieces(x: Read, most = 150, stop?: AbortSignal): Promise<Spot[]> {
	const all = await split(x, most, stop)
	all.forEach((s, i) => { const next = all[i + 1]; if (s.row === undefined && s.text.length < 28 && !/\d/.test(s.text) && next?.page === s.page && next.text.length > s.text.length) s.more = next.text })
	return all
}
async function split(x: Read, most: number, stop?: AbortSignal): Promise<Spot[]> {
	if ('text' in x) return x.text.slice(0, 2e6).split('\n').slice(0, 5000).map((s) => ({ text: line(s).slice(0, 600), page: 1 })).filter((s) => s.text)
	if ('marks' in x) return marks(x.marks).map((text) => ({ text, page: 1 })).filter((s) => s.text)
	if ('paper' in x) return paper(x.paper).filter((s) => s.text)
	const out: Spot[] = []
	for (let i = 1; i <= Math.min(most, x.pdf.numPages) && !stop?.aborted; i++) {
		const p = await x.pdf.getPage(i), v = p.getViewport({ scale: 1 }), rows: { text: string, y: number, h: number, x: number, end: number }[] = []
		for (const it of (await p.getTextContent()).items as { str: string, transform: number[], height: number, width: number }[]) {
			if (!it.str?.trim()) continue
			const [px, py] = v.convertToViewportPoint(it.transform[4], it.transform[5]), h = it.height || Math.abs(it.transform[3]) || 10, r = rows[rows.length - 1]
			// Pieces of one line stand on the same height and near each other; a second column is a line of its own.
			// The price at the end of a row belongs to what stands before it, however far away it is.
			if (r && Math.abs(r.y - py) < h * .5 && px > r.end && px - r.end >= h * 3.5 && it.str.trim().length < 25) { r.text += ' · ' + it.str; r.end = px + it.width } else if (r && Math.abs(r.y - py) < h * .5 && px - r.end < h * 3.5) { r.text += (px - r.end > h * .18 ? ' ' : '') + it.str; r.end = Math.max(r.end, px + it.width); r.h = Math.max(r.h, h) } else rows.push({ text: it.str, y: py, h, x: px, end: px + it.width })
		}
		// Lines close together are one paragraph.
		let group: typeof rows = []
		const done = () => { if (!group.length) return; const top = group[0].y - group[0].h * 1.05, end = group[group.length - 1].y + group[group.length - 1].h * .35; out.push({ text: line(group.map((g) => g.text).join(' ')), page: i, band: [top / v.height, (end - top) / v.height] }); group = [] }
		for (const r of rows) { const l = group[group.length - 1]; if (l && (r.y - l.y > l.h * 1.9 || r.y < l.y || Math.abs(r.x - l.x) > 40 || group.length > 4)) done(); group.push(r) }
		done(); if (i > 1) p.cleanup()
	}
	return out
}

/** Short words say nothing, unless there are no others. */
const telling = (said: string[]) => { const l = [...new Set(said.map(plain))], some = l.filter((w) => w.length > 3 || /^\d{2,}$/.test(w)); return some.length ? some : l.filter((w) => w.length > 1) }
const PRICE = /^(kost|cost|preis|price|prezz|prix|preci|teuer|much|quant|wieviel|betrag|import|euro)/, MONEY = /[€$£]|\b(eur|euro|chf)\b|\d[.,]\d{2}\b/i
/** The places that fit best to what was said. Words that stand everywhere in the document, or in its name, say little. */
export function places(all: Spot[], said: string[], name = '', most = 6): Spot[] {
	const heard = telling(said), sets = all.map((s) => new Set(wordsOf(s.text))), often = new Map<string, number>(), hits = all.map(() => new Set<string>()), title = wordsOf(name), money = said.some((w) => PRICE.test(plain(w)))
	const known = new Map<string, string[]>(); for (const s of sets) for (const w of s) if (!known.has(w)) known.set(w, heard.filter((h) => alike(h, w)))
	sets.forEach((s, i) => { for (const w of s) for (const h of known.get(w)!) hits[i].add(h); for (const h of hits[i]) often.set(h, (often.get(h) ?? 0) + 1) })
	const named = new Set(heard.filter((h) => title.some((w) => alike(h, w)))), rank = all.map((s, i) => {
		let v = 0, own = 0; for (const h of hits[i]) { const w = Math.log(1 + all.length / often.get(h)!); v += named.has(h) ? w * .3 : w; if (!named.has(h)) own++ }
		if (own && money && MONEY.test(s.text)) v += 1.2 // whoever asks what it costs wants the sum
		return { i, own, v: v * (s.text.length < 14 ? .6 : i === 0 && all.length > 2 && s.row === undefined ? .8 : 1) } // a heading of one word is less than the sentence below it, and the head of a letter says which one it is, not what was asked
	}).filter((r) => r.own > 0).sort((a, b) => b.v - a.v || a.i - b.i)
	if (!rank.length) return []
	return rank.filter((r) => r.v >= rank[0].v * .5).slice(0, most).map((r) => all[r.i])
}
/** The same place in a copy of the document somebody else has open. */
export const again = (all: Spot[], s: Spot) => { const key = wordsOf(s.text).join(' ').slice(0, 200); return all.find((x) => x.page === s.page && x.sheet === s.sheet && x.row === s.row && wordsOf(x.text).join(' ').slice(0, 200) === key) ?? all.find((x) => wordsOf(x.text).join(' ').slice(0, 200) === key) ?? null }

export const whole = (s: Spot) => (s.more ? `${s.text}: ${s.more}` : s.text)
/** Cuts a text into pieces, those that were said apart from the others; and around the first of them when it is long. */
export function lit(text: string, said: string[], most = 260): { t: string, on: boolean }[] {
	const heard = telling(said), on = (w: string) => { const p = plain(w); return heard.some((h) => alike(h, p)) }
	let parts = text.split(/([\p{L}\p{N}]+)/u).filter(Boolean).map((t) => ({ t, on: /[\p{L}\p{N}]/u.test(t) && on(t) })), size = 0
	if (text.length > most) {
		const at = Math.max(0, parts.findIndex((p) => p.on)); let from = at, len = 0; while (from > 0 && len + parts[from - 1].t.length < most * .35) len += parts[--from].t.length
		const cut: typeof parts = from ? [{ t: '… ', on: false }] : []; for (const p of parts.slice(from)) { if (size + p.t.length > most) { cut.push({ t: ' …', on: false }); break } cut.push(p); size += p.t.length } parts = cut
	}
	return parts
}
