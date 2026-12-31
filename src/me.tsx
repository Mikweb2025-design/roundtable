import { useEffect, useRef, useState } from 'preact/hooks'
import { boot, root, t, url } from './nc'
import { PickPortrait } from './portrait'
import { ApiError, call, csrfHeaders } from './room'
import { Icon, Modal, attempt, toast } from './ui'

type Look = { sender: string, chair: 'logo' | 'avatar', logo: string, light: boolean, picture: boolean, mayPicture: boolean }

async function send(path: string, file: Blob, name: string): Promise<Look> {
	const d = new FormData(); d.append('file', file, name)
	const r = await fetch(url('/api' + path), { method: 'POST', headers: csrfHeaders(), body: d })
	if (!r.ok) throw new ApiError((await r.json().catch(() => null))?.error ?? 'upload_failed', r.status)
	return r.json()
}

/** My picture and my logo: how one appears on the chair, in the chat, in mails and to guests. */
export function Me({ close }: { close: () => void }) {
	const [look, setLook] = useState<Look | null>(null), [sender, setSender] = useState(''), [v, setV] = useState(0), up = useRef<HTMLInputElement>(null)
	const take = (l: Look) => { setLook(l); setSender(l.sender) }
	useEffect(() => { attempt(async () => take(await call('GET', '/look'))) }, [])
	const uid = boot().uid ?? ''
	const face = `${root()}/index.php/avatar/${encodeURIComponent(uid)}/512?v=${v}`
	return <Modal title={t('My picture and logo')} onClose={close}>{!look ? <div class="rtv-wait" /> : <div class="rtv-me">
		<h3>{t('My picture')}</h3>
		<p>{t('This is your profile picture in the whole of Nextcloud. It stands in the chat and at the table.')}</p>
		{look.mayPicture
			? <PickPortrait src={face} set={(b) => attempt(async () => { take(await send('/look/picture', b, 'picture.jpg')); setV(Date.now()) })}
				clear={look.picture ? () => attempt(async () => { take(await call('DELETE', '/look/picture')); setV(Date.now()) }) : undefined} />
			: <p>{t('Your picture comes from your account and cannot be changed here.')}</p>}
		<h3>{t('My logo')}</h3>
		<p>{t('Optional. It stands on your chair when your camera is off, in your rooms, on your booking page and at the head of your mails.')}</p>
		<div class={'logo' + (look.light ? ' light' : '')}>{look.logo ? <img src={look.logo} alt={t('My logo')} /> : <span>{t('No logo yet')}</span>}</div>
		<div class="row">
			<button type="button" class="rtv-btn s" onClick={() => up.current?.click()}>{look.logo ? t('Change the logo') : t('Add a logo')}</button>
			{look.logo && <button type="button" class="rtv-btn s" onClick={() => attempt(async () => take(await call('DELETE', '/look/logo')))}>{t('Remove it')}</button>}
		</div>
		<input ref={up} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) attempt(async () => take(await send('/look/logo', f, f.name))) }} />
		<form onSubmit={(e) => { e.preventDefault(); attempt(async () => { take(await call('POST', '/look', { sender, chair: look.chair })); toast(t('Saved.')); close() }) }}>
			<fieldset><legend>{t('On my chair when the camera is off')}</legend>
				{(['logo', 'avatar'] as const).map((c) => <label key={c}><input type="radio" name="chair" checked={look.chair === c} onChange={() => setLook({ ...look, chair: c })} /><span>{c === 'logo' ? t('My logo, if I have one') : t('My picture')}</span></label>)}
			</fieldset>
			<label class="f"><span>{t('Name my mails come from')}</span><input maxLength={60} value={sender} onInput={(e) => setSender(e.currentTarget.value)} placeholder={boot().name} /></label>
			<footer><button type="button" class="rtv-btn" onClick={close}>{t('Cancel')}</button><button class="rtv-btn go"><Icon name="check" />{t('Save')}</button></footer>
		</form>
	</div>}</Modal>
}
