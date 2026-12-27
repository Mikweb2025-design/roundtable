import { useEffect, useRef, useState } from 'preact/hooks'

/** Languages that both speech recognition and the translator of the browser know well. */
const CODES = ['de', 'en', 'it', 'fr', 'es', 'pt', 'nl', 'pl', 'cs', 'sk', 'hu', 'ro', 'bg', 'hr', 'sl', 'da', 'sv', 'no', 'fi', 'tr', 'el', 'uk', 'ru', 'ar', 'he', 'hi', 'vi', 'id', 'th', 'ja', 'ko', 'zh']
export const languages = () => CODES.map((c) => { let n = c; try { n = new Intl.DisplayNames([c], { type: 'language' }).of(c) ?? c } catch { /* the code will do */ } return { code: c, name: n[0].toLocaleUpperCase() + n.slice(1) } })
const read = (k: string) => { try { return localStorage.getItem('roundtable.' + k) } catch { return null } }
const write = (k: string, v: string) => { try { localStorage.setItem('roundtable.' + k, v) } catch { /* private window */ } }

/** The language of this Nextcloud account: many have their browser in English and speak something else. */
export const home = () => [document.documentElement.lang, navigator.language].map((l) => (l || '').slice(0, 2).toLowerCase()).find((l) => CODES.includes(l)) ?? 'en'
/** Nothing chosen means: whatever is spoken is recognised. */
export const mine = { /** Whether this person was asked what they speak. */ get told() { return read('speak') !== null }, get speak() { return read('speak') || '' }, set speak(v: string) { write('speak', v) }, get read() { return read('read') || '' }, set read(v: string) { write('read', v); if (v) write('readlast', v) },
	/** The language last read in, kept while one reads the original. */
	get last() { return read('read') || read('readlast') || home() } }

/** Which voice reads a language aloud: empty for the best there is, or the address of one of this device. */
export const chosenVoice = (to: string) => read('voice.' + to) || ''
export const chooseVoice = (to: string, v: string) => write('voice.' + to, v)

/** First choice is the browser itself: then not a word leaves the computer. Where it can not, the Nextcloud translates. */
const engine = () => (window as any).Translator
export const canTranslate = (s?: { tr?: boolean }) => !!engine() || !!s?.tr
type Pair = { ready?: any, coming?: Promise<any>, no?: number }
const pairs = new Map<string, Pair>()
const pair = (from: string, to: string) => { const k = from + '>' + to; if (!pairs.has(k)) pairs.set(k, {}); return pairs.get(k)! }
/** A browser only fetches a missing language right after a click; without one this just tries what is there. */
export async function prepare(from: string, to: string, clicked = true): Promise<any> {
	const p = pair(from, to)
	if (p.ready || p.coming) return p.ready ?? p.coming
	if (!engine() || (!clicked && p.no && Date.now() - p.no < 30000)) throw new Error('none')
	const o = { sourceLanguage: from, targetLanguage: to }
	const go = async () => { if (!clicked && await engine().availability(o) !== 'available') throw new Error('none'); return engine().create(o) }
	p.coming = go()
	try { return p.ready = await p.coming } catch (e) { p.no = Date.now(); throw e } finally { p.coming = undefined }
}

/** Translated by the browser itself, if it has this pair of languages at hand. */
export const prepared = async (from: string, to: string, text: string): Promise<string> => {
	if (pair(from, to).coming) throw new Error('none') // still being fetched, which can take minutes
	return (await prepare(from, to, false)).translate(text)
}
export const atHand = (from: string, to: string) => !!pair(from, to).ready

const done = new Map<string, string>(), missed = new Map<string, number>(), asking = new Set<string>()
let line: Promise<unknown> = Promise.resolve()
export interface Readable { key: string, id: number, body: string, lang?: string, end?: boolean }
/** The same words, each with their translation as soon as there is one. `ask` lets the server translate a finished line. */
export function useReading(lines: Readable[], to: string, ask?: (l: Readable, to: string) => Promise<{ body: string }>, quick = false): (l: Readable) => string {
	const [, set] = useState(0), alive = useRef(true), last = useRef(new Map<string, string>())
	useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
	const k = (l: Readable) => `${l.lang}>${to}>${l.body}`
	useEffect(() => {
		if (!to) return
		const fresh = () => { if (alive.current) set((n) => n + 1) }
		for (const l of [...lines].reverse().slice(0, 12)) {
			const key = k(l)
			if (!l.lang || l.lang === to || done.has(key) || Date.now() - (missed.get(key) ?? 0) < 15000) continue
			missed.set(key, Date.now())
			const server = () => {
				if (!ask || !l.id) { missed.delete(key); return }
				// One after the other, or a small server would drown in them.
				line = line.then(() => (done.has(key) || !alive.current ? undefined : Promise.race([ask(l, to).then((x) => { done.set(key, x.body); fresh() }), new Promise((ok) => setTimeout(ok, 30000))]))).catch(() => {})
			}
			// The AI translates whole meanings, and the words have been with it already to be written down; the browser helps where it fails.
			if (quick && ask) {
				// A sentence that is still growing: one question at a time, always with the newest words.
				if (!l.id && asking.has(l.key)) { missed.delete(key); continue }
				asking.add(l.key)
				Promise.race([ask(l, to).then((x) => x.body), new Promise<string>((_, no) => setTimeout(no, 12000))]).catch(() => prepare(l.lang!, to, false).then((x) => x.translate(l.body)))
					.then((s: string) => { done.set(key, s); fresh() }).catch(() => {}).finally(() => asking.delete(l.key)); continue
			}
			const p = pair(l.lang, to)
			if (p.coming) server()
			else prepare(l.lang, to, false).then((x) => x.translate(l.body)).then((s: string) => { done.set(key, s); fresh() }).catch(server)
		}
	})
	return (l) => {
		if (!to || l.lang === to) return ''
		const now = done.get(k(l))
		if (now) last.current.set(l.key, now)
		return now ?? last.current.get(l.key) ?? '' // a growing sentence keeps what is translated of it so far
	}
}

/** The translation of exactly these words, once it is there. */
export const translated = (l: { lang?: string, body: string }, to: string) => done.get(`${l.lang}>${to}>${l.body}`) ?? ''

/** Under way right now: whoever reads and whoever listens share one question. */
const asked = new Map<string, Promise<any>>()
/** How a line or a sentence that is still being spoken is translated by the Nextcloud, if it can. */
export const asker = (conn: { api: (m: string, p: string, b: unknown) => Promise<any> }, s: { tr: boolean }) => (s.tr ? (l: Readable, to: string): Promise<any> => {
	const key = `${l.id || ''}>${l.lang}>${to}>${l.body}`, now = asked.get(key)
	if (now) return now
	const p = l.id ? conn.api('POST', `/lines/${l.id}/translate`, { to }) : conn.api('POST', '/translate', { body: l.body, from: l.lang, to })
	asked.set(key, p)
	const end = () => setTimeout(() => asked.delete(key), 5000)
	p.then(end, () => asked.delete(key))
	return p
} : undefined)
