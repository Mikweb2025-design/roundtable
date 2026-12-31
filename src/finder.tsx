import { useEffect, useRef, useState } from 'preact/hooks'
import type { Call } from './media/call'
import { bytes } from './parcels'
import { boot, locale, t } from './nc'
import { drawn, kindOf, readable } from './papers/kind'
import type { Spot } from './papers/find'
import { call as api, type RoomConn } from './room'
import type { Message, State } from './types'
import { Icon, Later, Switch, attempt, explain, toast } from './ui'

/* "As in the offer from March …" and the offer lies on the table, open at the right place. Everybody only finds their own files, and only shows them if they want to. */
interface Paper { id: number, name: string, dir: string, at: number, size: number, mime: string }
interface Hit extends Paper { k: number, words: string[], others: Paper[], asked?: boolean, from?: string, msg?: Message, spot?: Spot | null }

/** The switch belongs to the account: it holds on every device. */
let listening: boolean | null = null
const listens = () => listening ??= boot().finder !== false
const clip = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max * 4).replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '')
const num = (x: unknown, a: number, b: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.max(a, Math.min(b, x)) : a)
const day = (s: number) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', ...(new Date(s * 1000).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }).format(s * 1000)
/** An own file in the shape of a message, so that everything that can show a document can show it. */
const asMessage = (p: Paper, s: State): Message => ({ id: -p.id, actor: s.me.id, name: t('Only you see this'), kind: 'file', body: p.name, meta: { mime: p.mime, size: p.size, own: p.id }, replyTo: 0, at: p.at, edited: false, deleted: false, reacts: [], thread: 0, pinned: false } as unknown as Message)

let count = 0
export function useFinder(call: Call, conn: RoomConn, s: State, group: number, quiet: boolean) {
	const [hit, put] = useState<Hit | null>(null), wait = useRef<Hit | null>(null), looks = useRef(false), last = useRef(new Map<string, number>()), [on, set] = useState(listens()), [asking, setAsking] = useState(false)
	const shown = useRef<number[]>([]), upTo = useRef(-1), next = useRef(0), miss = useRef(0), busy = useRef(false), now = useRef({ s, hit, on, group, quiet }); now.current = { s, hit, on, group, quiet }
	const setHit = (h: Omit<Hit, 'k'> | null) => put(h && { ...h, k: ++count })
	// Nobody loses the page one is reading because somebody else shows something: that comes afterwards.
	const close = (k?: number) => { if (k !== undefined && now.current.hit?.k !== k) return; const n = wait.current; wait.current = null; put(n) }
	useEffect(() => {
		const off = call.on('pp', (from, d) => {
			const p = conn.sessions.find((x) => x.sid === from && x.inCall), id = num(d.id, 0, 2 ** 53)
			if (!p || (p.group ?? 0) !== now.current.group || !id || looks.current || Date.now() - (last.current.get(from) ?? 0) < 3000) return
			looks.current = true; last.current.set(from, Date.now())
			// It is only shown when it really lies in this room; what comes from the other side is the place in it.
			const look = async (left: number): Promise<void> => {
				const m = now.current.s.messages.find((x) => x.id === id && x.kind === 'file' && !x.deleted && x.actor === p.actor)
				if (!m) { if (left) { await conn.refresh().catch(() => {}); await new Promise((r) => setTimeout(r, 500)); return look(left - 1) } return }
				const text = clip(d.text, 600), spot: Spot | null = text ? { text, page: Math.round(num(d.page, 1, 1e5)), ...(typeof d.row === 'number' ? { row: Math.round(num(d.row, 0, 2e6)), sheet: Math.round(num(d.sheet, 0, 500)) } : {}) } : null
				const h: Hit = { k: ++count, id: 0, name: m.body, dir: '', at: 0, size: m.meta?.size ?? 0, mime: String(m.meta?.mime ?? ''), others: [], words: clip(d.words, 300).split(' ').filter(Boolean).slice(0, 40), from: p.name, msg: m, spot }
				if (now.current.hit) { wait.current = h; toast(t('{name} puts this on the table', { name: p.name }) + ': ' + m.body) } else put(h)
			}
			void look(6).finally(() => { looks.current = false })
		})
		const i = setInterval(async () => {
			const { s, hit, on, group, quiet } = now.current, top = Math.max(0, ...s.speech.lines.slice(-12).map((l) => l.id)) // they stand in the order people began to talk
			if (upTo.current < 0) upTo.current = top // what was said before one came is not listened to
			if (!on || quiet || !conn.member || group || !s.call?.transcript || hit || busy.current || document.hidden || Date.now() < next.current || top <= upTo.current) return
			busy.current = true; upTo.current = top; next.current = Date.now() + 2500
			try {
				const got = await conn.api('POST', '/finder', { not: shown.current.slice(-300) }), r = got.hit as Hit | null
				if (got.on === false) { listening = false; set(false); return } // switched off on another device
				if (r && now.current.on && !now.current.hit && !now.current.quiet) {
					shown.current.push(r.id)
					// Somebody has put it on the table already.
					if (!now.current.s.messages.some((m) => m.kind === 'file' && m.body === r.name && m.meta?.size === r.size && m.at > (now.current.s.call?.startedAt ?? 0))) setHit(r)
				}
				miss.current = 0
			} catch { upTo.current = Math.min(upTo.current, top - 1); next.current = Date.now() + Math.min(30000, 2500 * 2 ** miss.current++) } finally { busy.current = false }
		}, 700)
		return () => { off(); clearInterval(i) }
	}, [call])
	useEffect(() => { wait.current = null; put(null) }, [group])
	// A table that was opened to talk about one document: it lies there when one sits down.
	const laid = useRef(false), paper = s.paper ? s.messages.find((m) => m.id === s.paper) ?? s.pins.find((m) => m.id === s.paper) : undefined
	useEffect(() => {
		if (laid.current || !paper || paper.deleted || paper.kind !== 'file' || group) return
		laid.current = true
		if (!now.current.hit) put({ k: ++count, id: 0, name: paper.body, dir: '', at: 0, size: paper.meta?.size ?? 0, mime: String(paper.meta?.mime ?? ''), others: [], words: [], from: paper.name, msg: paper, spot: null })
	}, [!paper])
	const show = async (p: Paper, words: string[], spot: Spot | null) => {
		const before = new Set(now.current.s.messages.map((m) => m.id))
		if (!await attempt(() => conn.act('POST', '/files', { fileId: p.id }))) return false
		let m: Message | undefined
		for (let k = 0; k < 8 && !(m = now.current.s.messages.filter((x) => !before.has(x.id) && x.kind === 'file' && x.actor === now.current.s.me.id && x.body === p.name).pop()); k++) { await conn.refresh().catch(() => {}); await new Promise((r) => setTimeout(r, 250)) }
		shown.current.push(p.id)
		if (m) call.transport?.send({ k: 'pp', id: m.id, words: words.join(' ').slice(0, 300), ...(spot ? { text: spot.text.slice(0, 600), page: spot.page, row: spot.row, sheet: spot.sheet } : {}) })
		toast(t('Now it lies on the table for everybody.')); return true
	}
	return {
		hit, on, asking, show, open: () => setAsking(true), shut: () => setAsking(false), close,
		listen: async (v: boolean) => {
			listening = v; set(v)
			if (!await attempt(() => api('PUT', '/finder', { on: v }))) { listening = !v; set(!v); return }
			import('./papers/learn').then((l) => (v ? l.learn() : l.stop())).catch(() => {})
		},
		take: (p: Paper, words: string[]) => { shown.current.push(p.id); setAsking(false); setHit({ ...p, words, others: [], asked: true }) },
		swap: (p: Paper) => { const h = now.current.hit; if (!h) return; shown.current.push(p.id); const { id, name, dir, at, size, mime } = h; setHit({ ...p, words: h.words, others: [{ id, name, dir, at, size, mime }, ...h.others.filter((o) => o.id !== p.id)] }) },
	}
}
type X = ReturnType<typeof useFinder>

/** The document lies there with the sentence that was meant. Shown to the one who has it, and to all once it is on the table. */
export function Found({ h, x, conn, s, aside }: { h: Hit, x: X, conn: RoomConn, s: State, aside: boolean }) {
	const [spot, setSpot] = useState<Spot | null | undefined>(undefined), [front, setFront] = useState(''), [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [told, setTold] = useState(false), stay = useRef(false), [bare, setBare] = useState(false)
	// What others show is only fetched by itself when it is small: somebody may be on the train.
	const m = h.msg ?? asMessage(h, s), can = readable(m), light = h.size < (h.from ? 4e6 : 25e6), shut = () => x.close(h.k), away = useRef(aside); away.current = aside
	useEffect(() => {
		let on = true, link = ''; const stop = new AbortController(), i = setInterval(() => { if (!stay.current && !away.current) shut() }, 40000)
		if (!can || !light) setSpot(h.spot ?? null)
		else void (async () => {
			const [{ open: read, hold }, f] = await Promise.all([import('./papers/open'), import('./papers/find')]); await hold(conn, m, stop.signal); const o = await read(conn, m, undefined, stop.signal)
			try {
				const all = await f.pieces(o, 120, stop.signal), at = h.spot ? f.again(all, h.spot) ?? h.spot : f.places(all, h.words, h.name)[0] ?? null; if (!on) return; setSpot(at)
				// The sheet that lies there is the page that was meant, not the title.
				if ('pdf' in o) { const b = await import('./papers/cover').then((c) => c.first(o, Math.min(at?.page ?? 1, o.pdf.numPages), at?.band)); if (b && on) { link = URL.createObjectURL(b); setFront(link) } }
			} finally { o.free() }
		})().catch(() => { if (on) setSpot(h.spot ?? null) })
		return () => { on = false; stop.abort(); clearInterval(i); if (link) URL.revokeObjectURL(link); import('./papers/open').then((o) => o.drop()).catch(() => {}) }
	}, [])
	const [parts, setParts] = useState<{ t: string, on: boolean }[]>([])
	useEffect(() => { if (!spot) return; let on = true; import('./papers/find').then((f) => { if (on) setParts(f.lit(f.whole(spot), h.words, 230)) }).catch(() => {}); return () => { on = false } }, [spot])
	const keep = () => { stay.current = true }, k = kindOf(m), show = async (at: Spot | null) => { keep(); setBusy(true); if (await x.show(h, h.words, at)) { setTold(true); setOpen(false); stay.current = false; setTimeout(() => { if (!stay.current) shut() }, 2500) } setBusy(false) }
	return <><section class={'rtv-found' + (h.from ? ' given' : '')} hidden={aside} role="region" aria-label={t('The right file')} onPointerEnter={keep} onFocusCapture={keep} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); shut() } }}>
		<button class="sheet" aria-label={t('Open')} disabled={!can} onClick={() => { keep(); setOpen(true) }}>
			{front ? <img src={front} alt="" /> : can && !bare && k !== 'pdf' && light && spot !== undefined ? <Later get={() => import('./papers/cover').then((c) => c.Cover)} m={m} conn={conn} done={setFront} fail={() => setBare(true)} lost={() => setBare(true)} /> : <Icon name="doc" />}<i class={'kind ' + (k ?? '')} aria-hidden="true">{(h.name.split('.').pop() ?? '').slice(0, 4)}</i></button>
		<div class="tells">
			<header><small role="status">{h.from ? t('{name} puts this on the table', { name: h.from }) : t('Do you mean this one?')}<span class="hidden-visually"> {h.name}</span></small><button class="rtv-ib" aria-label={t('Close')} onClick={shut}><Icon name="x" /></button></header>
			<h3 dir="auto">{h.name}</h3>
			<p class="when">{h.at > 0 && <>{day(h.at)} · </>}{h.dir ? h.dir.split('/').pop() : bytes(h.size)}{spot && spot.page > 1 && <> · {t('Page {n}', { n: spot.page })}</>}</p>
			{spot === undefined ? <p class="line wait" aria-label={t('Loading')}><i /><i /></p> : spot && <blockquote class="line" dir="auto">{(parts.length ? parts : [{ t: spot.text.slice(0, 230), on: false }]).map((p, i) => (p.on ? <mark key={i} style={{ '--i': i } as any}>{p.t}</mark> : p.t))}</blockquote>}
			<footer>{can && <button class="rtv-btn go" onClick={() => { keep(); setOpen(true) }}><Icon name="doc" />{spot ? t('Open at this place') : t('Open')}</button>}
				{!h.from && <button class="rtv-btn" disabled={busy || told} onClick={() => show(spot ?? null)}><Icon name={told ? 'check' : 'people'} />{told ? t('Shown') : t('Show everybody')}</button>}</footer>
			{!h.from && h.others.length > 0 && !told && <p class="others"><span>{t('Or this one?')}</span>{h.others.slice(0, 3).map((o) => <button key={o.id} disabled={busy} dir="auto" title={o.dir} onClick={() => { x.swap(o) }}>{o.name}</button>)}</p>}
			{!h.from && !told && <p class="only"><Icon name="lock" />{t('From your files. Only you see this until you show it.')}{!h.asked && <button onClick={() => { shut(); void x.listen(false); toast(t('No more files come up by themselves. The key F brings this back.')) }}>{t('Switch this off')}</button>}</p>}
		</div>
	</section>
		{open && <Later get={() => import('./reader').then((r) => r.Reader)} lost={() => setOpen(false)} m={m} conn={conn} onClose={() => setOpen(false)} seek={{ words: h.words, spot }} show={h.from || told ? undefined : { label: t('Show everybody'), busy, run: show }} />}
	</>
}

/** Looked for by hand: a few letters are enough, and the days and languages people talk in. */
export function FinderBox({ x, conn, s }: { x: X, conn: RoomConn, s: State }) {
	const [q, setQ] = useState(''), [got, setAll] = useState<{ q: string, found: Paper[] } | null>(null), all = got?.found ?? null, hurry = useRef(false), [bad, setBad] = useState(''), box = useRef<HTMLDialogElement>(null), field = useRef<HTMLInputElement>(null), turn = useRef(0)
	const pick = (p: Paper) => x.take(p, q.split(/\s+/).filter(Boolean))
	useEffect(() => { box.current?.showModal(); field.current?.focus() }, [])
	useEffect(() => { const my = ++turn.current, i = setTimeout(() => conn.api('GET', '/finder?q=' + encodeURIComponent(q.trim())).then((r) => { if (my === turn.current) { setAll({ q, found: r.found }); setBad(''); if (hurry.current && r.found[0]) pick(r.found[0]); hurry.current = false } }, (e) => { if (my === turn.current) setBad(explain(e)) }), q ? 220 : 0); return () => clearTimeout(i) }, [q])
	return <dialog class="rtv-finder" ref={box} aria-label={t('The right file')} onCancel={(e) => { e.preventDefault(); x.shut() }} onClick={(e) => { if (e.target === e.currentTarget) x.shut() }}>
		<button class="rtv-ib out" aria-label={t('Close')} onClick={x.shut}><Icon name="x" /></button>
		<h2>{t('Which file do you mean?')}</h2>
		<div class={'auto' + (x.on ? ' on' : '')}><Switch on={x.on} set={x.listen} label={t('Find files while we talk')} hint={x.on ? t('The file you talk about comes up by itself, also when only its text fits. Everybody only finds their own files, and no AI is asked.') : t('Off on all your devices. What was known about your files is deleted.')} />
			{x.on && !s.call?.transcript && (s.speech.can ? <p><Icon name="quote" /><span>{t('It listens as soon as the call is written down.')}</span><button class="rtv-btn s" onClick={() => attempt(() => conn.act('POST', '/transcript', { on: true }))}>{t('Write down what is said')}</button></p> : <p><Icon name="quote" /><span>{t('This Nextcloud has no speech recognition. You can still look for files here.')}</span></p>)}
			{x.on && s.call?.transcript && <p class="live"><i /><span>{t('It is listening for the documents you mention.')}</span></p>}</div>
		<input ref={field} type="search" dir="auto" value={q} maxLength={200} placeholder={t('For example: offer stage March')} aria-label={t('Search in your files')} onInput={(e) => { hurry.current = false; setQ(e.currentTarget.value) }} onKeyDown={(e) => { if (e.key !== 'Enter' || e.isComposing) return; if (got?.q !== q) hurry.current = true; else if (got.found[0]) pick(got.found[0]) }} />
		{bad ? <p class="none" role="alert">{bad}</p> : all && !all.length ? <p class="none">{q.trim() ? t('None of your documents fits.') : t('There are no documents in your files yet.')}</p>
			: <><small class="lead">{q.trim() ? t('Fits best') : t('Last in use')}</small><ul aria-busy={!all}>{all?.map((p, i) => { const m = asMessage(p, s), k = kindOf(m); return <li key={p.id} style={{ '--i': Math.min(i, 10) } as any}><button onClick={() => pick(p)}><i class={'kind ' + (drawn(k) || k ? k : '')} aria-hidden="true">{(p.name.split('.').pop() ?? '').slice(0, 4)}</i><span><b dir="auto">{p.name}</b><small>{day(p.at)}{p.dir && <> · {p.dir}</>}</small></span></button></li> })}</ul></>}
	</dialog>
}
