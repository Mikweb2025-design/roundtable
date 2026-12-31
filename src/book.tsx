// SPDX-License-Identifier: AGPL-3.0-or-later
// The public booking pages. Loaded on their own: nothing of the app comes with them.
import { render } from 'preact'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Asks, Extras, filmOf, type Ask, type More } from './book-more'
import { boot, lang, locale, n, root, speak, t, token as csrf, url, type Words } from './nc'

type Place = 'video' | 'phone' | 'onsite'
type State = 'hold' | 'asked' | 'booked' | 'done' | 'off' | 'denied' | 'lapsed'
type Host = { name: string, photo: boolean, logo?: string }
type Info = { title: string, about: string, place: Place, placeText: string, mins: number, accent: string, brand: boolean, host: Host, zone: string, from: number, to: number, checkMail: boolean, approve: boolean, asks: Ask[], words: Record<string, { title: string, about: string, asks: string[] }>, waits: boolean }
type View = { state: State, start: number, end: number, mins: number, title: string, place: Place, placeText: string, accent: string, brand: boolean, host: Host, slug: string, clientName: string, zone: string, hostZone: string, join: string | null, canMove: boolean, canCancel: boolean, holdUntil: number, reason: string } & More
type Key = { token: string, code: string, fresh: boolean }

/** The door opens this long before the start. */
const EARLY = 600

/* ---------- talking to the server ---------- */

class Failed extends Error { constructor(public key: string) { super(key) } }

async function send(path: string, body?: unknown): Promise<Response> {
	let r: Response
	try {
		r = await fetch(url(path), {
			method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin',
			headers: { Accept: 'application/json', ...(csrf() ? { requesttoken: csrf() } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
			body: body === undefined ? undefined : JSON.stringify(body),
		})
	} catch { throw new Failed('offline') }
	if (r.ok) return r
	const key = await r.json().then((j) => j?.error, () => null)
	throw new Failed(typeof key === 'string' ? key : r.status === 429 ? 'many' : r.status === 404 ? 'not_found' : 'server')
}
const json = <T,>(path: string, body?: unknown): Promise<T> => send(path, body).then((r) => r.json() as Promise<T>).catch((e) => { throw e instanceof Failed ? e : new Failed('server') })
const keyOf = (e: unknown) => (e instanceof Failed ? e.key : 'server')

/** Every error in plain words, with the next step. */
function explain(key: string, ticket: boolean): string {
	switch (key) {
		case 'slot_taken': return t('This time has just been taken. Please choose another one below.')
		case 'too_late': return t('It is too late for this time. Please choose a later one.')
		case 'not_now': return t('This is no longer possible for this appointment. Reload the page to see where it stands.')
		case 'calendar_down': return t('The calendar cannot be read at the moment. Please try again in a few minutes.')
		case 'mail_bad': return t('This email address does not look right. Please check it.')
		case 'name_missing': return t('Please enter your name.')
		case 'answer_missing': return t('Please answer the questions that are not marked as optional.')
		case 'bad_file': return t('This kind of file cannot be sent. Documents and pictures work.')
		case 'too_big': return t('This file is too large: at most 10 MB.')
		case 'not_stored': return t('The file could not be stored. Please try again later.')
		case 'bad_input': return t('Something in the form could not be read. Please check your entries and try again.')
		case 'many': return t('Too many attempts in a short time. Please wait a few minutes and try again.')
		case 'offline': return t('No connection. Check your network and try again.')
		case 'not_found': return ticket ? t('This link is not valid. Please open the link from your email again, complete and unchanged.') : t('This booking page is not available. Please ask the person who sent you the link.')
		case 'no_mail_address': case 'no_calendar': case 'not_allowed': return t('Bookings are not possible here at the moment. Please contact your host directly.')
		default: return t('Something went wrong on the server. Please try again in a moment.')
	}
}

/* ---------- time, in the zone the visitor chose ---------- */

const made = new Map<string, Intl.DateTimeFormat>()
function format(zone: string, o: Intl.DateTimeFormatOptions, s: number, l = locale()) {
	const k = l + zone + JSON.stringify(o)
	let f = made.get(k)
	if (!f) {
		try { f = new Intl.DateTimeFormat(l, { ...o, timeZone: zone }) } catch { f = new Intl.DateTimeFormat(l, o) }
		made.set(k, f)
	}
	return f.format(s * 1000)
}
const hour = (s: number, z: string) => format(z, { hour: '2-digit', minute: '2-digit' }, s)
const longDay = (s: number, z: string) => format(z, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, s)
/** 2027-01-31 */
const dayKey = (s: number, z: string) => format(z, { year: 'numeric', month: '2-digit', day: '2-digit' }, s, 'en-CA')
const pretty = (z: string) => z.replace(/_/g, ' ')
const myZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const zones = (now: string) => {
	const all: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? []
	return [...new Set([now, myZone(), 'UTC', ...all])].sort()
}
const sameClock = (s: number, a: string, b: string) => dayKey(s, a) === dayKey(s, b) && hour(s, a) === hour(s, b)
function span(sec: number) {
	const s = Math.max(0, Math.ceil(sec)), d = Math.floor(s / 86400), h = Math.floor(s / 3600) % 24, m = Math.floor(s / 60) % 60
	if (d) return n('%n day', '%n days', d) + ' ' + t('{h} h', { h })
	if (h) return t('{h} h {m} min', { h, m })
	return `${m}:${String(s % 60).padStart(2, '0')}`
}
function useNow(every = 1000) {
	const [now, set] = useState(() => Date.now() / 1000)
	useEffect(() => {
		const tick = () => set(Date.now() / 1000), i = setInterval(tick, every)
		document.addEventListener('visibilitychange', tick)
		return () => { clearInterval(i); document.removeEventListener('visibilitychange', tick) }
	}, [every])
	return now
}

/* ---------- the colour of the host, always readable ---------- */

type RGB = [number, number, number]
const rgb = (hex: string): RGB => { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''), v = parseInt(m ? m[1] : '2f5d8c', 16); return [v >> 16, (v >> 8) & 255, v & 255] }
const light = (c: RGB) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
const ratio = (a: RGB, b: RGB) => { const x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
const mix = (a: RGB, b: RGB, p: number) => a.map((v, i) => Math.round(v + (b[i] - v) * p)) as RGB
const hex = (c: RGB) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('')
/** Moved towards black or white until it reads on that ground. */
function readable(c: RGB, on: RGB, towards: RGB) {
	for (let p = 0; p <= 1; p += 0.05) { const m = mix(c, towards, p); if (ratio(m, on) >= 4.6) return m }
	return towards
}
const ink: RGB = [18, 19, 22], white: RGB = [255, 255, 255]
function colours(accent: string) {
	const a = rgb(accent), day = readable(a, [244, 244, 241], ink), night = readable(a, [38, 41, 47], white)
	return { '--acc-day': hex(day), '--acc-night': hex(night), '--on-day': ratio(white, day) >= 4.5 ? '#fff' : '#121316', '--on-night': ratio(ink, night) >= 4.5 ? '#121316' : '#fff' }
}

/* ---------- small pieces ---------- */

const initials = (name: string) => name.trim().split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toLocaleUpperCase()

/** The photo of the host, else the logo of this Nextcloud, else two letters. */
function Face({ host, slug }: { host: Host, slug: string }) {
	const sources = [...(host.photo ? [url(`/api/book/${encodeURIComponent(slug)}/photo`)] : []), root() + '/index.php/apps/theming/image/logo']
	const [at, setAt] = useState(0), photo = host.photo && at === 0
	return <span class={'bk-face' + (at < sources.length && !photo ? ' logo' : '')} aria-hidden="true">
		{at < sources.length ? <img src={sources[at]} alt="" onError={() => setAt(at + 1)} /> : initials(host.name)}
	</span>
}

const placeName = (p: Place) => (p === 'video' ? t('Video call') : p === 'phone' ? t('Phone call') : t('On site'))

function Head({ host, slug, title, mins, place, placeText, about }: { host: Host, slug: string, title: string, mins: number, place: Place, placeText: string, about?: string }) {
	return <header class="bk-head">
		{host.logo && <img class="bk-logo" src={host.logo} alt="" />}
		<Face host={host} slug={slug} />
		<div>
			<p class="bk-who">{host.name}</p>
			<h1>{title}</h1>
			<p class="bk-meta"><span>{n('%n minute', '%n minutes', mins)}</span><span>{placeName(place)}</span>{placeText && <span>{placeText}</span>}</p>
			{about && <p class="bk-about">{about}</p>}
		</div>
	</header>
}

function Alert({ text, retry }: { text: string, retry?: () => void }) {
	return <div role="alert" class="bk-alert-slot">{text && <div class="bk-alert"><p>{text}</p>{retry && <button type="button" class="bk-btn" onClick={retry}>{t('Try again')}</button>}</div>}</div>
}

function Frame({ accent, brand, embed, children }: { accent: string, brand: boolean, embed?: boolean, children: any }) {
	return <div class={'bk' + (embed ? ' embed' : '')} style={colours(accent) as any}>
		<main>{children}</main>
		{brand && <footer>{t('Provided with Round Table')}</footer>}
	</div>
}

/* ---------- the arc of the day ---------- */

const CX = 160, CY = 160, R = 140
const point = (f: number) => [CX - R * Math.cos(Math.PI * f), CY - R * Math.sin(Math.PI * f)]
const arc = (a: number, b: number) => { const [x1, y1] = point(a), [x2, y2] = point(b); return `M${x1.toFixed(2)} ${y1.toFixed(2)}A${R} ${R} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}` }
const COOL = rgb('#6f9fd8'), NOON = rgb('#d9c07a'), WARM = rgb('#e08a5b')
const tint = (f: number) => hex(f < 0.5 ? mix(COOL, NOON, f * 2) : mix(NOON, WARM, f * 2 - 1))

/** A second way to the same choice; the list of buttons beside it is the real control. */
function Arc({ slots, mins, zone, value, onPick }: { slots: number[], mins: number, zone: string, value: number | null, onPick: (s: number) => void }) {
	const [over, setOver] = useState<number | null>(null)
	const first = slots[0], last = slots[slots.length - 1] + mins * 60
	const at = (s: number) => 0.02 + 0.96 * Math.min(1, Math.max(0, (s - first) / (last - first || 1)))
	const shown = over ?? value
	const nearest = (e: PointerEvent) => {
		const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect()
		const x = ((e.clientX - box.left) / box.width) * 320 - CX, y = CY - ((e.clientY - box.top) / box.height) * 184
		const f = Math.atan2(Math.max(y, 0), -x) / Math.PI
		return slots.reduce((a, b) => (Math.abs(at(b) - f) < Math.abs(at(a) - f) ? b : a))
	}
	const [kx, ky] = shown !== null && slots.includes(shown) ? point(at(shown)) : [null, null]
	return <div class="bk-arc" aria-hidden="true">
		<svg viewBox="0 0 320 184" onPointerDown={(e) => { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); setOver(nearest(e)) }} onPointerMove={(e) => setOver(nearest(e))} onPointerUp={(e) => { onPick(nearest(e)); setOver(null) }} onPointerLeave={() => setOver(null)} onPointerCancel={() => setOver(null)}>
			<defs><linearGradient id="bk-sky" gradientUnits="userSpaceOnUse" x1={CX - R} y1="0" x2={CX + R} y2="0"><stop offset="0" stop-color="#6f9fd8" /><stop offset=".5" stop-color="#d9c07a" /><stop offset="1" stop-color="#e08a5b" /></linearGradient></defs>
			<path class="sky" d={arc(0, 1)} />
			<path class="horizon" d={`M8 ${CY + 8}H312`} />
			{shown !== null && slots.includes(shown) && <path class="len" d={arc(at(shown), at(shown + mins * 60))} />}
			{slots.map((s) => { const [x, y] = point(at(s)); return <circle key={s} class="dot" cx={x} cy={y} r={slots.length > 30 ? 2.4 : 3.6} fill={tint(at(s))} /> })}
			{kx !== null && <><circle class="halo" cx={kx} cy={ky!} r="13" fill={tint(at(shown!))} /><circle class="knob" cx={kx} cy={ky!} r="6.5" /></>}
		</svg>
		<p>{shown !== null && slots.includes(shown) ? <><strong>{hour(shown, zone)}</strong><span>{t('until {time}', { time: hour(shown + mins * 60, zone) })}</span></> : <span>{t('Choose a time')}</span>}</p>
	</div>
}

/* ---------- day and time ---------- */

type Month = { y: number, m: number }
const monthOf = (s: number, zone: string): Month => { const [y, m] = dayKey(s, zone).split('-').map(Number); return { y, m: m - 1 } }
const order = (a: Month, b: Month) => a.y * 12 + a.m - (b.y * 12 + b.m)
const shift = (a: Month, by: number): Month => { const v = a.y * 12 + a.m + by; return { y: Math.floor(v / 12), m: v % 12 } }
const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`
const weekStart = () => { try { const l = new Intl.Locale(locale()) as any; return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 1) % 7 } catch { return 1 } }

type PickProps = { slug: string, mins: number, from: number, to: number, zone: string, hostZone: string, value: number | null, onPick: (s: number | null) => void, stamp: number, times?: (from: number, to: number) => Promise<number[]> }

/** The month with only its free days, the arc of the chosen day, and its times. */
function Picker({ slug, mins, from, to, zone, hostZone, value, onPick, stamp, times: ask }: PickProps) {
	const [month, setMonth] = useState<Month | null>(null)
	const [day, setDay] = useState('')
	const [got, setGot] = useState<{ month: string, slots: number[] } | null>(null)
	const [error, setError] = useState('')
	const [none, setNone] = useState(false)
	const [again, setAgain] = useState(0)
	const cache = useRef(new Map<string, number[]>())
	const first = monthOf(Math.max(from, Date.now() / 1000), zone), last = monthOf(to, zone)

	const load = useCallback(async (m: Month) => {
		const k = `${zone}|${m.y}-${m.m}`, had = cache.current.get(k)
		if (had) return had
		// A day wider on both sides, then sorted out by the day it is in the chosen zone.
		const a = Math.max(Math.floor(from), Date.UTC(m.y, m.m, 1) / 1000 - 86400), b = Math.min(Math.ceil(to), Date.UTC(m.y, m.m + 1, 1) / 1000 + 86400)
		const slots = a > b ? [] : ask ? await ask(a, b) : (await json<{ slots: number[] }>(`/api/book/${encodeURIComponent(slug)}/free?from=${a}&to=${b}`)).slots
		const mine = slots.filter((s) => dayKey(s, zone).startsWith(iso(m.y, m.m, 1).slice(0, 8))).sort((x, y) => x - y)
		cache.current.set(k, mine)
		return mine
	}, [slug, zone, from, to])

	// A time that was just taken, or another zone: everything is asked anew.
	useEffect(() => { cache.current.clear(); setMonth(null); setGot(null); setNone(false); setError('') }, [zone, stamp, again])

	// First opening: on the first month that has a free day.
	useEffect(() => {
		if (month) return
		let gone = false
		void (async () => {
			try {
				let m = first
				for (let i = 0; i < 14; i++) {
					const slots = await load(m)
					if (gone) return
					if (slots.length || order(m, last) >= 0) { if (!slots.length) { setNone(true); m = first } break }
					m = shift(m, 1)
				}
				setMonth(m)
			} catch (e) { if (!gone) setError(explain(keyOf(e), false)) }
		})()
		return () => { gone = true }
	}, [month, load])

	useEffect(() => {
		if (!month) return
		let gone = false
		const name = `${month.y}-${month.m}`
		setError('')
		load(month).then((slots) => {
			if (gone) return
			setGot({ month: name, slots })
			setDay((d) => (slots.some((s) => dayKey(s, zone) === d) ? d : slots.length ? dayKey(slots[0], zone) : ''))
		}, (e) => { if (!gone) setError(explain(keyOf(e), false)) })
		return () => { gone = true }
	}, [month, load])

	const slots = got && month && got.month === `${month.y}-${month.m}` ? got.slots : null
	const free = new Set(slots?.map((s) => dayKey(s, zone)))
	const times = slots?.filter((s) => dayKey(s, zone) === day) ?? []
	useEffect(() => { if (value !== null && slots && !times.includes(value)) onPick(null) }, [slots, day])

	if (error && !slots) return <Alert text={error} retry={() => setAgain(again + 1)} />
	if (!month) return <p class="bk-wait" role="status">{t('Looking for free times …')}</p>
	if (none) return <div class="bk-empty" role="status"><h2>{t('No free times')}</h2><p>{t('There is nothing free to book at the moment. Please look again later or contact your host.')}</p><button type="button" class="bk-btn" onClick={() => setAgain(again + 1)}>{t('Look again')}</button></div>

	const start = weekStart(), lead = (new Date(Date.UTC(month.y, month.m, 1)).getUTCDay() - start + 7) % 7, days = new Date(Date.UTC(month.y, month.m + 1, 0)).getUTCDate()
	const noon = (y: number, m: number, d: number) => Date.UTC(y, m, d, 12) / 1000
	// the weeks that are over say nothing: leave them out
	const [, , now] = dayKey(Math.max(from, Date.now() / 1000), zone).split('-').map(Number)
	const skip = order(month, monthOf(Math.max(from, Date.now() / 1000), zone)) === 0 ? Math.max(0, Math.floor((lead + now - 1) / 7) * 7 - lead) : 0
	const arrows = (e: KeyboardEvent) => {
		const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? 7 : e.key === 'ArrowUp' ? -7 : 0
		const d = Number((e.target as HTMLElement).dataset.d)
		if (!by || !d) return
		e.preventDefault()
		const grid = e.currentTarget as HTMLElement, step = by > 0 ? 1 : -1
		for (let x = d + by; x >= 1 && x <= days; x += step) { const b = grid.querySelector<HTMLButtonElement>(`[data-d="${x}"]:not(:disabled)`); if (b) return b.focus() }
	}
	return <div class="bk-pick">
		<section class="bk-cal" aria-label={t('Day')}>
			<div class="bk-month">
				<button type="button" class="bk-step" aria-label={t('Previous month')} disabled={order(month, first) <= 0} onClick={() => setMonth(shift(month, -1))}>‹</button>
				<h2 aria-live="polite">{format('UTC', { month: 'long', year: 'numeric' }, noon(month.y, month.m, 15))}</h2>
				<button type="button" class="bk-step" aria-label={t('Next month')} disabled={order(month, last) >= 0} onClick={() => setMonth(shift(month, 1))}>›</button>
			</div>
			<div class="bk-grid" onKeyDown={arrows}>
				{[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={'w' + i} class="wd" aria-hidden="true">{format('UTC', { weekday: 'short' }, noon(2023, 0, 1 + ((start + i) % 7)))}</span>)}
				{Array.from({ length: skip ? 0 : lead }, (_, i) => <span key={'l' + i} />)}
				{Array.from({ length: days - skip }, (_, i) => {
					const d = skip + i + 1, k = iso(month.y, month.m, d), open = free.has(k)
					return <button type="button" key={k} data-d={d} disabled={!open} aria-pressed={open && day === k} aria-label={longDay(noon(month.y, month.m, d), 'UTC') + (open ? ', ' + t('free times') : '')} onClick={() => setDay(k)}>{d}</button>
				})}
			</div>
		</section>
		<section class="bk-times" aria-label={t('Time')}>
			<p class="bk-sr" role="status">{!slots ? t('Looking for free times …') : day ? n('%n free time', '%n free times', times.length) : ''}</p>
			{!slots ? <p class="bk-wait" aria-hidden="true">{t('Looking for free times …')}</p>
				: !times.length ? <p class="bk-soft">{t('No free times in this month. Try another month.')}</p>
					: <>
						<h2>{format('UTC', { weekday: 'long', day: 'numeric', month: 'long' }, Date.parse(day + 'T12:00:00Z') / 1000)}</h2>
						<Arc slots={times} mins={mins} zone={zone} value={value} onPick={onPick} />
						<ul class="bk-list">{times.map((s) => <li key={s}>
							<button type="button" aria-pressed={value === s} onClick={() => onPick(s)}>
								<b>{hour(s, zone)}</b>
								{!sameClock(s, zone, hostZone) && <small>{t('{time} for your host', { time: hour(s, hostZone) })}</small>}
							</button>
						</li>)}</ul>
					</>}
		</section>
		<Alert text={error} />
	</div>
}

function Zone({ zone, onChange }: { zone: string, onChange: (z: string) => void }) {
	return <label class="bk-zone"><span>{t('Your time zone')}</span>
		<select value={zone} onChange={(e) => onChange((e.target as HTMLSelectElement).value)}>{zones(zone).map((z) => <option key={z} value={z}>{pretty(z)}</option>)}</select>
	</label>
}

/* ---------- booking ---------- */

function Booking({ slug, onDone }: { slug: string, onDone: (k: Key) => void }) {
	const [info, setInfo] = useState<Info | null>(null)
	const [dead, setDead] = useState('')
	const [again, setAgain] = useState(0)
	const [zone, setZone] = useState(myZone)
	const [start, setStart] = useState<number | null>(null)
	const [name, setName] = useState('')
	const [mail, setMail] = useState('')
	const [note, setNote] = useState('')
	const [site, setSite] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const [stamp, setStamp] = useState(0)
	const [sent, setSent] = useState(false)
	const [answers, setAnswers] = useState<string[]>([])
	// inside another website the card stands alone, and the ticket opens in a tab of its own
	const embed = !!(boot() as { embed?: boolean }).embed
	// on a phone the form is below the times: bring it into view once a time is chosen
	useEffect(() => { if (start !== null && matchMedia('(max-width: 479px)').matches) document.querySelector('.bk-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [start])

	useEffect(() => {
		setDead('')
		json<Info>(`/api/book/${encodeURIComponent(slug)}`).then((i) => { setInfo(i); document.title = `${i.title} – ${i.host.name}` }, (e) => setDead(keyOf(e)))
	}, [slug, again])

	if (dead) return <Frame accent="" brand={false}><section class="bk-card bk-note"><h1>{dead === 'not_found' ? t('Page not available') : t('This did not work')}</h1><Alert text={explain(dead, false)} retry={dead === 'not_found' ? undefined : () => setAgain(again + 1)} /></section></Frame>
	if (!info) return <Frame accent="" brand={false}><p class="bk-wait" role="status">{t('Loading …')}</p></Frame>
	// Until the address is confirmed there is no link here: it travels only in the mail.
	if (sent) return <Frame accent={info.accent} brand={info.brand}><section class="bk-card bk-note" role="status"><h1>{t('Please confirm your email')}</h1><p>{t('We have sent you an email. Open the link in it to confirm. Also look into your spam folder.')}</p></section></Frame>

	const submit = async (e: Event) => {
		e.preventDefault()
		if (busy || start === null) return
		const form = e.target as HTMLFormElement
		const missed = info.asks.findIndex((a, i) => a.required && !answers[i]?.trim())
		const bad = !name.trim() ? ['name', 'name_missing'] : !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail.trim()) ? ['mail', 'mail_bad'] : missed >= 0 ? ['ask' + missed, 'answer_missing'] : null
		if (bad) { setError(explain(bad[1], false)); form.querySelector<HTMLInputElement>(`[name="${bad[0]}"]`)?.focus(); return }
		setBusy(true); setError('')
		try {
			const r = await json<{ token: string, code: string, state: State }>(`/api/book/${encodeURIComponent(slug)}`, { start, name: name.trim(), mail: mail.trim(), note: note.trim(), zone, lang: lang(), site, answers: info.asks.map((_, i) => answers[i] ?? '') })
			if (r.state === 'hold') { setSent(true); setBusy(false) }
			else onDone({ token: r.token, code: r.code, fresh: true })
		} catch (x) {
			const k = keyOf(x)
			setError(explain(k, false)); setBusy(false)
			if (k === 'slot_taken' || k === 'too_late') { setStart(null); setStamp((s) => s + 1) }
		}
	}

	// the host's own words in the visitor's language, where they exist
	const words = info.words[(navigator.language || '').slice(0, 2).toLowerCase()]
	return <Frame accent={info.accent} brand={info.brand && !embed} embed={embed}>
		<div class="bk-card">
			<Head host={info.host} slug={slug} title={words?.title || info.title} mins={info.mins} place={info.place} placeText={info.placeText} about={words?.about || info.about} />
			<Zone zone={zone} onChange={(z) => { setZone(z); setStart(null) }} />
			{(error && start === null) && <Alert text={error} />}
			<Picker slug={slug} mins={info.mins} from={info.from} to={info.to} zone={zone} hostZone={info.zone} value={start} onPick={(s) => { setStart(s); if (s !== null) setError('') }} stamp={stamp} />
			{start !== null && <form class="bk-form" onSubmit={submit} noValidate>
				<h2>{t('Your details')}</h2>
				<p class="bk-chosen" aria-live="polite">{t('{day} at {time}', { day: longDay(start, zone), time: hour(start, zone) })}</p>
				<label><span>{t('Name')}</span><input name="name" autocomplete="name" maxLength={100} required value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} /></label>
				<label><span>{t('Email')}</span><input name="mail" type="email" autocomplete="email" maxLength={200} required value={mail} onInput={(e) => setMail((e.target as HTMLInputElement).value)} /></label>
				<label class="wide"><span>{t('Message (optional)')}</span><textarea name="note" rows={3} maxLength={1000} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} /></label>
				<Asks asks={info.asks} shown={words?.asks ?? []} values={answers} set={setAnswers} />
				<div class="bk-trap" aria-hidden="true"><label>Website<input name="site" tabIndex={-1} autocomplete="off" value={site} onInput={(e) => setSite((e.target as HTMLInputElement).value)} /></label></div>
				<Alert text={error} />
				<p class="bk-soft wide">{info.checkMail ? t('You will receive an email. The appointment only counts once you have confirmed it there.') : info.approve ? t('Your host confirms each request. You will receive an email with the answer.') : t('You will receive the confirmation by email.')}</p>
				<button type="submit" class="bk-btn go wide" disabled={busy}>{busy ? t('One moment …') : info.approve ? t('Request appointment') : t('Book appointment')}</button>
			</form>}
		</div>
	</Frame>
}

/* ---------- the ticket ---------- */

/** Camera and microphone are tried here, on this device only. */
function Devices() {
	const [stream, setStream] = useState<MediaStream | null>(null)
	const [error, setError] = useState('')
	const video = useRef<HTMLVideoElement>(null), meter = useRef<HTMLElement>(null)
	useEffect(() => {
		if (!stream) return
		if (video.current) video.current.srcObject = stream
		let frame = 0, audio: AudioContext | null = null
		if (stream.getAudioTracks().length) {
			audio = new AudioContext()
			const a = audio.createAnalyser(), data = new Uint8Array(a.fftSize)
			audio.createMediaStreamSource(stream).connect(a)
			const draw = () => {
				a.getByteTimeDomainData(data)
				const loud = data.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) / 128
				if (meter.current) meter.current.style.transform = `scaleX(${Math.min(1, loud * 2.5)})`
				frame = requestAnimationFrame(draw)
			}
			draw()
		}
		return () => { cancelAnimationFrame(frame); void audio?.close(); stream.getTracks().forEach((x) => x.stop()) }
	}, [stream])
	const begin = async () => {
		setError('')
		try { setStream(await navigator.mediaDevices.getUserMedia({ video: true, audio: true })) }
		catch {
			try { setStream(await navigator.mediaDevices.getUserMedia({ audio: true })) }
			catch { setError(t('Camera and microphone could not be opened. Allow access in your browser and try again.')) }
		}
	}
	return <div class="bk-test">
		<button type="button" class="bk-btn" aria-expanded={!!stream} onClick={() => (stream ? setStream(null) : void begin())}>{stream ? t('End the test') : t('Test camera and sound')}</button>
		{stream && <div>
			{stream.getVideoTracks().length ? <video ref={video} autoPlay muted playsInline aria-label={t('Your camera picture')} /> : <p class="bk-soft">{t('No camera found. The microphone works.')}</p>}
			<p class="bk-soft">{t('Say something: the bar should move.')}</p>
			<div class="bk-meter" aria-hidden="true"><i ref={meter} /></div>
		</div>}
		<Alert text={error} />
	</div>
}

function Door({ view, now }: { view: View, now: number }) {
	const open = now >= view.start - EARLY && now < view.end
	const video = view.place === 'video'
	return <div class={'bk-door' + (open ? ' open' : '')}>
		<div class="inside">
			{open && (video
				? view.join ? <a class="bk-btn go" href={view.join}>{t('Enter')}</a> : <p>{t('The room is being prepared. Reload the page in a moment.')}</p>
				: <p><b>{view.place === 'phone' ? t('Your phone appointment is about to begin.') : t('Your appointment is about to begin.')}</b>{view.placeText && <><br />{view.placeText}</>}</p>)}
		</div>
		<i class="leaf l" aria-hidden="true" /><i class="leaf r" aria-hidden="true" />
		{!open && <p class="until">{t('Starts in {time}', { time: span(view.start - now) })}{video && <small>{t('The door opens 10 minutes before the start.')}</small>}</p>}
		<p class="bk-sr" role="status">{open ? t('The door is open. You can enter now.') : ''}</p>
	</div>
}

function Ticket({ view, zone }: { view: View, zone: string }) {
	const s = view.start
	return <dl class="bk-ticket">
		<div class="date"><dt class="bk-sr">{t('Day')}</dt><dd>
			<span aria-hidden="true"><small>{format(zone, { weekday: 'long' }, s)}</small><strong>{format(zone, { day: 'numeric' }, s)}</strong><small>{format(zone, { month: 'long', year: 'numeric' }, s)}</small></span>
			<span class="bk-sr">{longDay(s, zone)}</span>
		</dd></div>
		<div class="facts">
			<div><dt>{t('Time')}</dt><dd><b>{hour(s, zone)} – {hour(view.end, zone)}</b> <small>{pretty(zone)}</small>{!sameClock(s, zone, view.hostZone) && <small class="host">{t('{time} for your host', { time: hour(s, view.hostZone) })} ({pretty(view.hostZone)})</small>}</dd></div>
			<div><dt>{t('Duration')}</dt><dd>{n('%n minute', '%n minutes', view.mins)}</dd></div>
			<div><dt>{t('With')}</dt><dd>{view.host.name} · {view.clientName}</dd></div>
			<div><dt>{t('Where')}</dt><dd>{placeName(view.place)}{view.placeText && <>, {view.placeText}</>}</dd></div>
		</div>
	</dl>
}

function Mine({ booking }: { booking: Key }) {
	const [view, setView] = useState<View | null>(null)
	const [dead, setDead] = useState('')
	const [again, setAgain] = useState(0)
	const [zone, setZone] = useState('')
	const [mode, setMode] = useState<'' | 'move' | 'off'>('')
	const [start, setStart] = useState<number | null>(null)
	const [reason, setReason] = useState('')
	const [busy, setBusy] = useState(false)
	const [error, setError] = useState('')
	const [said, setSaid] = useState('')
	const [stamp, setStamp] = useState(0)
	const [later, setLater] = useState<Info | null>(null)
	const now = useNow()
	const path = `/api/booking/${encodeURIComponent(booking.token)}`
	const heading = useRef<HTMLHeadingElement>(null)

	const read = useCallback(() => json<View>(path, { code: booking.code }), [path, booking.code])
	useEffect(() => {
		setDead('')
		read().then((v) => { setView(v); document.title = `${v.title} – ${v.host.name}` }, (e) => setDead(keyOf(e)))
	}, [read, again])

	// Waiting states and the door ask again from time to time; a failed look keeps what is on screen.
	const near = view?.state === 'booked' && now > view.start - EARLY - 60 && now < view.end + 60
	const every = !view ? 0 : view.state === 'hold' ? 10 : view.state === 'asked' ? 45 : near ? 30 : view.state === 'booked' ? 300 : 0
	useEffect(() => {
		if (!every) return
		const i = setInterval(() => { if (!document.hidden) read().then(setView, () => {}) }, every * 1000)
		return () => clearInterval(i)
	}, [every, read])

	// What just happened is where the cursor goes.
	const state: State | undefined = !view ? undefined : (view.state === 'booked' && now >= view.end ? 'done' : view.state)
	const was = useRef<string | undefined>(undefined)
	useLayoutEffect(() => { if (state && (booking.fresh || was.current)) heading.current?.focus(); was.current = state }, [state])

	if (dead) return <Frame accent="" brand={false}><section class="bk-card bk-note"><h1>{dead === 'not_found' ? t('Link not valid') : t('This did not work')}</h1><Alert text={explain(dead, true)} retry={dead === 'not_found' ? undefined : () => setAgain(again + 1)} /></section></Frame>
	if (!view || !state) return <Frame accent="" brand={false}><p class="bk-wait" role="status">{t('Loading …')}</p></Frame>

	const z = zone || view.zone || myZone()
	// How far ahead one may move is what the booking page says.
	const move = async () => {
		setError(''); setSaid('')
		try { setLater(await json<Info>(`/api/book/${encodeURIComponent(view.slug)}`)); setMode('move') }
		catch (e) { const k = keyOf(e); setError(k === 'not_found' ? t('This appointment can no longer be moved online. Please contact your host.') : explain(k, true)) }
	}
	const act = async (what: string, body: Record<string, unknown>, done: string) => {
		if (busy) return
		setBusy(true); setError(''); setSaid('')
		try {
			setView(await json<View>(`${path}/${what}`, { code: booking.code, ...body }))
			setMode(''); setStart(null); setSaid(done)
		} catch (e) {
			const k = keyOf(e)
			setError(explain(k, true))
			if (k === 'slot_taken' || k === 'too_late') { setStart(null); setStamp((s) => s + 1) }
			if (k === 'not_now') read().then(setView, () => {})
		}
		setBusy(false)
	}
	const upload = async (file: File) => {
		setError(''); setSaid('')
		const form = new FormData()
		form.append('code', booking.code); form.append('file', file)
		try {
			const r = await fetch(url(`${path}/file`), { method: 'POST', credentials: 'same-origin', body: form, headers: csrf() ? { requesttoken: csrf() } : {} })
			const j = await r.json().catch(() => null)
			if (!r.ok) throw new Failed(j?.error ?? (r.status === 413 ? 'too_big' : r.status === 429 ? 'many' : 'server'))
			setView(j); setSaid(t('{name} has been sent.', { name: file.name }))
		} catch (e) { setError(explain(keyOf(e), true)) }
	}
	const calendar = async () => {
		setError('')
		try {
			const text = await (await send(`${path}/ics`, { code: booking.code })).blob()
			const a = document.createElement('a'), href = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }))
			a.href = href; a.download = 'appointment.ics'
			document.body.append(a); a.click(); a.remove()
			setTimeout(() => URL.revokeObjectURL(href), 10000)
			setSaid(t('The calendar file has been downloaded. Open it to add the appointment.'))
		} catch (e) { setError(explain(keyOf(e), true)) }
	}

	const title = state === 'hold' ? t('Please confirm your email') : state === 'asked' ? t('Waiting for your host') : state === 'booked' ? t('Your appointment is booked')
		: state === 'done' ? t('Thank you') : state === 'off' ? t('Appointment cancelled') : state === 'denied' ? t('Request declined') : t('Request expired')
	const gone = state === 'off' || state === 'denied' || state === 'lapsed'
	const live = state === 'hold' || state === 'asked' || state === 'booked'

	return <Frame accent={view.accent} brand={view.brand}>
		<div class={'bk-card ticket' + (booking.fresh ? ' fresh' : '') + (gone ? ' gone' : '')}>
			<Head host={view.host} slug={view.slug} title={view.title} mins={view.mins} place={view.place} placeText="" />
			<h2 class="bk-state" ref={heading} tabIndex={-1}>{title}</h2>
			{state === 'hold' && <p>{booking.fresh ? t('We have sent you an email. Open the link in it to confirm. Also look into your spam folder.') : t('One step is missing: confirm that this email address is yours.')}{view.holdUntil > 0 && <> <b>{t('The time is held for you until {time}.', { time: hour(view.holdUntil, z) })}</b></>}</p>}
			{state === 'asked' && <p>{t('Your host has not answered yet. You will receive an email as soon as they do; this page updates by itself.')}</p>}
			{state === 'done' && <p>{t('This appointment is over.')}</p>}
			{state === 'off' && <p>{t('This appointment does not take place. The time is free again.')}</p>}
			{state === 'denied' && <p>{t('Your host could not accept this time. You can ask for another one.')}</p>}
			{state === 'lapsed' && <p>{t('It was not confirmed in time, so the time has been released.')}</p>}
			{gone && view.reason && <blockquote>{view.reason}</blockquote>}

			{state === 'hold' && !booking.fresh && <button type="button" class="bk-btn go" disabled={busy} onClick={() => void act('confirm', {}, t('Your email address is confirmed.'))}>{t('Confirm appointment')}</button>}

			<Ticket view={view} zone={z} />
			{state === 'booked' && <Door view={view} now={now} />}
			<p class="bk-said" role="status">{said}</p>
			<Alert text={error} />

			<Extras view={view} now={now} busy={busy} act={act} upload={upload} film={filmOf(booking.token, booking.code, csrf())} when={(s) => format(z, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }, s)} />
			{state === 'booked' && view.place === 'video' && now < view.start - EARLY && <Devices />}

			{live && mode === '' && <div class="bk-acts">
				{state === 'booked' && <button type="button" class="bk-btn" onClick={() => void calendar()}>{t('Add to calendar')}</button>}
				{view.canMove && <button type="button" class="bk-btn" onClick={() => void move()}>{t('Reschedule')}</button>}
				{view.canCancel && <button type="button" class="bk-btn quiet" onClick={() => { setError(''); setSaid(''); setMode('off') }}>{t('Cancel appointment')}</button>}
			</div>}

			{mode === 'off' && <form class="bk-form" onSubmit={(e) => { e.preventDefault(); void act('off', { reason: reason.trim() }, t('The appointment has been cancelled.')) }}>
				<h2>{t('Cancel this appointment?')}</h2>
				<label class="wide"><span>{t('Reason (optional)')}</span><textarea rows={3} maxLength={500} value={reason} ref={(el) => el?.focus({ preventScroll: true })} onInput={(e) => setReason((e.target as HTMLTextAreaElement).value)} /></label>
				<button type="submit" class="bk-btn danger" disabled={busy}>{busy ? t('One moment …') : t('Yes, cancel it')}</button>
				<button type="button" class="bk-btn" onClick={() => setMode('')}>{t('Keep the appointment')}</button>
			</form>}

			{mode === 'move' && later && <div class="bk-move">
				<h2>{t('Choose a new time')}</h2>
				<Zone zone={z} onChange={(v) => { setZone(v); setStart(null) }} />
				<Picker times={async (a, b) => (await json<{ slots: number[] }>(`${path}/free`, { code: booking.code, from: a, to: b })).slots} slug={view.slug} mins={view.mins} from={later.from} to={later.to} zone={z} hostZone={view.hostZone} value={start} onPick={setStart} stamp={stamp} />
				<div class="bk-acts">
					<button type="button" class="bk-btn go" disabled={busy || start === null} onClick={() => void act('move', { start }, t('The appointment has been moved.'))}>{start === null ? t('Choose a time') : t('Move to {day}, {time}', { day: format(z, { day: 'numeric', month: 'long' }, start), time: hour(start, z) })}</button>
					<button type="button" class="bk-btn" onClick={() => { setMode(''); setStart(null); setError('') }}>{t('Keep the old time')}</button>
				</div>
			</div>}

			{(gone || state === 'done') && view.slug && <div class="bk-acts"><a class="bk-btn go" href={url(`/book/${encodeURIComponent(view.slug)}`)}>{t('Book a new appointment')}</a></div>}
		</div>
	</Frame>
}

/* ---------- the two doors into this file ---------- */

function Page() {
	const given = boot() as { book?: string, booking?: string }
	const [booking, setBooking] = useState<Key | null>(() => {
		if (!given.booking) return null
		const code = new URLSearchParams(location.hash.slice(1)).get('c') ?? ''
		let fresh = false
		try { fresh = sessionStorage.getItem('roundtable.fresh') === given.booking } catch { /* private window */ }
		return { token: given.booking, code, fresh }
	})
	// The mail link opened in the same tab changes only the part behind the hash.
	useEffect(() => { const turn = () => location.reload(); window.addEventListener('hashchange', turn); return () => window.removeEventListener('hashchange', turn) }, [])
	const done = (k: Key) => {
		try { sessionStorage.setItem('roundtable.fresh', k.token) } catch { /* private window */ }
		if (!(given as { embed?: boolean }).embed) history.replaceState(null, '', url(`/booking/${encodeURIComponent(k.token)}`) + '#c=' + encodeURIComponent(k.code))
		setBooking(k)
		document.querySelector('.bk')?.scrollTo(0, 0)
	}
	// Inside another website no cookie comes along, so the appointment is looked after in a tab of its own.
	if (booking && (given as { embed?: boolean }).embed) return <Frame accent="" brand={false} embed><section class="bk-card bk-note" role="status"><h1>{t('Your appointment is booked')}</h1><p>{t('You will receive the confirmation by email.')}</p><a class="bk-btn go" href={url(`/booking/${encodeURIComponent(booking.token)}`) + '#c=' + encodeURIComponent(booking.code)} target="_blank" rel="noopener">{t('Open your appointment')}</a></section></Frame>
	if (booking) return <Mine key={booking.token} booking={booking} />
	return <Booking slug={given.book ?? ''} onDone={done} />
}

export function start(words?: Words) {
	const go = () => {
		if (words) speak(words)
		const el = document.getElementById('roundtable')
		if (el) render(<Page />, el)
	}
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go, { once: true })
	else go()
}
