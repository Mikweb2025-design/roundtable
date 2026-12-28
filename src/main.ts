// This door stands on the page twice: once among Nextcloud's scripts, right behind the core, and once by itself without waiting for any of them.
// Whichever a browser gets to first opens it. Behind it everything the page needs is fetched side by side, and the chat fetches less.
const w = window as any
if (!w.__rtvOpen) {
	w.__rtvOpen = true
	const words = w.__rtvWords ? null : document.querySelector<HTMLScriptElement>('script[src*="/roundtable/js/words/"]')?.src
	const texts = words ? import(/* @vite-ignore */ words).catch(() => {}) : null
	if (/\/apps\/roundtable\/book(ing)?\//.test(location.pathname)) {
		// The public booking pages are a small thing of their own: nothing of the app comes with them.
		void Promise.all([import('./book'), texts]).then(([b]) => b.start(w.__rtvWords))
	} else {
		const app = import('./app'), chat = /\/apps\/roundtable\/(chat(\/|$)|h\/)/.test(location.pathname), rooms = chat ? null : import('./rooms').catch(() => null)
		void Promise.all([app, rooms, texts]).then(([a, r]) => { if (w.__rtvWords) a.speak(w.__rtvWords); a.begin(r) })
	}
}
export {}
