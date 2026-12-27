import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { Emoji } from './emoji'
import { still, surface } from './gl'
import { day, t, time } from './nc'
import { call as api } from './room'
import type { Presence } from './types'
import { Icon, Modal, attempt, toast } from './ui'

interface Kept { icon: string, text: string, for: string }
interface Mine extends Presence { can: boolean, kept: Kept[], offers: Kept[] }

/** Cloth, light and shade: the banner is drawn flat first and then hung into the wind. */
const CLOTH = `#version 300 es
precision highp float;
uniform vec3 res; uniform float time; uniform sampler2D cloth; uniform float gust;
out vec4 o;
float wave(vec2 p) {
	float loose = smoothstep(0., .9, p.y);
	return loose * (sin(p.x * 5.2 + p.y * 3.4 - time * 1.7) * .5 + sin(p.x * 9.6 - p.y * 2.2 + time * 1.15) * .22 + sin(p.y * 7. - time * 2.3 + p.x * 2.) * .28) * (.6 + gust)
		+ (1. - loose * .6) * sin(p.x * 23.) * .10;
}
void main() {
	vec2 p = gl_FragCoord.xy / (res.xy * res.z); p.y = 1. - p.y;
	float a = res.x / res.y, e = .004; vec2 q = vec2(p.x * a, p.y);
	float h = wave(q); vec2 d = vec2(wave(q + vec2(e, 0.)) - h, wave(q + vec2(0., e)) - h) / e;
	vec2 at = p + vec2(d.x * .0045 / a, h * .012 * smoothstep(0., .5, p.y));
	vec4 c = texture(cloth, at);
	vec4 far = texture(cloth, at - vec2(.010 / a, .022)); // its shadow on the wall
	vec3 N = normalize(vec3(-d * .13, 1.)), L = normalize(vec3(-.45, -.6, .9)), H = normalize(L + vec3(0., 0., 1.));
	float lit = .42 + .72 * max(dot(N, L), 0.) , sheen = pow(max(dot(N, H), 0.), 26.);
	float gold = smoothstep(.12, .34, (c.r - c.b) * step(.45, c.r));
	vec3 col = c.rgb * lit + c.a * sheen * mix(vec3(.10), vec3(.55, .42, .18), gold);
	col += c.a * vec3(1., .80, .48) * .10 * smoothstep(.75, .0, length(p - vec2(.3, .1)));
	float shade = far.a * (1. - c.a) * .34;
	o = vec4(col, max(c.a, shade));
}`
const DYES = [['#8c1f30', '#5a0f20'], ['#4a3fa8', '#262063'], ['#117a80', '#08434d'], ['#b03d66', '#5e1c3e'], ['#2c67b8', '#163564'], ['#84409e', '#411f5c'], ['#2f7d55', '#143f2c']]

/** The flat cloth: damask, gold braid, a swallow tail, and what somebody wants to say. */
function sew(c: HTMLCanvasElement, hue: number, icon: string, text: string) {
	const W = c.width = 1120, H = c.height = 660, g = c.getContext('2d')!, [light, dark] = DYES[hue] ?? DYES[0]
	const cut = (i: number) => { g.beginPath(); g.moveTo(30 + i, 28 + i * .4); g.lineTo(W - 30 - i, 28 + i * .4); g.lineTo(W - 30 - i, H - 30 - i * 1.5); g.lineTo(W / 2, H - 150 - i * 1.02); g.lineTo(30 + i, H - 30 - i * 1.5); g.closePath() }
	g.clearRect(0, 0, W, H); g.save(); cut(0); g.clip()
	const f = g.createLinearGradient(0, 0, 0, H); f.addColorStop(0, light); f.addColorStop(1, dark); g.fillStyle = f; g.fillRect(0, 0, W, H)
	g.strokeStyle = '#ffffff12'; g.lineWidth = 3 // woven into it: lozenges with a small cross
	for (let y = 0; y < H + 70; y += 70) for (let x = (y / 70 % 2) * 40; x < W + 80; x += 80) { g.beginPath(); g.moveTo(x, y - 35); g.lineTo(x + 40, y); g.lineTo(x, y + 35); g.lineTo(x - 40, y); g.closePath(); g.stroke(); g.beginPath(); g.moveTo(x - 8, y); g.lineTo(x + 8, y); g.moveTo(x, y - 8); g.lineTo(x, y + 8); g.stroke() }
	g.restore()
	const gold = g.createLinearGradient(0, 0, W, H); for (const [s, x] of [[0, '#f6d58c'], [.3, '#c08a36'], [.5, '#ffe9b0'], [.75, '#b27b2b'], [1, '#f0c877']] as [number, string][]) gold.addColorStop(s, x)
	g.strokeStyle = gold; g.lineJoin = 'round'; cut(6); g.lineWidth = 14; g.stroke(); cut(27); g.lineWidth = 3.500; g.stroke()
	g.textAlign = 'center'; g.fillStyle = '#fff'
	const font = (px: number) => { g.font = `640 ${px}px Bricolage, ${getComputedStyle(document.body).fontFamily}` }
	if (icon) { g.font = `${text ? 168 : 250}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`; g.textBaseline = 'middle'; g.fillText(icon, W / 2, text ? 178 : 262) }
	if (text) {
		let px = 84, lines: string[] = []
		const room = W - 190, fold = () => { lines = ['']; for (const w of text.split(' ')) { const l = lines[lines.length - 1], n = l ? l + ' ' + w : w; if (g.measureText(n).width <= room || !l) lines[lines.length - 1] = n; else lines.push(w) } }
		const most = icon ? 2 : 3
		for (font(px), fold(); px > 34 && (lines.length > most || lines.some((l) => g.measureText(l).width > room)); font(px -= 4)) fold(); fold()
		g.textBaseline = 'middle'; g.shadowColor = '#0008'; g.shadowBlur = 10; g.shadowOffsetY = 4
		const mid = icon ? 372 : 262; lines.forEach((l, i) => g.fillText(l, W / 2, mid + (i - (lines.length - 1) / 2) * px * 1.13, room)); g.shadowColor = 'transparent'; g.shadowBlur = g.shadowOffsetY = 0
	}
}

function Cloth({ hue, icon, text }: { hue: number, icon: string, text: string }) {
	const cv = useRef<HTMLCanvasElement>(null), flat = useRef<HTMLCanvasElement>(null), fresh = useRef(true), gust = useRef(1), wind = useRef<ReturnType<typeof surface>>(null), [plain, setPlain] = useState(false)
	useLayoutEffect(() => { const go = () => { if (flat.current) { sew(flat.current, hue, icon, text); fresh.current = true; wind.current?.wake() } }; go(); void document.fonts?.load('640 40px Bricolage').then(go, () => {}) }, [hue, icon, text])
	useEffect(() => { gust.current = 1 }, [hue, icon])
	useEffect(() => {
		let tex: WebGLTexture | null = null
		const x = surface(cv.current!, CLOTH, ({ gl, u, dt }) => {
			if (!tex) { tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); fresh.current = true }
			if (fresh.current && flat.current) { fresh.current = false; gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, flat.current); gl.generateMipmap(gl.TEXTURE_2D) }
			gust.current *= Math.exp(-dt * 1.6); gl.uniform1f(u('gust'), still() ? 0 : gust.current)
		}, { fps: 40, scale: () => Math.min(2, devicePixelRatio || 1), lost: () => setPlain(true) })
		wind.current = x; setPlain(!x); return () => x?.stop()
	}, [])
	return <div class="cloth" role="img" aria-label={[icon, text].filter(Boolean).join(' ') || t('An empty banner')}><i class="rod" /><canvas ref={cv} hidden={plain} /><canvas ref={flat} hidden={!plain} /></div>
}

const states = (): [string, string, string][] => [
	['online', t('Online'), t('Shows by itself whether you are there.')], ['away', t('Away'), t('You are not at your desk.')], ['busy', t('Busy'), t('You are there, but have your hands full.')],
	['dnd', t('Do not disturb'), t('Nothing rings and nothing pops up.')], ['invisible', t('Invisible'), t('The others think you are offline.')]]
/** Today, or on which day. */
export const until = (s: number) => (new Date(s * 1000).toDateString() === new Date().toDateString() ? time(s) : day(s))
const end = (f: string) => { if (!f) return 0; const d = new Date(); if (f === 'day' || f === 'week') { if (f === 'week') d.setDate(d.getDate() + (7 - d.getDay()) % 7); d.setHours(23, 59, 0, 0); return Math.max(Math.floor(d.getTime() / 1000), Math.floor(Date.now() / 1000) + 60) } return Math.floor(Date.now() / 1000) + +f }
const local = (s: number) => { const d = new Date(s * 1000); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) }

/** What the others see of me, and for how long. */
export function Banner({ close, done }: { close: () => void, done: (p: Presence) => void }) {
	const [m, setM] = useState<Mine | null>(null), [s, setS] = useState('online'), [icon, setIcon] = useState(''), [text, setText] = useState(''), [hue, setHue] = useState(0), [span, setSpan] = useState(''), [at, setAt] = useState(0), [pop, setPop] = useState(false), [busy, setBusy] = useState(false)
	useEffect(() => { void attempt(async () => { const x = await api<Mine>('GET', '/banner'); setM(x); setS(x.s); setIcon(x.icon); setText(x.text); setHue(x.hue); if (x.till) { setSpan('at'); setAt(x.till) } }).then((ok) => { if (!ok) close() }) }, [])
	const same = (k: Kept) => k.icon === icon && k.text === text.trim(), kept = !!m?.kept.some(same), put = (k: Kept) => { setIcon(k.icon); setText(k.text); setSpan(k.for) }
	const hold = (b: { add?: Kept, drop?: Kept }) => attempt(async () => { const kept = await api<Kept[]>('PUT', '/banner/kept', b); setM((x) => (x ? { ...x, kept } : x)) })
	const fly = (b: { state: string, icon: string, text: string, till: number, hue?: number }) => { setBusy(true); void attempt(async () => { const x = await api<Mine>('PUT', '/banner', { hue, ...b }); done(x); dispatchEvent(new Event('rtv-chats')); close(); toast(b.text || b.icon ? t('Your banner is flying.') : t('Saved.')) }).then(() => setBusy(false)) }
	const spans: [string, string][] = [['', t('No end')], ['1800', t('30 minutes')], ['3600', t('1 hour')], ['14400', t('4 hours')], ['day', t('Today')], ['week', t('This week')]], till = span === 'at' ? at : end(span), over = span === 'at' && at * 1000 <= Date.now()
	const odd = span && span !== 'at' && !spans.some((x) => x[0] === span)
	return <Modal title={t('Your status')} onClose={close}>{!m ? <div class="rtv-wait" /> : !m.can ? <p class="none">{t('The user status is switched off on this server.')}</p> : <form class="rtv-banner" onSubmit={(e) => { e.preventDefault(); if (!over && !busy) fly({ state: s, icon, text: text.trim(), till }) }}>
		<Cloth hue={hue} icon={icon} text={text.trim()} />
		<div class="dyes" role="group" aria-label={t('Colour of the banner')}>{DYES.map((d, i) => <button type="button" key={i} aria-pressed={hue === i} aria-label={t('Colour {n}', { n: i + 1 })} style={{ '--d': d[0], '--e': d[1] } as any} onClick={() => setHue(i)} />)}</div>
		<div class="say"><span class="anchor"><button type="button" class="rtv-ib" aria-label={t('Choose an emoji')} title={t('Choose an emoji')} aria-expanded={pop} onClick={() => setPop(!pop)}>{icon ? <b>{icon}</b> : <Icon name="smile" />}</button>{pop && <Emoji pick={(e) => { setIcon(e); setPop(false) }} close={() => setPop(false)} />}</span>
			<input value={text} maxLength={80} placeholder={t('What are you up to?')} aria-label={t('What are you up to?')} onInput={(e) => setText(e.currentTarget.value)} />
			{(icon || text) && <button type="button" class="rtv-ib" aria-label={kept ? t('No longer keep this one') : t('Keep this one')} title={kept ? t('No longer keep this one') : t('Keep this one')} aria-pressed={kept} onClick={() => hold(kept ? { drop: { icon, text: text.trim(), for: '' } } : { add: { icon, text: text.trim(), for: span === 'at' ? '' : span } })}><Icon name="star" /></button>}
			{(icon || text) && <button type="button" class="rtv-ib" aria-label={t('Empty the banner')} title={t('Empty the banner')} onClick={() => { setIcon(''); setText('') }}><Icon name="x" /></button>}</div>
		<div class="offers">{[...m.kept, ...m.offers.filter((o) => !m.kept.some((k) => k.icon === o.icon && k.text === o.text))].map((k, i) => <button type="button" key={k.icon + k.text} class={i < m.kept.length ? 'own' : ''} aria-pressed={same(k)} onClick={() => put(k)}><i>{k.icon}</i>{k.text}</button>)}</div>
		<fieldset><legend>{t('Are you there?')}</legend><div class="states" role="radiogroup" aria-label={t('Are you there?')}>{states().map(([k, l]) => <button type="button" role="radio" key={k} aria-checked={s === k} onClick={() => setS(k)}><i class={'pres ' + k} />{l}</button>)}</div><small>{states().find((x) => x[0] === s)?.[2]}</small></fieldset>
		<fieldset><legend>{t('For how long?')}</legend><div class="spans">{spans.map(([k, l]) => <button type="button" key={k} aria-pressed={span === k} onClick={() => setSpan(k)}>{l}</button>)}<button type="button" aria-pressed={span === 'at' || !!odd} onClick={() => { setAt(at * 1000 > Date.now() ? at : Math.ceil(Date.now() / 36e5 + 1) * 3600); setSpan('at') }}>{t('Until …')}</button></div>
			{span === 'at' && <input type="datetime-local" value={at ? local(at) : ''} min={local(Date.now() / 1000)} aria-label={t('Until when?')} onInput={(e) => { const v = Date.parse(e.currentTarget.value); setAt(v ? Math.floor(v / 1000) : 0) }} />}
			<small>{over ? t('This moment is over already.') : till ? t('Comes down by itself: {when}', { when: until(till) }) : t('Stays until you change it.')}</small></fieldset>
		<footer>{(m.icon || m.text || m.s !== 'online') && <button type="button" class="rtv-btn" disabled={busy} onClick={() => fly({ state: 'online', icon: '', text: '', till: 0, hue: 0 })}>{t('Take it down')}</button>}<button class="rtv-btn go" disabled={busy || over}>{icon || text.trim() ? t('Raise the banner') : t('Save')}</button></footer>
	</form>}</Modal>
}
