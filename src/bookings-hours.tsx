// SPDX-License-Identifier: AGPL-3.0-or-later
// Weekly hours, as they are set for a kind of appointment and for one's own shift in it.
import { useState } from 'preact/hooks'
import { locale, t } from './nc'
import { Icon, Switch } from './ui'

export type Range = [string, string]
export type Hours = Record<string, Range[]>
export const DAYS = ['1', '2', '3', '4', '5', '6', '7']
// 1 January 2024 was a Monday.
export const weekday = (d: string, long = false) => new Intl.DateTimeFormat(locale(), { weekday: long ? 'long' : 'short', timeZone: 'UTC' }).format(Date.UTC(2024, 0, +d))

/** The days and the one time range they share; null as soon as they differ. */
export const shared = (h: Hours) => {
	const used = DAYS.filter((d) => h[d]?.length), one = JSON.stringify(h[used[0]] ?? [])
	return used.every((d) => h[d].length === 1 && JSON.stringify(h[d]) === one) ? { days: used, range: (h[used[0]]?.[0] ?? ['09:00', '17:00']) as Range } : null
}

export function HoursField({ hours, set, each, setEach }: { hours: Hours, set: (h: Hours) => void, each: boolean, setEach: (v: boolean) => void }) {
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
