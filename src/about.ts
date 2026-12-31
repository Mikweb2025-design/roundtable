import { t, token, url } from './nc'

/**
 * Runs inside the Files app. A document can be laid on a round table from its menu, and what was decided about it stands
 * next to it afterwards. Nextcloud 32 has another way to add both than 33 and later; the two lie at the end of this file.
 */
interface Person { id: string, name: string, group?: boolean }
interface Talk { id: number, name: string, at: number, off: boolean, decisions: { id: number, text: string, by: string, at: number, seal: string[] }[], tasks: { id: number, text: string, who: string, due: string }[], done: number, member: boolean, may: boolean, shown: boolean, token?: string, live?: boolean }
interface Doc { id: number, name: string, share: boolean }

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M12 6.500a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11Zm0 2a3.500 3.500 0 1 1 0 7 3.500 3.500 0 0 1 0-7Z"/><circle cx="12" cy="2.900" r="1.900"/><circle cx="12" cy="21.100" r="1.900"/><circle cx="4.100" cy="7.400" r="1.900"/><circle cx="19.900" cy="7.400" r="1.900"/><circle cx="4.100" cy="16.600" r="1.900"/><circle cx="19.900" cy="16.600" r="1.900"/></svg>'

class Failed extends Error { constructor(public key: string) { super(key) } }
const ask = <T>(method: string, path: string, body?: object): Promise<T> => fetch(url('/api' + path), { method, headers: { 'Content-Type': 'application/json', requesttoken: token(), Accept: 'application/json' }, body: body && JSON.stringify(body) })
	.then(async (r) => { const j = await r.json().catch(() => null); if (!r.ok) throw new Failed(j?.error ?? ''); return j })
const why = (e: unknown) => ({ file_gone: t('This file can not be opened any more. It may have been moved or deleted.'), bad_time: t('This time is already over.'), moderators_only: t('Only moderators can do that.') } as Record<string, string>)[(e as Failed).key] ?? t('That did not work. Try again.')

/** Everything a person or a file is called goes in as text, never as HTML. */
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '', more: Record<string, unknown> = {}) {
	const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text
	return Object.assign(e, more)
}
const lang = () => document.documentElement.dataset.locale?.replace('_', '-') || document.documentElement.lang || 'en'
const day = (s: number) => new Intl.DateTimeFormat(lang(), { day: 'numeric', month: 'long', ...(new Date(s * 1000).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) }).format(s * 1000)
const due = (d: string) => { const x = Date.parse(d + 'T12:00'); return isNaN(x) ? d : t('by {day}', { day: day(x / 1000) }) }
const letters = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]).join('').toUpperCase()
const room = (tk: string, call = false) => url('/r/' + tk) + (call ? '#call' : '')

/* ---- The window: who sits at the table, and when ---- */

function plan(doc: Doc) {
	const back = document.activeElement as HTMLElement | null, box = el('dialog', 'rta-plan'), form = el('form'), picked = new Map<string, Person>(), known = new Map<string, Person>()
	box.setAttribute('aria-labelledby', 'rta-h')
	const table = el('div', 'rta-table'), sheet = el('div', 'rta-sheet'), seats = el('div', 'rta-seats'); table.setAttribute('aria-hidden', 'true')
	sheet.append(el('i'), el('i'), el('i'), el('b', '', (doc.name.includes('.') ? doc.name.split('.').pop()! : '').slice(0, 4).toUpperCase())); table.append(seats, sheet)
	const x = el('button', 'rta-x', '×', { type: 'button' }); x.setAttribute('aria-label', t('Close'))
	const chips = el('div', 'rta-chips'), hint = el('p', 'rta-hint'), find = el('input', '', '', { type: 'search', placeholder: t('Add somebody'), autocomplete: 'off' }), list = el('div', 'rta-found'), bad = el('p', 'rta-bad'), before = el('div', 'rta-before')
	chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', t('Who')); find.setAttribute('aria-label', t('Add somebody')); bad.setAttribute('role', 'alert')
	const now = el('button', '', t('Now'), { type: 'button' }), later = el('button', '', t('Later'), { type: 'button' }), at = el('input', '', '', { type: 'datetime-local' }), long = el('select'), when = el('div', 'rta-when'), go = el('button', 'rta-go', '', { type: 'submit' })
	at.setAttribute('aria-label', t('When')); long.setAttribute('aria-label', t('How long'))
	for (const m of [15, 30, 45, 60, 90]) long.append(el('option', '', t('{n} min', { n: m }), { value: String(m), selected: m === 30 }))
	const soon = new Date(Math.ceil((Date.now() + 3600e3) / 1800e3) * 1800e3); at.value = new Date(+soon - soon.getTimezoneOffset() * 60e3).toISOString().slice(0, 16)
	let planned = false, busy = false
	const time = (v: boolean) => { planned = v; now.setAttribute('aria-pressed', String(!v)); later.setAttribute('aria-pressed', String(v)); at.hidden = long.hidden = !v; at.required = v; go.textContent = v ? t('Send the invitations') : t('Open the table') }
	now.onclick = () => time(false); later.onclick = () => time(true)

	const draw = () => {
		// Me at the bottom, everybody else around the table; a group takes one chair.
		const all = [...picked.values()].slice(0, 11), n = all.length + 1
		seats.replaceChildren(...[null, ...all].map((p, i) => { const s = el('span', p ? '' : 'me', p ? letters(p.name) : ''); s.style.setProperty('--a', `${90 + 360 * i / n}deg`); if (p?.group) s.classList.add('group'); return s }))
		const had = (document.activeElement as HTMLElement | null)?.dataset.id
		chips.replaceChildren(...[...known.values()].map((p) => {
			const b = el('button', 'rta-chip', p.name, { type: 'button' }); b.dataset.id = p.id; b.setAttribute('aria-pressed', String(picked.has(p.id)))
			b.onclick = () => { if (!picked.delete(p.id)) picked.set(p.id, p); draw() }
			return b
		}))
		if (had) [...chips.children].find((b) => (b as HTMLElement).dataset.id === had && (b as HTMLElement).focus())
		hint.textContent = picked.size ? t('Everybody at the table can read this document.') : t('Nobody is invited yet. You can also do that at the table.')
	}
	let run = 0, wait = 0
	const clear = () => { run++; clearTimeout(wait); list.replaceChildren() }
	find.oninput = () => {
		clear(); const q = find.value.trim(), mine = run
		if (q) wait = window.setTimeout(() => ask<Person[]>('GET', '/people?q=' + encodeURIComponent(q)).then((l) => {
			if (mine !== run) return
			const free = l.filter((p) => !picked.has(p.id)).slice(0, 6)
			list.replaceChildren(...(free.length ? free.map((p) => el('button', '', p.name, { type: 'button', onclick: () => { known.set(p.id, p); picked.set(p.id, p); find.value = ''; clear(); draw(); find.focus() } })) : [el('small', '', t('Nobody found'))]))
		}).catch(() => {}), 250)
	}
	find.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); (list.querySelector('button') as HTMLElement | null)?.click() } }

	const close = () => { clear(); box.close() }
	x.onclick = close; box.onclose = () => { box.remove(); back?.focus?.() }
	// Only a press that also began outside closes it, not text that was marked beyond the edge.
	let out = false; box.onpointerdown = (e) => { out = e.target === box }; box.onclick = (e) => { if (e.target === box && out && !busy) close() }
	box.addEventListener('cancel', (e) => { if (busy) e.preventDefault() })
	// The Files app listens to the keyboard as well.
	box.onkeydown = (e) => e.stopPropagation()
	form.onsubmit = async (e) => {
		e.preventDefault(); if (busy) return
		const start = planned ? Math.floor(+new Date(at.value) / 1000) : 0
		if (planned && !(start * 1000 > Date.now() - 300e3)) { bad.textContent = t('This time is already over.'); return }
		busy = true; go.disabled = true; bad.textContent = ''; box.classList.add('busy')
		try {
			const r = await ask<{ token: string }>('POST', '/about/' + doc.id, { members: [...picked.keys()], start, minutes: Number(long.value) })
			if (!planned) { location.assign(room(r.token, true)); return }
			const a = el('a', 'rta-go', t('Look at the room'), { href: room(r.token) }), ok = el('div', 'rta-done')
			ok.append(el('h2', '', t('It is planned')), el('p', '', new Intl.DateTimeFormat(lang(), { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(start * 1000)), a)
			ok.setAttribute('role', 'status'); form.replaceChildren(x, table, ok); a.focus(); box.classList.remove('busy'); busy = false; tabs.forEach((x) => x.load())
		} catch (e) { busy = false; go.disabled = false; box.classList.remove('busy'); bad.textContent = why(e) }
	}
	const seg = el('div', 'rta-seg'); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', t('When')); seg.append(now, later); when.append(seg, at, long)
	const head = el('h2', '', t('Talk about it at the table'), { id: 'rta-h' }), name = el('p', 'rta-name', doc.name); name.dir = 'auto'
	form.append(x, table, head, name, before, chips, find, list, hint, when, bad, go); box.append(form); time(false); draw()
	document.body.append(box); box.showModal(); go.focus()

	// Those who have the document already are proposed. With many of them one picks instead of taking somebody out.
	ask<Person[]>('GET', `/about/${doc.id}/people`).then((l) => { for (const p of l) { if (known.has(p.id)) continue; known.set(p.id, p); if (l.length <= 8) picked.set(p.id, p) } draw() }).catch((e) => { if ((e as Failed).key === 'file_gone') { bad.textContent = why(e); go.disabled = true } })
	view(doc.id).then((l) => {
		const old = l.find((r) => r.token && !r.off); if (!old) return
		before.append(el('span', '', t('There is a table for this already.')), el('a', '', t('Go on there'), { href: room(old.token!) }))
	}).catch(() => {})
}
const view = (id: number) => ask<{ talks: Talk[] }>('GET', '/about/' + id).then((r) => r.talks)

/* ---- The tab: what came out ---- */

const tabs = new Set<Tab>()
class Tab {
	private run = 0
	constructor(private at: HTMLElement, private doc: Doc) { at.classList.add('rta-tab'); tabs.add(this); this.load(true) }
	stop() { this.run++; tabs.delete(this) }
	set(doc: Doc) { if (doc.id !== this.doc.id) { this.doc = doc; this.load(true) } else this.doc = doc }
	load(fresh = false) {
		const mine = ++this.run
		if (fresh) { const w = el('p', 'rta-wait'); w.setAttribute('aria-label', t('Loading')); w.append(el('i'), el('i'), el('i')); this.at.replaceChildren(w) }
		view(this.doc.id).then((l) => { if (mine === this.run) this.draw(l) }).catch((e) => { if (mine === this.run && fresh) this.at.replaceChildren(el('p', 'rta-bad', why(e))) })
	}
	private draw(l: Talk[]) {
		const start = el('button', 'rta-go', t('Talk about it at the table'), { type: 'button', onclick: () => plan(this.doc) })
		if (!l.length) {
			const none = el('div', 'rta-none'); none.innerHTML = ICON
			none.append(el('b', '', t('Nothing has been decided here yet')), el('p', '', t('Talk about this document at a round table. What you decide will stand here, next to it.')))
			this.at.replaceChildren(none, ...(this.doc.share ? [start] : []))
			return
		}
		this.at.replaceChildren(...l.map((r) => this.card(r)), ...(this.doc.share ? [start] : []))
	}
	private card(r: Talk) {
		const c = el('section', 'rta-talk' + (r.live ? ' live' : '') + (r.off ? ' off' : '')), h = el('h3', '', r.name); h.dir = 'auto'
		c.append(h, el('p', 'rta-day', [day(r.at), r.live ? t('They are talking now') : '', r.off ? t('Called off') : ''].filter(Boolean).join(' · ')))
		if (r.decisions.length) {
			const ul = el('ul', 'rta-decided'); ul.setAttribute('aria-label', t('Decisions'))
			for (const d of r.decisions) { const li = el('li', d.seal.length ? 'sealed' : ''), p = el('p', '', d.text); p.dir = 'auto'; li.append(p, el('small', '', d.by + ' · ' + day(d.at) + (d.seal.length ? ' · ' + t('sealed by {names}', { names: d.seal.join(', ') }) : ''))); ul.append(li) }
			c.append(ul)
		}
		if (r.tasks.length) {
			c.append(el('h4', '', t('Still to do'))); const ul = el('ul', 'rta-tasks')
			for (const d of r.tasks) { const li = el('li'), p = el('p', '', d.text), who = [d.who, d.due && due(d.due)].filter(Boolean).join(' · '); p.dir = 'auto'; li.append(p); if (who) li.append(el('small', '', who)); ul.append(li) }
			c.append(ul)
		}
		if (r.done) c.append(el('p', 'rta-day', t('Done already: {n}', { n: r.done })))
		if (!r.decisions.length && !r.tasks.length && !r.done) c.append(el('p', 'rta-empty', t('Nothing has been decided here yet')))
		if (r.token) c.append(el('a', 'rta-in', r.live ? t('Join') : t('Go to the table'), { href: room(r.token, r.live) }))
		if (r.may) {
			const l = el('label', 'rta-show'), b = el('input', '', '', { type: 'checkbox', checked: r.shown }), s = el('span', '', t('Everybody who can open this file may read this'))
			s.append(el('small', '', t('Title, decisions and tasks. Never the conversation.')))
			b.onchange = () => { b.disabled = true; ask('PUT', `/about/${this.doc.id}/${r.token}`, { on: b.checked }).then(() => { r.shown = b.checked }).catch(() => { b.checked = r.shown }).finally(() => { b.disabled = false }) }
			l.append(b, s); c.append(l)
		} else if (!r.member) c.append(el('p', 'rta-day', t('Shown to you by those who were at the table.')))
		else c.append(el('p', 'rta-day', r.shown ? t('Everybody who can open this file may read this') : t('Only those at the table see this.')))
		return c
	}
}

/* ---- How it gets into the Files app ---- */

const SHARE = 16, NAME = 'roundtable-about', TAG = 'roundtable-about-tab'
/** A file as the Files app has it, whichever version that is. Folders and what lies in the bin are nothing to talk about. */
function docOf(n: any): Doc | null {
	const id = Number(n?.fileid ?? n?.id)
	if (!n || !(id > 0) || (n.type ?? '') === 'folder' || (n.type ?? '') === 'dir' || n.mimetype === 'httpd/unix-directory' || n.mime === 'httpd/unix-directory') return null
	return { id, name: String(n.displayname || n.basename || n.name || ''), share: (Number(n.permissions) & SHARE) > 0 }
}
const one = (l: any[], v: any) => l.length === 1 && v?.id !== 'trashbin' && !!docOf(l[0])?.share
const run = async (n: any) => { const d = docOf(n); if (d) plan(d); return null }
const base = { id: NAME, order: 22, iconSvgInline: () => ICON, displayName: () => t('Talk about it at the table') }
const W = window as any

// Nextcloud 32: a list of its own on the page, and tabs that are given a place to draw in.
const old = (l: any[] = W._nc_fileactions ??= []) => { if (!l.some((a) => a.id === NAME)) l.push({ ...base, enabled: (n: any[], v: any) => one(n, v), exec: (n: any) => run(n) }) }
const oldTab = () => {
	const S = W.OCA?.Files?.Sidebar; if (!S?.Tab) return
	let tab: Tab | null = null
	S.registerTab(new S.Tab({ id: NAME, name: t('Round Table'), iconSvg: ICON, enabled: (f: any) => !!docOf(f), mount: (at: HTMLElement, f: any) => { tab?.stop(); const d = docOf(f); if (d) tab = new Tab(at.appendChild(el('div')), d) }, update: (f: any) => { const d = docOf(f); if (d) tab?.set(d) }, destroy: () => { tab?.stop(); tab = null }, setIsActive: (on: boolean) => { if (on) tab?.load() } }))
}

// Nextcloud 33 and later: shared lists with a number, and tabs that are elements of their own.
class TabElement extends HTMLElement {
	private tab: Tab | null = null; private n: any = null; private on = false
	get node() { return this.n } set node(n: any) { this.n = n; this.draw() }
	get active() { return this.on } set active(v: boolean) { const came = v && !this.on; this.on = v; if (this.tab) { if (came) this.tab.load() } else this.draw() }
	connectedCallback() { this.draw() }
	disconnectedCallback() { this.tab?.stop(); this.tab = null; this.replaceChildren() }
	private draw() { const d = docOf(this.n); if (!this.isConnected || !this.on || !d) return; if (this.tab) this.tab.set(d); else this.tab = new Tab(this.appendChild(el('div')), d) }
}
const fresh = () => {
	const s = (W._nc_files_scope ??= {}).v4_0 ??= {}, action = { ...base, enabled: (c: any) => one(c.nodes, c.view), exec: (c: any) => run(c.nodes[0]) }
	s.fileActions ??= new Map(); s.filesSidebarTabs ??= new Map()
	if (!s.fileActions.has(NAME)) { s.fileActions.set(NAME, action); s.registry?.dispatchEvent(new CustomEvent('register:action', { detail: action })) }
	s.filesSidebarTabs.set(NAME, { id: NAME, displayName: t('Round Table'), iconSvgInline: ICON, order: 45, tagName: TAG, enabled: (c: any) => !!docOf(c.node), onInit: async () => { if (!customElements.get(TAG)) customElements.define(TAG, TabElement) } })
}
old(); fresh()
if (document.readyState === 'loading') addEventListener('DOMContentLoaded', oldTab); else oldTab()
