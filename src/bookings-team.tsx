// SPDX-License-Identifier: AGPL-3.0-or-later
// Appointments taken together: the week drawn as a round table, who belongs to a type, one's own shift and the numbers.
import { useEffect, useState } from 'preact/hooks'
import { DAYS, HoursField, shared, weekday, type Hours } from './bookings-hours'
import { locale, n, t, time } from './nc'
import { call } from './room'
import { MID, SIZE, angle, arc, clock, point, ring, span, type Ranges } from './teamring'
import { Icon, Modal, Switch, explain, toast } from './ui'

export type Mode = '' | 'turn' | 'all'
export type Member = { uid: string, name: string, state: 'asked' | 'yes', weight: number }
export type Shift = { id: number, title: string, hours: Hours, shift: Hours | null, zone: string }
export type Invite = Shift & { owner: string, mode: Mode, mins: number, accent: string }

type Seat = { uid: string, name: string, me: boolean, owner: boolean, weight: number, load: number, next: boolean }
type Day = { date: string, weekday: number, closed: boolean, open: Ranges, shifts: Ranges[], gaps: Ranges }
type Dot = { id: number, day: number, at: number, mins: number, start: number, end: number, who: string[], names: string[], client: string, waiting: boolean }
type Week = { id: number, title: string, mode: Mode, zone: string, mine: boolean, days: Day[], dots: Dot[], seats: Seat[], asked: number }
type Counts = { span: number, booked: number, cancelled: number, moved: number, unanswered: number, days: number[], hours: number[], people: { uid: string, name: string, count: number }[] }

/** One colour per seat, readable on the dark table. */
const HUES = ['#ffc65c', '#4fd0c0', '#ff857a', '#a89dff', '#6cb6ff', '#ef9fd8', '#9be27f', '#ffa45c']
const why = (e: unknown) => ((e as { key?: string })?.key === 'not_found' ? t('This appointment does not exist any more.') : explain(e))
const tried = async (f: () => Promise<unknown>) => { try { await f(); return true } catch (e) { toast(why(e)); return false } }
const date = (d: string, long = false) => new Intl.DateTimeFormat(locale(), { weekday: long ? 'long' : 'short', day: 'numeric', ...(long ? { month: 'long' as const } : {}), timeZone: 'UTC' }).format(new Date(d + 'T12:00Z'))
const short = (s: string, k: number) => (s.length > k ? s.slice(0, k - 1) + '…' : s)
export const modeName = (m: Mode) => (m === 'turn' ? t('Taking turns') : m === 'all' ? t('All together') : t('Only me'))

/* ---------- the week as a round table ---------- */

function Ring({ week, pick, choose }: { week: Week, pick: number, choose: (id: number) => void }) {
	const hours = span(week.days, week.dots), seats = week.seats
	const chosen = week.dots.find((d) => d.id === pick), next = seats.find((s) => s.next)
	const centre: [string, string, string] = chosen
		? [`${date(week.days[chosen.day].date)} · ${clock(chosen.at)}`, short(chosen.client || t('Booked'), 14), short(chosen.names.join(', '), 24)]
		: next ? [t('Next in line'), short(next.name, 13), n('%n appointment in 30 days', '%n appointments in 30 days', next.load)]
			: [week.mode === 'all' ? t('All together') : t('Next 7 days'), String(week.dots.length), n('appointment', 'appointments', week.dots.length)]
	const sum = t('{title}: {a} and {p} in the next seven days.', { title: week.title, a: n('%n appointment', '%n appointments', week.dots.length), p: n('%n person', '%n people', seats.length) })
	return <svg class="rtv-wk-ring" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={sum}>
		<defs>
			<radialGradient id="wk-wood"><stop offset="0" stop-color="#4a3350" /><stop offset=".72" stop-color="#2a2145" /><stop offset="1" stop-color="#1b1838" /></radialGradient>
		</defs>
		<circle cx={MID} cy={MID} r="94" fill="url(#wk-wood)" stroke="#ffc65c" stroke-opacity=".55" stroke-width="2" />
		<circle cx={MID} cy={MID} r="84" fill="none" stroke="#ffc65c" stroke-opacity=".16" />
		{seats.map((s, i) => { const { r, w } = ring(i, seats.length); return <circle key={s.uid} cx={MID} cy={MID} r={r} fill="none" stroke="#fff" stroke-opacity=".045" stroke-width={w} /> })}
		{week.days.map((d, k) => {
			const mid = angle(k, (hours[0] + hours[1]) / 2, hours), [x, y] = point(268, mid), [x1, y1] = point(100, k * 360 / 7), [x2, y2] = point(248, k * 360 / 7)
			return <g key={d.date}>
				<line x1={x1} y1={y1} x2={x2} y2={y2} stroke="#fff" stroke-opacity=".1" />
				<text x={x} y={y - 6} class={'day' + (k === 0 ? ' today' : '')}>{weekday(String(d.weekday))}</text>
				<text x={x} y={y + 17} class={'num' + (d.closed || !d.open.length ? ' shut' : '')}>{Number(d.date.slice(8))}</text>
				{d.open.map(([a, b]) => <path key={a} class="open" d={arc(238, angle(k, a, hours), angle(k, b, hours))} />)}
				{d.gaps.map(([a, b]) => <path key={a} class="gap" d={arc(238, angle(k, a, hours), angle(k, b, hours))}><title>{t('{day}: nobody {from}–{to}', { day: date(d.date, true), from: clock(a), to: clock(b) })}</title></path>)}
				{seats.map((s, i) => { const { r, w } = ring(i, seats.length); return d.shifts[i]?.map(([a, b]) => <path key={s.uid + a} class="shift" style={{ animationDelay: `${k * 60 + i * 40}ms` }} pathLength={1} d={arc(r, angle(k, a, hours), angle(k, b, hours))} stroke={HUES[i % HUES.length]} stroke-width={w}><title>{`${s.name}, ${date(d.date, true)}: ${clock(a)}–${clock(b)}`}</title></path>) })}
			</g>
		})}
		{week.dots.map((d) => d.who.map((uid) => {
			const i = seats.findIndex((s) => s.uid === uid)
			if (i < 0) return null
			const { r, w } = ring(i, seats.length), a = angle(d.day, d.at, hours), b = Math.max(a + .7, angle(d.day, d.at + d.mins, hours)), path = arc(r, a, b)
			return <g key={d.id + uid} class={'dot' + (d.id === pick ? ' on' : '') + (d.waiting ? ' waiting' : '')} onClick={() => choose(d.id === pick ? 0 : d.id)}>
				<path class="hit" d={path} stroke-width={w + 6} />
				<path class="edge" d={path} stroke-width={Math.min(w * .78, 17) + 5} />
				<path class="core" d={path} stroke-width={Math.min(w * .78, 17)} stroke={d.waiting ? '#1b1838' : '#fff'} />
			</g>
		}))}
		<g class="centre" aria-hidden="true">
			<text x={MID} y={MID - 30} class="small">{centre[0]}</text>
			<text x={MID} y={MID + 10} class="big">{centre[1]}</text>
			<text x={MID} y={MID + 40} class="small">{centre[2]}</text>
		</g>
	</svg>
}

/** The hero of the bookings view: who takes which hours in the next seven days, and what is booked. */
export function WeekTable({ types, stamp }: { types: { id: number, title: string }[], stamp: unknown }) {
	const [at, setAt] = useState(types[0]?.id ?? 0), [week, setWeek] = useState<Week | null>(null), [pick, setPick] = useState(0), [failed, setFailed] = useState('')
	const id = types.some((x) => x.id === at) ? at : types[0]?.id ?? 0
	useEffect(() => {
		if (!id) return
		let here = true
		void call<Week>('GET', `/pages/${id}/week`).then((w) => { if (here) { setWeek(w); setFailed('') } }, (e) => { if (here) setFailed(why(e)) })
		return () => { here = false }
	}, [id, stamp])
	if (!id) return null
	const w = week?.id === id ? week : null
	const gaps = w && w.mode !== '' ? w.days.flatMap((d) => d.gaps.map(([a, b]) => ({ d, a, b }))) : []
	const top = Math.max(1, ...(w?.seats.map((s) => s.load) ?? []))
	return <section class="rtv-wk" aria-label={t('The table of this week')}>
		<header>
			<div><h2>{t('The table of this week')}</h2><p>{w ? (w.mode === 'turn' ? t('Each ring is one person. Whoever has the fewest appointments takes the next one.') : w.mode === 'all' ? t('Each ring is one person. A time is offered only when all are free.') : t('The bright arcs are your appointments, the ring your open hours.')) : ' '}</p></div>
			{types.length > 1 && <div class="types" role="radiogroup" aria-label={t('Appointment type')}>{types.map((x) => <button type="button" role="radio" key={x.id} aria-checked={x.id === id} onClick={() => { setAt(x.id); setPick(0) }}>{x.title}</button>)}</div>}
		</header>
		{failed ? <p role="alert">{failed}</p> : !w ? <div class="rtv-wait" aria-label={t('Loading')} /> : <div class="body">
			<Ring week={w} pick={pick} choose={setPick} />
			<div class="side">
				<ul class="seats">{w.seats.map((s, i) => <li key={s.uid} style={{ '--k': HUES[i % HUES.length] }}>
					<i aria-hidden="true" />
					<span><b>{s.name}</b>{s.me && <span class="me"> · {t('you')}</span>}{s.next && <em>{t('next')}</em>}
						<small class="load">{n('%n appointment in 30 days', '%n appointments in 30 days', s.load)}{w.mode === 'turn' && s.weight > 1 ? ` · ${t('{n}-fold share', { n: s.weight })}` : ''}</small>
						<span class="bar" aria-hidden="true"><span style={{ width: `${s.load / top * 100}%` }} /></span>
					</span>
				</li>)}</ul>
				{w.asked > 0 && <p class="note">{n('%n colleague has not answered yet and takes no appointments so far.', '%n colleagues have not answered yet and take no appointments so far.', w.asked)}</p>}
				{w.mode !== '' && (gaps.length ? <div class="gaps"><h3>{w.mode === 'all' ? t('Open hours where not all can') : t('Open hours nobody takes')}</h3><ul>{gaps.slice(0, 4).map((g) => <li key={g.d.date + g.a}>{date(g.d.date)} · {clock(g.a)}–{clock(g.b)}</li>)}</ul>{gaps.length > 4 && <small>{t('and {n} more', { n: gaps.length - 4 })}</small>}</div>
					: <p class="note ok"><Icon name="check" />{t('Every open hour of the next seven days is taken care of.')}</p>)}
				<h3>{t('Booked in the next seven days')}</h3>
				{w.dots.length ? <ul class="next">{w.dots.map((d) => <li key={d.id}><button type="button" aria-pressed={d.id === pick} onClick={() => setPick(d.id === pick ? 0 : d.id)}>
					<b>{date(w.days[d.day].date)} · {clock(d.at)}</b>
					<span>{d.client || t('Booked')}{w.mode !== '' ? ` · ${d.names.join(', ')}` : ''}{d.waiting ? ` · ${t('not confirmed yet')}` : ''}</span>
				</button></li>)}</ul> : <p class="note">{t('Nothing booked in these days yet.')}</p>}
				<small class="zone">{t('Times in {zone}', { zone: w.zone.replace(/_/g, ' ') })}</small>
			</div>
		</div>}
	</section>
}

/* ---------- the numbers, for the owner ---------- */

function Bars({ title, items }: { title: string, items: { label: string, full: string, value: number }[] }) {
	const top = Math.max(1, ...items.map((x) => x.value))
	return <div class="chart"><h4>{title}</h4><ul>{items.map((x) => <li key={x.full} class={x.value === top ? 'top' : ''} title={`${x.full}: ${x.value}`} aria-label={`${x.full}: ${x.value}`}>
		<span class="v" aria-hidden="true">{x.value || ''}</span><span class="col" aria-hidden="true"><span style={{ height: `${x.value / top * 100}%` }} /></span><span class="l" aria-hidden="true">{x.label}</span>
	</li>)}</ul></div>
}

export function Numbers({ types, stamp }: { types: { id: number, title: string }[], stamp: unknown }) {
	const [open, setOpen] = useState(false), [at, setAt] = useState(types[0]?.id ?? 0), [days, setDays] = useState(90), [data, setData] = useState<Counts | null>(null)
	const id = types.some((x) => x.id === at) ? at : types[0]?.id ?? 0
	useEffect(() => {
		if (!open || !id) return
		let here = true
		setData(null)
		void tried(async () => { const r = await call<Counts>('GET', `/pages/${id}/numbers?days=${days}`); if (here) setData(r) })
		return () => { here = false }
	}, [open, id, days, stamp])
	if (!id) return null
	const worked = data ? data.hours.map((v, h) => ({ v, h })).filter((x) => x.v) : []
	const from = worked.length ? Math.min(8, worked[0].h) : 8, to = worked.length ? Math.max(17, worked[worked.length - 1].h) : 17
	const per = (v: number) => (data && data.booked ? ` · ${Math.round(v / data.booked * 100)} %` : '')
	return <details class="rtv-bk-old rtv-wk-nums" onToggle={(e) => setOpen(e.currentTarget.open)}>
		<summary>{t('Statistics')}</summary>
		<div class="filters">
			{types.length > 1 && <select value={id} aria-label={t('Appointment type')} onChange={(e) => setAt(+e.currentTarget.value)}>{types.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select>}
			<div class="rtv-seg" role="radiogroup" aria-label={t('Booked in the last')}>{[30, 90, 365].map((d) => <button type="button" role="radio" key={d} aria-checked={days === d} onClick={() => setDays(d)}>{t('{n} days', { n: d })}</button>)}</div>
		</div>
		{!data ? <div class="rtv-wait" aria-label={t('Loading')} /> : !data.booked ? <p class="none">{data.unanswered ? n('No appointment in this time; %n request was not accepted or not confirmed.', 'No appointment in this time; %n requests were not accepted or not confirmed.', data.unanswered) : t('Nobody has booked in this time yet, so there is nothing to count.')}</p> : <>
			<dl class="tiles">
				<div><dt>{t('Booked')}</dt><dd>{data.booked}</dd></div>
				<div><dt>{t('Called off')}</dt><dd>{data.cancelled}<small>{per(data.cancelled)}</small></dd></div>
				<div><dt>{t('Moved')}</dt><dd>{data.moved}<small>{per(data.moved)}</small></dd></div>
				<div><dt>{t('Never confirmed')}</dt><dd>{data.unanswered}</dd></div>
			</dl>
			{data.booked < 5 ? <p class="none">{t('With fewer than five appointments, days and hours say nothing yet.')}</p> : <div class="charts">
				<Bars title={t('Weekdays asked for')} items={DAYS.map((d, i) => ({ label: weekday(d), full: weekday(d, true), value: data.days[i] }))} />
				<Bars title={t('Starting hour')} items={Array.from({ length: to - from + 1 }, (_, i) => ({ label: String(from + i), full: clock((from + i) * 60), value: data.hours[from + i] }))} />
			</div>}
			{data.people.length > 1 && <div class="share"><h4>{t('Who took them')}</h4><ul>{data.people.map((p) => <li key={p.uid}><span>{p.name}</span><span class="bar" aria-hidden="true"><span style={{ width: `${p.count / data.people[0].count * 100}%` }} /></span><b>{p.count}</b></li>)}</ul></div>}
		</>}
		<p class="none">{t('Counted from your appointments only. Visitors of the booking page are not tracked.')}</p>
	</details>
}

/* ---------- who belongs to it ---------- */

type Found = { id: string, name: string, group: boolean }

export function TeamModal({ page, close, done }: { page: { id: number, title: string, team: Mode, members: Member[] }, close: () => void, done: () => void }) {
	const [mode, setMode] = useState<Mode>(page.team), [list, setList] = useState<Member[]>(page.members), [q, setQ] = useState(''), [found, setFound] = useState<Found[]>([]), [busy, setBusy] = useState(false)
	useEffect(() => {
		if (q.trim().length < 2) { setFound([]); return }
		let here = true
		const i = setTimeout(() => void call<Found[]>('GET', `/people?q=${encodeURIComponent(q.trim())}`).then((r) => { if (here) setFound(r.filter((p) => !p.group && !p.id.startsWith('mail:'))) }, () => {}), 250)
		return () => { here = false; clearTimeout(i) }
	}, [q])
	// The owner is always one of them; the server adds them.
	const others = list.filter((m) => !(m.state === 'yes' && m.uid === me()))
	const own = list.find((m) => m.uid === me())
	const save = async () => {
		setBusy(true)
		if (await tried(() => call('PUT', `/pages/${page.id}/team`, { mode, members: [...(own ? [own] : []), ...others].map((m) => ({ uid: m.uid, weight: m.weight })) }))) { done(); close() } else setBusy(false)
	}
	const share = (m: Member) => mode === 'turn' && <select value={m.weight} aria-label={t('Share of {name}', { name: m.name })} onChange={(e) => { const weight = +e.currentTarget.value; setList((l) => (l.some((x) => x.uid === m.uid) ? l.map((x) => (x.uid === m.uid ? { ...x, weight } : x)) : [...l, { ...m, weight }])) }}>{[1, 2, 3].map((w) => <option key={w} value={w}>{t('{n}-fold share', { n: w })}</option>)}</select>
	return <Modal title={t('Who takes “{title}”', { title: page.title })} onClose={close}>
		<form class="rtv-bk-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
			<div class="rtv-wk-modes" role="radiogroup" aria-label={t('How appointments are shared')}>{(['', 'turn', 'all'] as const).map((m) => <button type="button" role="radio" key={m} aria-checked={mode === m} onClick={() => setMode(m)}>
				<b>{modeName(m)}</b><small>{m === '' ? t('Appointments are yours, as before.') : m === 'turn' ? t('One of you takes each: whoever has the fewest.') : t('Everybody sits in. Offered only when all are free.')}</small>
			</button>)}</div>
			{mode !== '' && <>
				<ul class="rtv-wk-members">
					<li><span><b>{t('You')}</b></span>{share(own ?? { uid: me(), name: t('You'), state: 'yes', weight: 1 })}</li>
					{others.map((m) => <li key={m.uid}><span><b>{m.name}</b><small>{m.state === 'yes' ? t('Takes part') : t('Not answered yet')}</small></span>{share(m)}<button type="button" class="rtv-ib" aria-label={t('Remove {name}', { name: m.name })} onClick={() => setList(list.filter((x) => x.uid !== m.uid))}><Icon name="x" /></button></li>)}
				</ul>
				{others.length < 7 && <label class="f"><span>{t('Ask a colleague')}</span><input value={q} placeholder={t('Search by name')} autocomplete="off" onInput={(e) => setQ(e.currentTarget.value)} /></label>}
				{found.filter((p) => !list.some((m) => m.uid === p.id)).length > 0 && <ul class="rtv-wk-found">{found.filter((p) => !list.some((m) => m.uid === p.id)).map((p) => <li key={p.id}><button type="button" class="rtv-btn s" onClick={() => { setList([...list, { uid: p.id, name: p.name, state: 'asked', weight: 1 }]); setQ('') }}><Icon name="plus" />{p.name}</button></li>)}</ul>}
				<p class="hint">{t('Colleagues are asked first and count once they accept. Only whether they are free is checked, never what is in their calendar. Appointments already booked stay where they are.')}</p>
			</>}
			<footer><button type="button" class="rtv-btn" onClick={close}>{t('Back')}</button><button class="rtv-btn go" disabled={busy}>{t('Save')}</button></footer>
		</form>
	</Modal>
}

const me = () => document.querySelector('head')?.getAttribute('data-user') ?? ''

/* ---------- one's own shift ---------- */

export function ShiftModal({ type, close, done }: { type: Shift, close: () => void, done: () => void }) {
	const [own, setOwn] = useState(type.shift !== null), [hours, setHours] = useState<Hours>(() => Object.fromEntries(DAYS.map((d) => [d, (type.shift ?? type.hours)[d] ?? []])))
	const [each, setEach] = useState(() => !shared(hours)), [busy, setBusy] = useState(false)
	const save = async () => {
		if (own && DAYS.some((d) => hours[d].some(([a, b]) => !a || !b || a >= b))) return toast(t('The end of the hours must be after their beginning.'))
		setBusy(true)
		if (await tried(() => call('PUT', `/pages/${type.id}/shift`, { hours: own ? hours : null }))) { done(); close() } else setBusy(false)
	}
	return <Modal title={t('My shift in “{title}”', { title: type.title })} onClose={close}>
		<form class="rtv-bk-form" onSubmit={(e) => { e.preventDefault(); void save() }}>
			<Switch on={own} set={setOwn} label={t('Only at certain times')} hint={t('Otherwise you take all open hours of this appointment type.')} />
			{own && <HoursField hours={hours} set={setHours} each={each} setEach={setEach} />}
			<p class="hint">{t('Times in {zone}', { zone: type.zone.replace(/_/g, ' ') })}. {t('Only times inside the open hours of the type count.')}</p>
			<footer><button type="button" class="rtv-btn" onClick={close}>{t('Back')}</button><button class="rtv-btn go" disabled={busy}>{t('Save')}</button></footer>
		</form>
	</Modal>
}

/* ---------- asked, and taking part ---------- */

export function Invites({ list, done }: { list: Invite[], done: () => void }) {
	const [busy, setBusy] = useState(0)
	const answer = async (id: number, a: 'yes' | 'no') => { setBusy(id); await tried(() => call('POST', `/pages/${id}/seat`, { answer: a })); setBusy(0); done() }
	return <>{list.map((x) => <section class="rtv-wk-invite" key={x.id}>
		<div><b>{t('{name} asks you to take appointments: {title}', { name: x.owner, title: x.title })}</b>
			<p>{x.mode === 'all' ? t('A time is offered only when all of you are free. You sit in every one of these appointments.') : t('Appointments go to whoever has the fewest. Those that go to you are yours to look after.')} {t('Your calendar is only asked whether you are free. Your name may appear on the booking pages.')}</p></div>
		<div class="acts"><button class="rtv-btn go" disabled={busy === x.id} onClick={() => void answer(x.id, 'yes')}>{t('Accept')}</button><button class="rtv-btn" disabled={busy === x.id} onClick={() => void answer(x.id, 'no')}>{t('Decline')}</button></div>
	</section>)}</>
}

export function Shared({ list, shift, done }: { list: Invite[], shift: (x: Invite) => void, done: () => void }) {
	const [sure, setSure] = useState(0)
	const leave = async (id: number) => { if (sure !== id) return setSure(id); await tried(() => call('POST', `/pages/${id}/seat`, { answer: 'leave' })); setSure(0); done() }
	if (!list.length) return null
	return <section>
		<h3>{t('You take part in')}</h3>
		<ul class="rtv-bk-types">{list.map((x) => <li key={x.id} style={{ '--k': x.accent }}>
			<div class="top"><div><b>{x.title}</b><small>{t('of {name}', { name: x.owner })} · {modeName(x.mode)} · {t('{n} min', { n: x.mins })}</small></div></div>
			<div class="acts"><button class="rtv-btn s" onClick={() => shift(x)}><Icon name="cal" />{t('My shift')}</button><button class="rtv-btn s bad" onClick={() => void leave(x.id)}>{sure === x.id ? t('Really leave?') : t('Leave')}</button></div>
		</li>)}</ul>
	</section>
}
