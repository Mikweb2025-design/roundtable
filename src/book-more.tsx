// SPDX-License-Identifier: AGPL-3.0-or-later
// What a client can do with a booked appointment beyond moving it: questions when booking, bringing files,
// saying they are late, waiting for an earlier time, the host's video and what was agreed.
import { useEffect, useRef, useState } from 'preact/hooks'
import { n, t, url } from './nc'

export type Ask = { q: string, type: 'text' | 'choice' | 'yesno', opts: string[], required: boolean }
export type Deal = { items: { kind: 'decision' | 'task', text: string }[], shared: number, agreed: number } | null
export type More = { uploads: boolean, files: { id: number, name: string, size: number }[], late: number, offer: number, deal: Deal, waits: boolean, wait: boolean, earlier: number, earlierUntil: number, video: boolean }

/** The host's questions in the booking form. `shown` is their wording in the visitor's language. */
export function Asks({ asks, shown, values, set }: { asks: Ask[], shown: string[], values: string[], set: (v: string[]) => void }) {
	const put = (i: number, v: string) => set(asks.map((_, k) => (k === i ? v : values[k] ?? '')))
	return <>{asks.map((a, i) => {
		const q = shown[i] || a.q, label = a.required ? q : t('{question} (optional)', { question: q })
		if (a.type === 'text') return <label class="wide" key={i}><span>{label}</span><textarea name={'ask' + i} rows={2} maxLength={600} value={values[i] ?? ''} onInput={(e) => put(i, (e.target as HTMLTextAreaElement).value)} /></label>
		const opts = a.type === 'yesno' ? [['yes', t('Yes')], ['no', t('No')]] : a.opts.map((o) => [o, o])
		return <fieldset class="bk-ask wide" key={i}><legend>{label}</legend>{opts.map(([v, name]) => <label key={v}><input type="radio" name={'ask' + i} checked={values[i] === v} onChange={() => put(i, v)} /><span>{name}</span></label>)}</fieldset>
	})}</>
}

const size = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

type Props = {
	view: More & { state: string, start: number, end: number, host: { name: string } }, now: number, busy: boolean,
	act: (what: string, body: Record<string, unknown>, done: string) => Promise<void>,
	upload: (file: File) => Promise<void>, film: () => Promise<Blob>, when: (s: number) => string,
}

export function Extras({ view, now, busy, act, upload, film, when }: Props) {
	const live = view.state === 'asked' || view.state === 'booked', before = now < view.start
	const [movie, setMovie] = useState(''), [sending, setSending] = useState(false)
	const pick = useRef<HTMLInputElement>(null)
	useEffect(() => () => { if (movie) URL.revokeObjectURL(movie) }, [movie])
	const take = async (list: FileList | null) => {
		if (!list?.length) return
		setSending(true)
		for (const f of Array.from(list).slice(0, 5 - view.files.length)) await upload(f)
		setSending(false)
		if (pick.current) pick.current.value = ''
	}
	return <>
		{view.earlier > 0 && <section class="bk-box new" role="status">
			<h3>{t('An earlier time is free')}</h3>
			<p><b>{when(view.earlier)}</b><br />{t('It is held for you until {time}.', { time: when(view.earlierUntil) })}</p>
			<div class="bk-acts"><button type="button" class="bk-btn go" disabled={busy} onClick={() => void act('earlier', { take: true }, t('The appointment has been moved.'))}>{t('Take this time')}</button>
				<button type="button" class="bk-btn" disabled={busy} onClick={() => void act('earlier', { take: false }, t('Your appointment stays as it is.'))}>{t('Keep the old time')}</button></div>
		</section>}
		{view.offer > 0 && <section class="bk-box new" role="status">
			<h3>{t('{name} is running late', { name: view.host.name })}</h3>
			<p>{t('A later start is possible: {time}. Nothing changes unless you accept.', { time: when(view.offer) })}</p>
			<div class="bk-acts"><button type="button" class="bk-btn go" disabled={busy} onClick={() => void act('accept', {}, t('The appointment has been moved.'))}>{t('Accept the later time')}</button></div>
		</section>}
		{view.video && live && <section class="bk-box new">
			<h3>{t('{name} recorded a video for you', { name: view.host.name })}</h3>
			{movie ? <video src={movie} controls autoPlay playsInline /> : <button type="button" class="bk-btn" disabled={sending} onClick={() => { setSending(true); void film().then((b) => setMovie(URL.createObjectURL(b))).finally(() => setSending(false)) }}>▶ {sending ? t('One moment …') : t('Watch the video')}</button>}
			{before && <div class="bk-acts"><button type="button" class="bk-btn go" disabled={busy} onClick={() => void act('helped', {}, t('The appointment has been cancelled.'))}>{t('That helps me, cancel the appointment')}</button></div>}
		</section>}
		{view.state === 'booked' && before && now > view.start - 1800 && <section class="bk-box">
			<h3>{view.late ? n('You told your host: %n minute late', 'You told your host: %n minutes late', view.late) : t('Running late?')}</h3>
			<div class="bk-acts">{[5, 10, 15].map((m) => <button type="button" class="bk-btn" aria-pressed={view.late === m} disabled={busy} key={m} onClick={() => void act('late', { minutes: m }, t('Your host has been told.'))}>{t('{min} min', { min: m })}</button>)}</div>
		</section>}
		{view.uploads && <section class="bk-box">
			<h3>{t('Bring something along')}</h3>
			{view.files.length > 0 && <ul class="bk-files">{view.files.map((f) => <li key={f.id}><span>{f.name} <small>{size(f.size)}</small></span><button type="button" class="bk-btn quiet" disabled={busy} onClick={() => void act('unfile', { id: f.id }, t('The file has been removed.'))}>{t('Remove')}</button></li>)}</ul>}
			{view.files.length < 5 && <>
				<input ref={pick} class="bk-sr" type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.heic,.gif,.txt,.md,.csv,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp" onChange={(e) => void take((e.target as HTMLInputElement).files)} />
				<button type="button" class="bk-btn" disabled={sending} onClick={() => pick.current?.click()}>{sending ? t('Sending …') : t('Add a file')}</button>
				<p class="bk-soft">{t('Documents and pictures, up to 10 MB each. Only you and your host see them.')}</p>
			</>}
		</section>}
		{view.waits && <label class="bk-switch"><input type="checkbox" checked={view.wait} disabled={busy} onChange={(e) => void act('wait', { on: (e.target as HTMLInputElement).checked }, (e.target as HTMLInputElement).checked ? t('We will write to you if an earlier time becomes free.') : t('You will not be asked about earlier times.'))} /><span>{t('Tell me if an earlier time becomes free')}</span></label>}
		{view.deal && <section class="bk-box deal">
			<h3>{t('What was agreed')}</h3>
			{(['decision', 'task'] as const).map((k) => { const list = view.deal!.items.filter((i) => i.kind === k); return list.length > 0 && <div key={k}><h4>{k === 'decision' ? t('Decisions') : t('To do')}</h4><ul>{list.map((i, x) => <li key={x}>{i.text}</li>)}</ul></div> })}
			{view.deal.agreed ? <p class="bk-ok">✓ {t('Confirmed by both sides on {day}', { day: when(view.deal.agreed) })}</p>
				: <div class="bk-acts"><button type="button" class="bk-btn go" disabled={busy} onClick={() => void act('agree', { shared: view.deal!.shared }, t('Thank you, it is confirmed.'))}>{t('I agree')}</button></div>}
			<div class="bk-acts"><button type="button" class="bk-btn quiet" onClick={() => window.print()}>{t('Print or save as PDF')}</button></div>
		</section>}
	</>
}

/** Where the host's video comes from: only with the secret of the appointment. */
export const filmOf = (token: string, code: string, csrf: string) => async () => {
	const r = await fetch(url(`/api/booking/${encodeURIComponent(token)}/video`), { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', ...(csrf ? { requesttoken: csrf } : {}) }, body: JSON.stringify({ code }) })
	if (!r.ok) throw new Error('video')
	return r.blob()
}
