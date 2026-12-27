import { boot } from '../nc'
import type { Message } from '../types'
import { ApiError, call, fetchApi, type RoomConn } from '../room'
import { readable } from './kind'

/** Reads the latest papers of the one who sits here, quietly and one after the other, so that they are found by what stands in them. Only their words go to the server, and only for this account. */
interface Paper { id: number, name: string, at: number, size: number, mime: string }
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const talks = () => !!document.querySelector('.rtv-stage')
// Not on a phone, not where every megabyte counts.
const may = () => !matchMedia('(pointer: coarse)').matches && !(navigator as any).connection?.saveData
let on = true, timer = 0
const go = () => { if (on && navigator.onLine && !document.hidden) void (navigator.locks ? navigator.locks.request('roundtable-finder', { ifAvailable: true }, (l) => (l ? round() : undefined)) : round()).catch(() => {}) }
export const stop = () => { on = false; clearInterval(timer); document.removeEventListener('visibilitychange', go) }

/** Nothing is wrong with the paper itself: the way to it is broken, or this page is older than the app. */
const later = (e: unknown) => (e instanceof ApiError ? ![403, 404].includes(e.status) : e instanceof TypeError && /fetch|network|import|module|load/i.test(e.message))
let last = 0
async function round() {
	if (Date.now() - last < 60000) return
	last = Date.now()
	const { todo } = await call<{ todo: Paper[] }>('GET', '/finder')
	if (!todo.length) return
	const [{ open }, { pieces }] = await Promise.all([import('./open'), import('./find')]), conn = { token: '', fetch: (p: string, stop?: AbortSignal) => fetchApi(p, stop) } as unknown as RoomConn
	for (const p of todo) {
		if (!on || document.hidden) return // another window may go on
		const m = { id: -p.id, body: p.name, meta: { own: p.id, mime: p.mime, size: p.size } } as unknown as Message
		if (talks() && p.size > 1.5e6) continue // the line belongs to the people in the call
		let text = ''
		if (readable(m)) try { const o = await open(conn, m); try { for (const s of await pieces(o, 8)) { text += s.text + '\n'; if (text.length > 60000) break } } finally { o.free() } } catch (e) { if (later(e)) return }
		if (!on) return
		// One that can not be read is not tried again until it changes.
		try { await call('POST', `/finder/${p.id}`, { text: text.slice(0, 60000), at: p.at }) } catch (e) { if (!(e instanceof ApiError) || e.status !== 404) return }
		await wait(talks() ? 6000 : 900)
	}
}
export function learn() {
	stop()
	if (!boot().uid || !may()) return
	on = true; go(); timer = window.setInterval(go, 600000); document.addEventListener('visibilitychange', go)
}
