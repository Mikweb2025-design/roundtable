import { useEffect, useRef, useState } from 'preact/hooks'
import { still, surface } from './gl'
import { EDGE, HOME, loud, near, NEAR, reach, ring, useNear, type Seat } from './media/near'
import type { Call } from './media/call'
import { asset, t } from './nc'
import type { Session } from './types'
import { Avatar, Icon, useEscape } from './ui'

/** Half of the field, in table sizes: a little floor around the table for those one does not want to hear. */
const HALF = 1.22, VOICES = 6

/** The table itself is a picture (tests/store/voices.py). Every voice throws rings into its lacquer that run to the middle, as high as I hear them. */
const LACQUER = `#version 300 es
precision highp float;
uniform vec3 res; uniform float time; uniform vec4 v[${VOICES}]; uniform vec3 held; uniform float calm; uniform sampler2D wood; uniform float there;
out vec4 o;
void main() {
	vec2 p = (gl_FragCoord.xy / res.z - res.xy * .5) / (res.x * .5) * ${HALF.toFixed(2)}; p.y = -p.y;
	float r = length(p), px = ${(HALF * 2).toFixed(2)} / (res.x * res.z), in_ = smoothstep(.998 + px, .998 - px, r);
	vec3 col = vec3(1., .66, .3) * exp(-max(r - 1., 0.) * 9.) * .10; float al = exp(-max(length(p - vec2(0., .035)) - 1., 0.) * 10.) * .7;
	if (in_ > 0.) {
		vec2 slope = vec2(0.); float glow = 0.;
		for (int i = 0; i < ${VOICES}; i++) {
			if (v[i].z < .01) continue;
			vec2 d = p - v[i].xy; float l = max(length(d), .02), high = v[i].z * v[i].w, wave = l * 44. - time * 9.;
			slope += d / l * cos(wave) * exp(-l * 1.9) * smoothstep(.05, .2, l) * min(high, 1.2);
			// the voice itself, drawn to me as a thread of light
			vec2 way = -v[i].xy; float s = clamp(dot(p - v[i].xy, way) / dot(way, way), 0., 1.), off = length(p - v[i].xy - way * s);
			glow += exp(-off * mix(52., 26., min(1., high))) * (.55 + .45 * sin(s * 26. - time * 11.)) * high * smoothstep(0., .14, s) * smoothstep(1., .82, s);
			glow += exp(-l * 8.) * high * .4;
		}
		slope *= calm;
		vec2 at = (p + slope * .012) / 2.08 + .5; vec3 c = texture(wood, at).rgb * there;
		vec3 N = normalize(vec3(slope * .55, 1.)), H = normalize(normalize(vec3(-.5, -.7, .8)) + vec3(0., 0., 1.));
		float lift = dot(slope, vec2(-.58, -.81));
		c *= 1. + lift * .8; c += vec3(1., .82, .56) * (pow(max(dot(N, H), 0.), 60.) - pow(H.z, 60.)) * .55;
		c += c * vec3(1., .74, .36) * glow * 2.4 + vec3(1., .66, .24) * glow * .34;
		c += vec3(1., .72, .30) * (smoothstep(.013, .004, abs(r - ${HOME.toFixed(3)})) * .30 + exp(-abs(r - ${HOME.toFixed(3)}) * 60.) * .07); // here everybody sounds as they are
		if (held.z > 0.) c += vec3(1., .84, .5) * smoothstep(.011, 0., abs(r - length(held.xy))) * .5 * held.z;
		col = mix(col, max(c, 0.), in_); al = max(al, in_ * there);
	}
	o = vec4(col, al);
}`

const percent = (g: number) => Math.round(g * 20) * 5

/** Who sits close to me? Everybody arranges the voices for their own ears. */
export function Near({ all, call, close }: { all: Session[], call: Call, close: () => void }) {
	useNear(); useEscape(true, close)
	const seen = new Set<string>(), who = all.filter((s) => s.sid !== call.conn.sid && !seen.has(s.actor) && seen.add(s.actor)).slice(0, 40)
	const brush = useRef<ReturnType<typeof surface>>(null), field = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null), [held, hold] = useState(''), [flat, setFlat] = useState(false), grip = useRef({ x: 0, y: 0, who: '', px: 0, py: 0, moved: false })
	const at = (s: Session, i: number): Seat => near.seat(s.actor) ?? ring(i, who.length)
	const now = useRef({ who, at, held }); now.current = { who, at, held }
	useEffect(() => { near.setOpen(true); return () => near.setOpen(false) }, [])
	useEffect(() => { field.current?.querySelector<HTMLElement>('[role=slider]')?.focus({ preventScroll: true }) }, [])
	useEffect(() => {
		const soft = new Map<string, number>(), v = new Float32Array(VOICES * 4); let lit = 0
		let tex: WebGLTexture | null = null, there = 0; const pic = new Image(); pic.onload = () => x?.wake(); pic.onerror = () => { x?.stop(); setFlat(true) }; pic.src = asset('img/voices.webp')
		const x = surface(cv.current!, LACQUER, ({ gl, u, dt }) => {
			if (!tex && pic.complete && pic.naturalWidth) {
				tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, pic); gl.generateMipmap(gl.TEXTURE_2D)
				gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
			}
			if (tex) there = still() ? 1 : Math.min(1, there + dt * 5); gl.uniform1f(u('there'), there)
			const { who, at, held } = now.current, list = who.map((s, i) => {
				const p = at(s, i), want = s.mic === false ? 0 : call.levels.get(s.sid) ?? 0, was = soft.get(s.sid) ?? 0, l = was + (want - was) * Math.min(1, dt * (want > was ? 14 : 4)); soft.set(s.sid, l)
				return [p.x, p.y, l < 0.04 ? 0 : l, Math.min(1.5, near.of(s.actor).gain)]
			}).sort((a, b) => b[2] * b[3] - a[2] * a[3])
			v.fill(0); list.slice(0, VOICES).forEach((l, i) => v.set(l, i * 4)); gl.uniform4fv(u('v'), v)
			const h = who.findIndex((s) => s.actor === held), p = h < 0 ? null : at(who[h], h); lit += ((p ? 1 : 0) - lit) * Math.min(1, dt * 9)
			gl.uniform3f(u('held'), p?.x ?? 0, p?.y ?? 0, p ? Math.max(0.2, lit) : 0); gl.uniform1f(u('calm'), still() ? 0 : 1)
		}, { fps: () => ((tex && there < 1) || now.current.held || [...soft.values()].some((l) => l > 0.03) || [...call.levels].some(([sid, l]) => sid !== call.conn.sid && l > 0.05) ? 45 : 12), scale: () => Math.min(1.5, devicePixelRatio || 1), lost: () => setFlat(true) })
		brush.current = x; setFlat(!x); return () => x?.stop()
	}, [])
	useEffect(() => { brush.current?.wake() })
	const gone = !!held && !who.some((s) => s.actor === held); useEffect(() => { if (gone) drop() }, [gone])
	const spot = (e: PointerEvent): Seat => { const b = field.current!.getBoundingClientRect(); return { x: ((e.clientX - b.left) / b.width * 2 - 1) * HALF - grip.current.x, y: ((e.clientY - b.top) / b.height * 2 - 1) * HALF - grip.current.y } }
	const down = (e: PointerEvent, s: Session, i: number) => { if (e.button) return; const p = at(s, i); grip.current = { x: 0, y: 0, who: '', px: e.clientX, py: e.clientY, moved: false }; const m = spot(e); Object.assign(grip.current, { x: m.x - p.x, y: m.y - p.y, who: s.actor }); try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId) } catch { /* a synthetic pointer */ } hold(s.actor) }
	const move = (e: PointerEvent, s: Session) => { const g = grip.current; if (g.who !== s.actor) return; if (!e.buttons) return drop(); if (!g.moved && Math.hypot(e.clientX - g.px, e.clientY - g.py) < 4) return; g.moved = true; near.put(s.actor, spot(e)) }
	const drop = () => { grip.current.who = ''; hold('') }
	const key = (e: KeyboardEvent, s: Session, i: number) => {
		const p = at(s, i), d = Math.hypot(p.x, p.y), a = Math.atan2(p.x, -p.y), g = loud(d), k = e.key
		const to = (g2: number, a2 = a) => { const r = reach(g2); near.put(s.actor, { x: Math.sin(a2) * r, y: -Math.cos(a2) * r }) }
		if (k === 'ArrowUp') to(g <= 0 ? 0.1 : g * 1.2); else if (k === 'ArrowDown') to(g <= 0.105 ? 0 : Math.max(0.1, g / 1.2))
		else if (k === 'ArrowLeft') to(g, a - 0.16); else if (k === 'ArrowRight') to(g, a + 0.16); else if (k === 'Home' || k === 'Backspace' || k === 'Delete') near.put(s.actor, null); else return
		e.preventDefault(); e.stopPropagation()
	}
	const size = who.length > 16 ? 36 : who.length > 9 ? 44 : 54, ids = who.map((s) => s.actor), moved = who.some((s) => near.seat(s.actor))
	return <section class="rtv-near" role="dialog" aria-label={t('Voices around you')}>
		<button class="rtv-ib x" aria-label={t('Close')} onClick={close}><Icon name="x" /></button>
		<h3>{t('Voices around you')}</h3><p>{t('Pull somebody closer and you hear them louder, push them away and they get quieter. Only you hear it that way.')}</p>
		<div class={'field' + (flat ? ' flat' : '') + (held ? ' holds' : '')} ref={field}>
			<canvas ref={cv} aria-hidden="true" />
			<span class="me" aria-hidden="true"><Icon name="ear" /><b>{t('You')}</b></span>
			{who.map((s, i) => {
				const p = at(s, i), v = near.of(s.actor), own = !!near.seat(s.actor), off = v.own === 0, lr = p.x < -0.12 ? t('from the left') : p.x > 0.12 ? t('from the right') : t('from the front')
				return <div key={s.actor} class={'who' + (held === s.actor ? ' held' : '') + (off ? ' off' : '') + (own ? ' own' : '')} data-voice={s.sid} data-actor={s.actor} style={{ left: `${(p.x / HALF + 1) * 50}%`, top: `${(p.y / HALF + 1) * 50}%`, '--size': size + 'px' } as any}
					role="slider" tabIndex={0} aria-label={s.name} aria-orientation="vertical" aria-valuemin={0} aria-valuemax={250} aria-valuenow={percent(v.own)} aria-valuetext={off ? t('You do not hear {name}', { name: s.name }) : !own ? t('as usual') : `${percent(v.own)} %, ${lr}`}
					onPointerDown={(e) => down(e, s, i)} onPointerMove={(e) => move(e, s)} onPointerUp={drop} onPointerCancel={drop} onLostPointerCapture={drop} onDblClick={() => near.put(s.actor, null)} onDragStart={(e) => e.preventDefault()} onKeyDown={(e) => key(e, s, i)}>
					<i class="face"><Avatar id={s.actor} name={s.name} size={size} />{off && <Icon name="ear" off />}</i><span>{s.name}{own && <b>{off ? t('silent') : `${percent(v.own)} %`}</b>}</span></div>
			})}
			{!who.length && <p class="none">{t('Nobody else is here yet.')}</p>}
		</div>
		<div class="row"><button class={'rtv-btn s' + (near.even ? ' go' : '')} role="switch" aria-checked={near.even} title={t('Quiet voices become louder and loud ones quieter, by themselves.')} onClick={() => near.setEven(!near.even)}><Icon name={near.even ? 'check' : 'even'} />{t('Even out the voices')}</button>
			{who.length > 1 && <button class="rtv-btn s" title={t('Everybody gets their own direction. That makes it easier to tell them apart; best with headphones.')} onClick={() => near.spread(ids)}><Icon name="round" />{t('Spread them around me')}</button>}
			{moved && <button class="rtv-btn s" onClick={() => near.home(ids)}>{t('All as usual')}</button>}</div>
		<small>{t('Outside the table you do not hear somebody for this call. Everything else is remembered for next time.')}</small>
	</section>
}
/** Tells at a glance that I changed how somebody sounds, so nobody is forgotten in silence. */
export const nearMark = (g: number) => (g === 0 ? 'off' : Math.abs(g - 1) > 0.08 ? 'on' : '')
