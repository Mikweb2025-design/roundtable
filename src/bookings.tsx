// SPDX-License-Identifier: AGPL-3.0-or-later
// The host side of the appointments: what is coming, and the kinds of appointment others can book.
import { useEffect, useRef, useState } from 'preact/hooks'
import { Brought, KindMore, MoreActs, freshExtra, type Extra, type PageExtra } from './bookings-more'
import { day, locale, t, time, when } from './nc'
import { call } from './room'
import { Icon, Modal, Switch, explain, focus, toast } from './ui'

type State = 'hold' | 'asked' | 'booked' | 'done' | 'off' | 'denied' | 'lapsed'
type Booking = { id: number, pageId: number, title: string, state: State, start: number, end: number, clientName: string, clientMail: string, note: string, place: string, join: string | null, post: 'wait' | 'sent' | 'failed' } & Extra
type Range = [string, string]
type Hours = Record<string, Range[]>
type Page = { id: number, slug: string, link: string, title: string, about: string, place: 'video' | 'phone' | 'onsite', placeText: string, mins: number, step: number, padBefore: number, padAfter: number, notice: number, horizon: number, dayMax: number, zone: string, hours: Hours, closed: [string, string][], cals: string[] | null, accent: string, approve: boolean, checkMail: boolean, brand: boolean, on: boolean, keepDays: number } & PageExtra
type Pages = { pages: Page[], allowed: boolean, warn: { mail: boolean, calendar: boolean } }
type Draft = Omit<Page, 'id' | 'slug' | 'link'>

const DAYS = ['1', '2', '3', '4', '5', '6', '7']
const fresh = (): Draft => ({
	title: '', about: '', place: 'video', placeText: '', mins: 30, step: 30, padBefore: 0, padAfter: 0, notice: 240, horizon: 60, dayMax: 0, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
	hours: Object.fromEntries(DAYS.map((d) => [d, +d < 6 ? [['09:00', '17:00']] : []])), closed: [], cals: null, accent: '#3f6fd8', approve: false, checkMail: false, brand: false, on: true, keepDays: 90, ...freshExtra(),
})

/** A missing appointment must not be explained as a missing room. */
const why = (e: unknown) => ((e as { key?: string })?.key === 'not_found' ? t('This appointment does not exist any more.') : explain(e))
const tried = async (f: () => Promise<unknown>) => { try { await f(); return true } catch (e) { toast(why(e)); return false } }
// 1 January 2024 was a Monday.
const weekday = (d: string, long = false) => new Intl.DateTimeFormat(locale(), { weekday: long ? 'long' : 'short', timeZone: 'UTC' }).format(Date.UTC(2024, 0, +d))
const length = (min: number) => t('{n} min', { n: min })
const placeName = (p: Page['place']) => (p === 'video' ? t('Video call') : p === 'phone' ? t('Phone') : t('On site'))
const copy = (link: string) => { void (navigator.clipboard?.writeText(link) ?? Promise.reject()).then(() => toast(t('Link copied')), () => window.prompt(t('Copy link'), link)) }

/* ---------- what is coming ---------- */

function Row({ b, past, enter, act, move, stop, reload }: { reload: () => void, b: Booking, past?: boolean, enter: (join: string) => void, act: (b: Booking, what: 'accept' | 'resend') => Promise<unknown>, move: (b: Booking) => void, stop: (b: Booking, what: 'deny' | 'off') => void }) {
	const [busy, setBusy] = useState(false)
	const go = (what: 'accept' | 'resend') => { setBusy(true); void act(b, what).then(() => setBusy(false)) }
	const over = b.state === 'off' || b.state === 'denied' || b.state === 'lapsed'
	const label = b.state === 'asked' ? t('Waits for your yes') : b.state === 'hold' ? t('Waits for confirmation by mail') : b.state === 'off' ? t('Called off') : b.state === 'denied' ? t('Declined') : b.state === 'lapsed' ? t('Not confirmed in time') : ''
	return <li class={'st-' + b.state}>
		<div class="what">
			<time dateTime={new Date(b.start * 1000).toISOString()}><b>{when(b.start)}</b><small>{time(b.start)} – {time(b.end)}</small></time>
			<div>
				<b>{b.clientName || t('Name removed')}</b>
				<small>{b.title}{b.place ? ` · ${placeName(b.place as Page['place'])}` : ''}</small>
				{b.clientMail && <small><a href={'mailto:' + b.clientMail}>{b.clientMail}</a></small>}
				{b.note && <p class="note">{b.note}</p>}
				<Brought b={b} />
				{label && <em class="tag">{label}</em>}
			</div>
		</div>
		{(past && b.room) && <div class="acts"><MoreActs b={b} past done={reload} /></div>}
		{!past && <div class="acts">
			<MoreActs b={b} done={reload} />
			{b.state === 'asked' && <><button class="rtv-btn s go" disabled={busy} onClick={() => go('accept')}>{t('Accept')}</button><button class="rtv-btn s" onClick={() => stop(b, 'deny')}>{t('Decline')}</button></>}
			{b.state === 'booked' && b.join && <button class="rtv-btn s go" onClick={() => enter(b.join!)}>{t('Join')}</button>}
			{!over && b.state !== 'hold' && <button class="rtv-btn s" onClick={() => move(b)}>{t('Move')}</button>}
			{(b.state === 'booked' || b.state === 'hold') && <button class="rtv-btn s" onClick={() => stop(b, 'off')}>{t('Call off')}</button>}
		</div>}
		{!past && b.post === 'failed' && <p class="rtv-bk-warn" role="alert"><Icon name="mail" /><span>{t('The last mail to this person did not go out.')}</span><button class="rtv-btn s" disabled={busy} onClick={() => go('resend')}>{t('Send again')}</button></p>}
	</li>
}

function Stop({ b, what, close, done }: { b: Booking, what: 'deny' | 'off', close: () => void, done: () => void }) {
	const [reason, setReason] = useState(''), [busy, setBusy] = useState(false)
	const go = async () => { setBusy(true); if (await tried(() => call('POST', `/bookings/${b.id}/${what}`, { reason: reason.trim() }))) { done(); close() } else setBusy(false) }
	return <Modal title={what === 'deny' ? t('Decline this request?') : t('Call off this appointment?')} onClose={close}>
		<form class="rtv-bk-form" onSubmit={(e) => { e.preventDefault(); void go() }}>
			<p>{t('{name}, {when}. A mail tells them.', { name: b.clientName, when: when(b.start) })}</p>
			<label class="f"><span>{t('Reason (they can read it)')}</span><input ref={focus} maxLength={500} value={reason} onInput={(e) => setReason(e.currentTarget.value)} /></label>
			<footer><button type="button" class="rtv-btn" onClick={close}>{t('Back')}</button><button class="rtv-btn bad" disabled={busy}>{what === 'deny' ? t('Decline') : t('Call off')}</button></footer>
		</form>
	</Modal>
}

const SPAN = 44 * 86400

function Move({ b, horizon, close, done }: { b: Booking, horizon: number, close: () => void, done: () => void }) {
	const [from, setFrom] = useState(() => Math.floor(Date.now() / 1000)), [slots, setSlots] = useState<number[] | null>(null), [on, setOn] = useState(''), [pick, setPick] = useState(0), [busy, setBusy] = useState(false), [again, setAgain] = useState(0)
	useEffect(() => {
		let here = true
		setSlots(null); setPick(0)
		void tried(async () => { const r = await call<{ slots: number[] }>('GET', `/bookings/${b.id}/free?from=${from}&to=${from + SPAN}`); if (here) setSlots(r.slots) }).then((ok) => { if (!ok && here) setSlots([]) })
		return () => { here = false }
	}, [from, again])
	const days = new Map<string, number[]>()
	for (const s of slots ?? []) { const k = day(s); days.set(k, [...(days.get(k) ?? []), s]) }
	const shown = days.has(on) ? on : days.keys().next().value ?? ''
	const now = Math.floor(Date.now() / 1000), first = from <= now + 60
	const go = async () => { setBusy(true); if (await tried(() => call('POST', `/bookings/${b.id}/move`, { start: pick }))) { done(); close() } else { setBusy(false); setAgain((x) => x + 1) } }
	return <Modal title={t('Move the appointment')} onClose={close}>
		<div class="rtv-bk-form">
			<p>{t('{name}, so far {when}. A mail tells them the new time.', { name: b.clientName, when: when(b.start) })}</p>
			{!slots ? <div class="rtv-wait" aria-label={t('Loading')} /> : !slots.length ? <p class="none">{t('No free time in these weeks.')}</p> : <>
				<div class="rtv-bk-days" role="radiogroup" aria-label={t('Day')}>{[...days.keys()].map((k) => <button type="button" role="radio" aria-checked={k === shown} key={k} onClick={() => { setOn(k); setPick(0) }}>{k}</button>)}</div>
				<div class="rtv-bk-times" role="radiogroup" aria-label={t('Time')}>{(days.get(shown) ?? []).map((s) => <button type="button" role="radio" aria-checked={s === pick} key={s} onClick={() => setPick(s)}>{time(s)}</button>)}</div>
			</>}
			<footer>
				{!first && <button type="button" class="rtv-btn all" onClick={() => setFrom(Math.max(Math.floor(Date.now() / 1000), from - SPAN))}>{t('Earlier')}</button>}
				{from + SPAN < now + horizon * 86400 && <button type="button" class="rtv-btn all" onClick={() => setFrom(from + SPAN)}>{t('Later')}</button>}
				<button type="button" class="rtv-btn go" disabled={!pick || busy} onClick={go}>{pick ? t('Move to {time}', { time: time(pick) }) : t('Move')}</button>
			</footer>
		</div>
	</Modal>
}

/* ---------- a kind of appointment ---------- */

/** The days and the one time range they share; null as soon as they differ. */
const shared = (h: Hours) => {
	const used = DAYS.filter((d) => h[d]?.length), one = JSON.stringify(h[used[0]] ?? [])
	return used.every((d) => h[d].length === 1 && JSON.stringify(h[d]) === one) ? { days: used, range: (h[used[0]]?.[0] ?? ['09:00', '17:00']) as Range } : null
}

function HoursField({ hours, set, each, setEach }: { hours: Hours, set: (h: Hours) => void, each: boolean, setEach: (v: boolean) => void }) {
	const [kept, setKept] = useState<Range>(() => shared(hours)?.range ?? ['09:00', '17:00'])
	const used = DAYS.filter((d) => hours[d]?.length)
	const all = (days: string[], r: Range) => set(Object.fromEntries(DAYS.map((d) => [d, days.includes(d) ? [r] : []])))
	const range = used.length ? hours[used[0]][0] : kept
	const at = (d: string, list: Range[]) => set({ ...hours, [d]: list })
	const times = (r: Range, change: (r: Range) => void, name: string) => <span class="range">
		<input type="time" required step={300} value={r[0]} aria-label={t('{day} from', { day: name })} onInput={(e) => change([e.currentTarget.value, r[1]])} />
		<span aria-hidden="true">–</span>
		<input type="time" required step={300} value={r[1]} aria-label={t('{day} until', { day: name })} onInput={(e) => change([r[0], e.currentTarget.value])} />
	</span>
	return <fieldset class="rtv-bk-hours"><legend>{t('Days and hours')}</legend>
		{!each ? <>
			<div class="days">{DAYS.map((d) => <button type="button" key={d} aria-pressed={used.includes(d)} aria-label={weekday(d, true)} onClick={() => { setKept(range); all(used.includes(d) ? used.filter((x) => x !== d) : [...used, d], range) }}>{weekday(d)}</button>)}</div>
			{times(range, (r) => { setKept(r); all(used, r) }, t('Every chosen day'))}
		</> : <ul>{DAYS.map((d) => <li key={d}>
			<button type="button" class="day" aria-pressed={!!hours[d]?.length} aria-label={weekday(d, true)} onClick={() => at(d, hours[d]?.length ? [] : [[...kept]])}>{weekday(d)}</button>
			<div>{(hours[d] ?? []).map((r, i) => <span class="line" key={i}>{times(r, (x) => at(d, hours[d].map((o, j) => (j === i ? x : o))), weekday(d, true))}
				{hours[d].length > 1 && <button type="button" class="rtv-ib" aria-label={t('Remove')} onClick={() => at(d, hours[d].filter((_, j) => j !== i))}><Icon name="x" /></button>}</span>)}
				{!hours[d]?.length && <small>{t('Not free')}</small>}</div>
			{!!hours[d]?.length && hours[d].length < 4 && <button type="button" class="rtv-ib" aria-label={t('Add more hours on {day}', { day: weekday(d, true) })} title={t('A break in between')} onClick={() => at(d, [...hours[d], [hours[d][hours[d].length - 1][1], '18:00']])}><Icon name="plus" /></button>}
		</li>)}</ul>}
		<Switch on={each} label={t('Different hours for each day')} set={(v) => { if (!v) all(used, range); setEach(v) }} />
	</fieldset>
}

function Num({ label, value, set, min, max, step = 1 }: { label: string, value: number, set: (v: number) => void, min: number, max: number, step?: number }) {
	return <label class="f"><span>{label}</span><input type="number" inputMode="decimal" min={min} max={max} step={step} value={value} onInput={(e) => set(Number(e.currentTarget.value) || 0)} /></label>
}

function Kind({ page, close, done }: { page: Page | null, close: () => void, done: (created?: Page) => void }) {
	const [d, setD] = useState<Draft>(() => (page ? { ...fresh(), ...page, hours: { ...page.hours } } : fresh()))
	const changed = useRef(new Set<keyof Draft>())
	const put = <K extends keyof Draft>(k: K, v: Draft[K]) => { changed.current.add(k); setD((x) => ({ ...x, [k]: v })) }
	const [more, setMore] = useState(false), [each, setEach] = useState(() => !shared(d.hours)), [busy, setBusy] = useState(false), [sure, setSure] = useState(false)
	const [cals, setCals] = useState<{ uri: string, name: string, color: string }[] | null>(null)
	useEffect(() => { if (more && !cals) void tried(async () => setCals((await call('GET', '/pages/calendars')).calendars)) }, [more])
	const mins = [...new Set([15, 20, 30, 45, 60, 90, 120, d.mins])].sort((a, b) => a - b)
	const steps = [...new Set([5, 10, 15, 20, 30, 45, 60, 90, 120, d.step])].sort((a, b) => a - b)
	const zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? []
	const save = async () => {
		const open = DAYS.flatMap((x) => d.hours[x] ?? [])
		if (!d.title.trim()) return toast(t('Give it a title.'))
		if (!open.length) return toast(t('Choose at least one day.'))
		if (open.some(([a, b]) => !a || !b || a >= b)) return toast(t('The end of the hours must be after their beginning.'))
		const clean = { ...d, title: d.title.trim(), closed: d.closed.filter(([a]) => a).map(([a, b]) => [a, b && b > a ? b : a] as [string, string]) }
		setBusy(true)
		// A new one is sent as it is shown; of an old one only what was touched.
		const body = page ? Object.fromEntries([...changed.current].map((k) => [k, clean[k]])) : clean
		let made: Page | undefined
		if (await tried(async () => { const r = page ? await call<Page>('PUT', `/pages/${page.id}`, body) : await call<Page>('POST', '/pages', body); if (!page) made = r })) { done(made); close() } else setBusy(false)
	}
	const remove = async () => { if (!sure) return setSure(true); setBusy(true); if (await tried(() => call('DELETE', `/pages/${page!.id}`))) { done(); close() } else setBusy(false) }
	return <Modal title={page ? t('Appointment type') : t('New appointment type')} onClose={close}>
		<form class="rtv-bk-form" onSubmit={(e) => { e.preventDefault(); void save() }} noValidate>
			<label class="f"><span>{t('Title')}</span><input ref={page ? undefined : focus} required maxLength={200} value={d.title} placeholder={t('First conversation')} onInput={(e) => put('title', e.currentTarget.value)} /></label>
			<label class="f"><span>{t('Duration')}</span><select value={d.mins} onChange={(e) => { const m = +e.currentTarget.value; put('mins', m) }}>{mins.map((m) => <option key={m} value={m}>{length(m)}</option>)}</select></label>
			<HoursField hours={d.hours} set={(h) => put('hours', h)} each={each} setEach={setEach} />
			<button type="button" class="rtv-bk-more" aria-expanded={more} onClick={() => setMore(!more)}><Icon name="gear" />{t('More settings')}</button>
			{more && <div class="rtv-bk-rest">
				<label class="f"><span>{t('Description')}</span><textarea rows={3} maxLength={2000} value={d.about} onInput={(e) => put('about', e.currentTarget.value)} /></label>
				<div class="f"><span>{t('Where')}</span><div class="rtv-seg" role="radiogroup" aria-label={t('Where')}>{(['video', 'phone', 'onsite'] as const).map((p) => <button type="button" role="radio" key={p} aria-checked={d.place === p} onClick={() => put('place', p)}>{placeName(p)}</button>)}</div></div>
				{d.place !== 'video' && <label class="f"><span>{d.place === 'phone' ? t('Phone number or how you call') : t('Address')}</span><input maxLength={500} value={d.placeText} onInput={(e) => put('placeText', e.currentTarget.value)} /></label>}
				<Switch on={d.approve} set={(v) => put('approve', v)} label={t('I accept each request myself')} />
				<Switch on={d.checkMail} set={(v) => put('checkMail', v)} label={t('They confirm their mail address first')} hint={t('Recommended when the link is on a public website.')} />
				<div class="two">
					<label class="f"><span>{t('A time can start every')}</span><select value={d.step} onChange={(e) => put('step', +e.currentTarget.value)}>{steps.map((m) => <option key={m} value={m}>{length(m)}</option>)}</select></label>
					<Num label={t('At most per day (0 = no limit)')} value={d.dayMax} min={0} max={100} set={(v) => put('dayMax', v)} />
					<Num label={t('Break before (minutes)')} value={d.padBefore} min={0} max={120} step={5} set={(v) => put('padBefore', v)} />
					<Num label={t('Break after (minutes)')} value={d.padAfter} min={0} max={120} step={5} set={(v) => put('padAfter', v)} />
					<Num label={t('Earliest, hours from now')} value={d.notice / 60} min={0} max={720} step={0.5} set={(v) => put('notice', Math.round(v * 60))} />
					<Num label={t('Latest, days ahead')} value={d.horizon} min={1} max={365} set={(v) => put('horizon', v)} />
				</div>
				<label class="f"><span>{t('Time zone of these hours')}</span><input list="rtv-bk-zones" value={d.zone} onChange={(e) => put('zone', e.currentTarget.value.trim())} /><datalist id="rtv-bk-zones">{zones.map((z) => <option key={z} value={z} />)}</datalist></label>
				<div class="f"><span>{t('Closed days, for example holidays')}</span>
					{d.closed.map(([a, b], i) => <span class="range" key={i}>
						<input type="date" value={a} aria-label={t('First day')} onInput={(e) => put('closed', d.closed.map((c, j) => (j === i ? [e.currentTarget.value, c[1]] : c)))} />
						<span aria-hidden="true">–</span>
						<input type="date" value={b} min={a} aria-label={t('Last day')} onInput={(e) => put('closed', d.closed.map((c, j) => (j === i ? [c[0], e.currentTarget.value] : c)))} />
						<button type="button" class="rtv-ib" aria-label={t('Remove')} onClick={() => put('closed', d.closed.filter((_, j) => j !== i))}><Icon name="x" /></button>
					</span>)}
					<button type="button" class="rtv-btn s add" onClick={() => put('closed', [...d.closed, ['', '']])}><Icon name="plus" />{t('Add closed days')}</button>
				</div>
				{cals && cals.length > 0 && <fieldset class="cals"><legend>{t('Busy in these calendars counts')}</legend>{cals.map((c) => {
					const on = d.cals === null || d.cals.includes(c.uri)
					return <label key={c.uri}><input type="checkbox" checked={on} onChange={() => { const now = d.cals ?? cals.map((x) => x.uri), next = on ? now.filter((u) => u !== c.uri) : [...now, c.uri]; put('cals', cals.every((x) => next.includes(x.uri)) ? null : next) }} /><i style={{ background: c.color }} />{c.name}</label>
				})}</fieldset>}
				<label class="f colour"><span>{t('Colour of the page')}</span><input type="color" value={d.accent} onInput={(e) => put('accent', e.currentTarget.value)} /></label>
				<Switch on={d.brand} set={(v) => put('brand', v)} label={t('Show “Round Table” on the page')} />
				<KindMore d={d} put={put as any} id={page?.id ?? null} link={page?.link ?? ''} />
				<Num label={t('Remove names and mail addresses after (days)')} value={d.keepDays} min={1} max={3650} set={(v) => put('keepDays', v)} />
			</div>}
			{sure && <p class="warn" role="alert">{t('Its link stops working. Press again to delete it.')}</p>}
			<footer>{page && <button type="button" class="rtv-btn bad all" disabled={busy} onClick={remove}>{t('Delete')}</button>}<button type="button" class="rtv-btn" onClick={close}>{t('Back')}</button><button class="rtv-btn go" disabled={busy}>{page ? t('Save') : t('Create')}</button></footer>
		</form>
	</Modal>
}

/* ---------- the view ---------- */

export function BookingsView({ open, back }: { open: (token: string, join?: boolean) => void, back: () => void }) {
	const [list, setList] = useState<Booking[] | null>(null), [types, setTypes] = useState<Pages | null>(null), [old, setOld] = useState<Booking[] | null>(null)
	const [kind, setKind] = useState<{ page: Page | null } | null>(null), [move, setMove] = useState<Booking | null>(null), [stop, setStop] = useState<{ b: Booking, what: 'deny' | 'off' } | null>(null)
	const [failed, setFailed] = useState(''), showOld = useRef(false)
	const load = () => {
		void Promise.all([call<{ bookings: Booking[] }>('GET', '/bookings?past=0'), call<Pages>('GET', '/pages')]).then(([b, p]) => { setList(b.bookings); setTypes(p); setFailed('') }).catch((e) => setFailed(why(e)))
		if (showOld.current) void tried(async () => setOld((await call('GET', '/bookings?past=1')).bookings))
	}
	useEffect(() => {
		load()
		const seen = () => { if (!document.hidden) load() }, i = setInterval(seen, 60000)
		document.addEventListener('visibilitychange', seen)
		return () => { clearInterval(i); document.removeEventListener('visibilitychange', seen) }
	}, [])
	const enter = (join: string) => { const m = join.match(/\/apps\/roundtable\/(?:r|chat)\/(\w+)/); if (m && !join.includes('#i=')) open(m[1], true); else location.href = join }
	const act = async (b: Booking, what: 'accept' | 'resend') => { if (await tried(() => call('POST', `/bookings/${b.id}/${what}`))) { if (what === 'resend') toast(t('Sent again')); load() } }
	const toggle = async (p: Page, on: boolean) => {
		const flip = (v: boolean) => setTypes((x) => x && { ...x, pages: x.pages.map((o) => (o.id === p.id ? { ...o, on: v } : o)) })
		flip(on)
		if (!await tried(() => call('PUT', `/pages/${p.id}`, { on }))) flip(!on)
	}
	// Requests that wait for an answer come first; a mail that did not leave keeps a called-off one in sight.
	const coming = (list ?? []).filter((b) => b.state === 'hold' || b.state === 'asked' || b.state === 'booked' || b.post === 'failed')
		.sort((a, b) => (a.state === 'asked' ? 0 : 1) - (b.state === 'asked' ? 0 : 1) || a.start - b.start)
	const rows = { enter, act, reload: load, move: setMove, stop: (b: Booking, what: 'deny' | 'off') => setStop({ b, what }) }
	const make = () => setKind({ page: null })
	return <main class="rtv-home rtv-bk">
		<header>
			<div class="ti"><button class="rtv-ib" aria-label={t('Back to today')} onClick={back}><Icon name="back" /></button><div><h1>{t('Bookings')}</h1><p>{t('Others book an appointment. Here the conversation begins.')}</p></div></div>
			{!!types?.pages.length && types.allowed && <div class="acts"><button class="rtv-btn go" onClick={make}><Icon name="plus" />{t('New appointment type')}</button></div>}
		</header>
		{failed && <p class="rtv-bk-warn" role="alert"><span>{failed}</span><button class="rtv-btn s" onClick={load}>{t('Try again')}</button></p>}
		{!list || !types ? !failed && <div class="rtv-wait" aria-label={t('Loading')} /> : <>
			{types.warn.mail && <p class="rtv-bk-warn" role="alert"><Icon name="mail" /><span>{t('Your account has no mail address. Add one in your personal settings, otherwise you hear nothing of new appointments.')}</span></p>}
			{types.warn.calendar && <p class="rtv-bk-warn" role="alert"><Icon name="cal" /><span>{t('You have no calendar of your own. Open the Calendar app once, otherwise nothing can be entered or checked.')}</span></p>}
			{!types.allowed && <p class="rtv-bk-warn" role="status"><Icon name="lock" /><span>{t('Appointment booking is not switched on for your account. Your administrator decides this.')}</span></p>}
			{(coming.length > 0 || types.pages.length > 0) && <section>
				<h3>{t('Coming up')}</h3>
				{coming.length ? <ul class="rtv-bk-list">{coming.map((b) => <Row key={b.id} b={b} {...rows} />)}</ul> : <p class="none">{t('Nothing booked yet. Send your link to somebody.')}</p>}
			</section>}
			<section>
				{types.pages.length > 0 && <h3>{t('Your appointment types')}</h3>}
				{types.pages.length ? <ul class="rtv-bk-types">{types.pages.map((p) => <li key={p.id} class={p.on ? '' : 'off'} style={{ '--k': p.accent }}>
					<div class="top"><div><b>{p.title}</b><small>{length(p.mins)} · {placeName(p.place)}</small></div><button class="rtv-ib" aria-label={t('Settings of {title}', { title: p.title })} title={t('Settings')} onClick={() => setKind({ page: p })}><Icon name="gear" /></button></div>
					<div class="acts"><button class="rtv-btn s" onClick={() => copy(p.link)}><Icon name="link" />{t('Copy link')}</button><a class="rtv-btn s" href={p.link} target="_blank" rel="noopener noreferrer">{t('Open page')}</a></div>
					<Switch on={p.on} set={(v) => void toggle(p, v)} label={p.on ? t('Can be booked') : t('Switched off')} />
				</li>)}</ul> : types.allowed && <div class="rtv-bk-first"><h2>{t('Let others pick a time')}</h2><p>{t('Give it a title, a duration and your free hours. You get a link to send; whoever opens it needs no account.')}</p><button class="rtv-btn go" onClick={make}><Icon name="plus" />{t('New appointment type')}</button></div>}
			</section>
			{(types.pages.length > 0 || list.length > 0) && <details class="rtv-bk-old" onToggle={(e) => { if (e.currentTarget.open && !showOld.current) { showOld.current = true; load() } }}>
				<summary>{t('Past appointments')}</summary>
				{!old ? <div class="rtv-wait" aria-label={t('Loading')} /> : old.length ? <ul class="rtv-bk-list">{old.map((b) => <Row key={b.id} b={b} past {...rows} />)}</ul> : <p class="none">{t('Nothing yet.')}</p>}
			</details>}
		</>}
		{kind && <Kind page={kind.page} close={() => setKind(null)} done={(made) => { load(); if (made) copy(made.link) }} />}
		{move && <Move b={move} horizon={types?.pages.find((p) => p.id === move.pageId)?.horizon ?? 60} close={() => setMove(null)} done={load} />}
		{stop && <Stop b={stop.b} what={stop.what} close={() => setStop(null)} done={load} />}
	</main>
}
