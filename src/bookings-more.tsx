// SPDX-License-Identifier: AGPL-3.0-or-later
// The host side of preparing and closing an appointment: questions, running late, topics, the agreement,
// a video instead of a meeting, other languages and the page inside one's own website.
import { useEffect, useRef, useState } from 'preact/hooks'
import { n, t, token as csrf, url } from './nc'
import type { Ask, Deal } from './book-more'
import { call } from './room'
import { Icon, Modal, Switch, explain, toast } from './ui'

export type Extra = { answers?: { q: string, a: string }[], files?: { id: number, name: string, link: string }[], late?: number, deal?: Deal, room?: boolean, video?: boolean }
export type PageExtra = { asks: Ask[], uploads: boolean, embed: string, waits: boolean, words: Record<string, { title: string, about: string, asks: string[] }> }
export const freshExtra = (): PageExtra => ({ asks: [], uploads: false, embed: '', waits: true, words: {} })

const answer = (a: string) => (a === 'yes' ? t('Yes') : a === 'no' ? t('No') : a)
const tried = async (f: () => Promise<unknown>) => { try { await f(); return true } catch (e) { toast(explain(e)); return false } }

/** What the client wrote and brought, under their name. */
export function Brought({ b }: { b: Extra }) {
	return <>
		{b.answers?.map((a, i) => <p class="note" key={i}><b>{a.q}</b> {answer(a.a)}</p>)}
		{!!b.files?.length && <small class="files">{b.files.map((f) => <a key={f.id} href={f.link} target="_blank" rel="noopener noreferrer"><Icon name="clip" />{f.name}</a>)}</small>}
		{!!b.late && <em class="tag">{n('Running %n minute late', 'Running %n minutes late', b.late)}</em>}
		{!!b.deal && <em class="tag">{b.deal.agreed ? t('Agreement confirmed') : t('Agreement sent')}</em>}
	</>
}

type B = Extra & { id: number, state: string, start: number, end: number, clientName: string }

export function MoreActs({ b, past, done }: { b: B, past?: boolean, done: () => void }) {
	const [open, setOpen] = useState<'' | 'late' | 'topics' | 'deal' | 'video'>(''), now = Date.now() / 1000
	const soon = !past && b.state === 'booked' && b.start < now + 3 * 3600 && b.end > now
	const before = !past && (b.state === 'booked' || b.state === 'asked') && b.start > now
	const after = (b.state === 'booked' || b.state === 'done') && b.start <= now
	return <>
		{soon && <button class="rtv-btn s" onClick={() => setOpen('late')}>{t('I’m late')}</button>}
		{before && b.state === 'booked' && b.room && (!!b.answers?.length) && <button class="rtv-btn s" onClick={() => setOpen('topics')}>{t('Topics')}</button>}
		{before && <button class="rtv-btn s" onClick={() => setOpen('video')}>{b.video ? t('New video') : t('Answer by video')}</button>}
		{after && b.room && <button class="rtv-btn s" onClick={() => setOpen('deal')}>{t('Agreement')}</button>}
		{open === 'late' && <Late b={b} close={() => setOpen('')} done={done} />}
		{open === 'topics' && <Topics b={b} close={() => setOpen('')} done={done} />}
		{open === 'deal' && <Agreement b={b} close={() => setOpen('')} done={done} />}
		{open === 'video' && <Film b={b} close={() => setOpen('')} done={done} />}
	</>
}

function Late({ b, close, done }: { b: B, close: () => void, done: () => void }) {
	const [busy, setBusy] = useState(false)
	const go = async (minutes: number) => {
		setBusy(true)
		if (await tried(async () => { const r = await call<{ asked: number }>('POST', `/bookings/${b.id}/late`, { minutes }); toast(r.asked ? n('%n later appointment was offered a new time', '%n later appointments were offered a new time', r.asked) : t('A mail tells them.')) })) { done(); close() } else setBusy(false)
	}
	return <Modal title={t('I’m late')} onClose={close}><div class="rtv-bk-form">
		<p>{t('{name} gets a mail. If your next appointment would be hit, that person is offered a later start and decides.', { name: b.clientName })}</p>
		<footer>{[5, 10, 15].map((m) => <button type="button" class="rtv-btn go" disabled={busy} key={m} onClick={() => void go(m)}>{t('{n} min', { n: m })}</button>)}</footer>
	</div></Modal>
}

type Topic = { title: string, minutes: number }
function Topics({ b, close, done }: { b: B, close: () => void, done: () => void }) {
	const [list, setList] = useState<Topic[] | null>(null), [busy, setBusy] = useState(false)
	useEffect(() => { void tried(async () => setList((await call<{ topics: Topic[] }>('POST', `/bookings/${b.id}/propose`)).topics)).then((ok) => { if (!ok) close() }) }, [])
	const put = (i: number, v: Partial<Topic>) => setList((l) => l!.map((x, k) => (k === i ? { ...x, ...v } : x)))
	const save = async () => { setBusy(true); if (await tried(() => call('POST', `/bookings/${b.id}/topics`, { items: list!.filter((x) => x.title.trim()) }))) { toast(t('The topics are on the table of this meeting.')); done(); close() } else setBusy(false) }
	return <Modal title={t('Topics for this meeting')} onClose={close}><form class="rtv-bk-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
		<p>{t('Proposed from the answers. Change what you like; nothing counts until you take them over.')}</p>
		{!list ? <div class="rtv-wait" aria-label={t('Loading')} /> : <>
			{list.map((x, i) => <span class="topic" key={i}><input value={x.title} maxLength={120} aria-label={t('Topic')} onInput={(e) => put(i, { title: e.currentTarget.value })} /><input type="number" min={1} max={480} value={x.minutes} aria-label={t('Minutes')} onInput={(e) => put(i, { minutes: Number(e.currentTarget.value) || 1 })} /><button type="button" class="rtv-ib" aria-label={t('Remove')} onClick={() => setList(list.filter((_, k) => k !== i))}><Icon name="x" /></button></span>)}
			<button type="button" class="rtv-btn s add" onClick={() => setList([...list, { title: '', minutes: 5 }])}><Icon name="plus" />{t('Add a topic')}</button>
		</>}
		<footer><button type="button" class="rtv-btn" onClick={close}>{t('Back')}</button><button class="rtv-btn go" disabled={busy || !list?.some((x) => x.title.trim())}>{t('Take over')}</button></footer>
	</form></Modal>
}

type Item = { kind: 'decision' | 'task', text: string }
function Agreement({ b, close, done }: { b: B, close: () => void, done: () => void }) {
	const [list, setList] = useState<Item[] | null>(b.deal ? b.deal.items : null), [busy, setBusy] = useState(false)
	useEffect(() => { if (!list) void tried(async () => setList((await call<{ deal: Item[] }>('POST', `/bookings/${b.id}/propose`)).deal)).then((ok) => { if (!ok) close() }) }, [])
	const send = async () => { setBusy(true); if (await tried(() => call('POST', `/bookings/${b.id}/deal`, { items: list }))) { toast(t('Sent. They can read and confirm it on their page.')); done(); close() } else setBusy(false) }
	return <Modal title={t('What was agreed')} onClose={close}><form class="rtv-bk-form" onSubmit={(e) => { e.preventDefault(); void send() }}>
		<p>{t('Only what stands here reaches {name}. Sending counts as your confirmation.', { name: b.clientName })}</p>
		{!list ? <div class="rtv-wait" aria-label={t('Loading')} /> : <>
			{list.map((x, i) => <span class="topic" key={i}><select value={x.kind} aria-label={t('Kind')} onChange={(e) => setList(list.map((o, k) => (k === i ? { ...o, kind: e.currentTarget.value as Item['kind'] } : o)))}><option value="decision">{t('Decision')}</option><option value="task">{t('To do')}</option></select>
				<input value={x.text} maxLength={500} aria-label={t('Text')} onInput={(e) => setList(list.map((o, k) => (k === i ? { ...o, text: e.currentTarget.value } : o)))} /><button type="button" class="rtv-ib" aria-label={t('Remove')} onClick={() => setList(list.filter((_, k) => k !== i))}><Icon name="x" /></button></span>)}
			<button type="button" class="rtv-btn s add" onClick={() => setList([...list, { kind: 'decision', text: '' }])}><Icon name="plus" />{t('Add a line')}</button>
		</>}
		<footer><button type="button" class="rtv-btn" onClick={close}>{t('Back')}</button><button class="rtv-btn go" disabled={busy || !list?.some((x) => x.text.trim())}>{t('Send to them')}</button></footer>
	</form></Modal>
}

function Film({ b, close, done }: { b: B, close: () => void, done: () => void }) {
	const [state, setState] = useState<'ready' | 'on' | 'taken' | 'sending'>('ready'), [left, setLeft] = useState(90), [blob, setBlob] = useState<Blob | null>(null)
	const screen = useRef<HTMLVideoElement>(null), rec = useRef<MediaRecorder | null>(null), stream = useRef<MediaStream | null>(null), gone = useRef(false)
	const off = () => { stream.current?.getTracks().forEach((x) => x.stop()); stream.current = null }
	useEffect(() => () => { gone.current = true; off() }, [])
	useEffect(() => {
		if (state !== 'on') return
		const i = setInterval(() => setLeft((x) => { if (x <= 1) rec.current?.stop(); return x - 1 }), 1000)
		return () => clearInterval(i)
	}, [state])
	const start = async () => {
		let s: MediaStream
		try { s = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 960 } }, audio: true }) } catch { return toast(t('Camera and microphone could not be opened. Allow access in your browser and try again.')) }
		if (gone.current) return s.getTracks().forEach((x) => x.stop())
		stream.current = s
		const video = screen.current!
		video.srcObject = s; video.muted = true; video.controls = false; void video.play()
		const parts: Blob[] = [], r = new MediaRecorder(s, { videoBitsPerSecond: 1_200_000 })
		r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data) }
		r.onstop = () => { off(); if (gone.current) return; const made = new Blob(parts, { type: r.mimeType }); setBlob(made); setState('taken'); video.srcObject = null; video.src = URL.createObjectURL(made); video.muted = false; video.controls = true }
		rec.current = r; r.start(1000); setLeft(90); setState('on')
	}
	const send = async () => {
		setState('sending')
		const form = new FormData(); form.append('file', blob!, 'video')
		const r = await fetch(url(`/api/bookings/${b.id}/video`), { method: 'POST', credentials: 'same-origin', body: form, headers: { requesttoken: csrf() } }).catch(() => null)
		if (r?.ok) { toast(t('Sent. They can watch it on their page.')); done(); close() } else { toast(t('The video could not be sent.')); setState('taken') }
	}
	return <Modal title={t('Answer by video')} onClose={close}><div class="rtv-bk-form">
		<p>{t('Up to 90 seconds. If it answers their question, {name} can cancel the appointment with one tap.', { name: b.clientName })}</p>
		<video ref={screen} playsInline class="film" />
		<footer><button type="button" class="rtv-btn" onClick={close}>{t('Back')}</button>
			{state === 'ready' && <button type="button" class="rtv-btn go" onClick={() => void start()}>{t('Start recording')}</button>}
			{state === 'on' && <button type="button" class="rtv-btn bad" onClick={() => rec.current?.stop()}>{t('Stop')} · {left}</button>}
			{(state === 'taken' || state === 'sending') && <><button type="button" class="rtv-btn" disabled={state === 'sending'} onClick={() => void start()}>{t('Record again')}</button><button type="button" class="rtv-btn go" disabled={state === 'sending'} onClick={() => void send()}>{state === 'sending' ? t('Sending …') : t('Send to them')}</button></>}
		</footer>
	</div></Modal>
}

const LANGS: [string, string][] = [['de', 'Deutsch'], ['en', 'English'], ['it', 'Italiano'], ['fr', 'Français'], ['es', 'Español'], ['nl', 'Nederlands'], ['pl', 'Polski'], ['tr', 'Türkçe']]

type KindProps = { d: PageExtra, put: <K extends keyof PageExtra>(k: K, v: PageExtra[K]) => void, id: number | null, link: string }

/** The questions, files and the rest of an appointment type. */
export function KindMore({ d, put, id, link }: KindProps) {
	const [busy, setBusy] = useState('')
	const set = (i: number, v: Partial<Ask>) => put('asks', d.asks.map((a, k) => (k === i ? { ...a, ...v } : a)))
	const translate = async (lang: string) => {
		setBusy(lang)
		await tried(async () => put('words', (await call<{ words: PageExtra['words'] }>('POST', `/pages/${id}/words`, { langs: [lang] })).words))
		setBusy('')
	}
	const code = `<iframe src="${link}?embed=1" style="width:100%;height:760px;border:0"></iframe>`
	return <>
		<div class="f"><span>{t('Questions when booking (up to 5)')}</span>
			{d.asks.map((a, i) => <span class="ask" key={i}>
				<input value={a.q} maxLength={200} aria-label={t('Question')} placeholder={t('What is it about?')} onInput={(e) => set(i, { q: e.currentTarget.value })} />
				<select value={a.type} aria-label={t('Kind')} onChange={(e) => set(i, { type: e.currentTarget.value as Ask['type'], opts: a.opts.length ? a.opts : [] })}><option value="text">{t('Text')}</option><option value="choice">{t('Choice')}</option><option value="yesno">{t('Yes or no')}</option></select>
				<button type="button" class="rtv-ib" aria-label={t('Remove')} onClick={() => put('asks', d.asks.filter((_, k) => k !== i))}><Icon name="x" /></button>
				{a.type === 'choice' && <input class="wide" value={a.opts.join(', ')} aria-label={t('Choices, separated by commas')} placeholder={t('Choices, separated by commas')} onInput={(e) => set(i, { opts: e.currentTarget.value.split(',').map((x) => x.trimStart()) })} />}
				<label class="need"><input type="checkbox" checked={a.required} onChange={(e) => set(i, { required: e.currentTarget.checked })} />{t('Must be answered')}</label>
			</span>)}
			{d.asks.length < 5 && <button type="button" class="rtv-btn s add" onClick={() => put('asks', [...d.asks, { q: '', type: 'text', opts: [], required: false }])}><Icon name="plus" />{t('Add a question')}</button>}
		</div>
		<Switch on={d.uploads} set={(v) => put('uploads', v)} label={t('They may send files beforehand')} hint={t('Up to 5 files of 10 MB, kept in your own files.')} />
		<Switch on={d.waits} set={(v) => put('waits', v)} label={t('Offer earlier times when they become free')} />
		<label class="f"><span>{t('Show the page inside these websites')}</span><input value={d.embed} placeholder="example.com" onInput={(e) => put('embed', e.currentTarget.value)} /></label>
		{d.embed.trim() && link && <div class="f"><span>{t('Put this into your website (save first)')}</span><textarea rows={3} readOnly value={code} onFocus={(e) => e.currentTarget.select()} /></div>}
		{id !== null && <div class="f"><span>{t('Title, description and questions in other languages')}</span>
			<span class="langs">{LANGS.map(([l, name]) => <button type="button" class={'rtv-btn s' + (d.words[l] ? ' go' : '')} disabled={!!busy} key={l} onClick={() => void translate(l)}>{busy === l ? '…' : name}</button>)}</span>
			{Object.entries(d.words).map(([l, w]) => <span class="range" key={l}><b>{l}</b><input value={w.title} aria-label={t('Title')} onInput={(e) => put('words', { ...d.words, [l]: { ...w, title: e.currentTarget.value } })} /><button type="button" class="rtv-ib" aria-label={t('Remove')} onClick={() => { const rest = { ...d.words }; delete rest[l]; put('words', rest) }}><Icon name="x" /></button></span>)}
		</div>}
	</>
}
