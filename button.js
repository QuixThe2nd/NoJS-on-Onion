// Runs one task at a time, so quick clicks and tab changes never act on outdated data.
let queue = Promise.resolve();

function run(task) {
	queue = queue.then(task).catch(error => console.error(`Error: ${error}`));
}

// Returns the hostname of a page this add-on can block, if it is one.
function blockableHost(url) {
	if (!url) return; // Firefox hides the URLs of sites the add-on has no permission for.
	const {protocol, hostname} = new URL(url);
	if (/^https?:$/.test(protocol) && /(^|\.)onion$/.test(hostname)) return hostname;
}

async function updateButton({id: tabId, url}) {
	const host = blockableHost(url);
	if (!host) {
		await Promise.all([
			browser.browserAction.disable(tabId),
			browser.browserAction.setTitle({tabId, title: null}),
			browser.browserAction.setIcon({tabId, path: null})
		]);
		return;
	}
	const state = await isWhitelisted(host) ? 'Allowed' : 'Blocked';
	await Promise.all([
		browser.browserAction.enable(tabId),
		browser.browserAction.setTitle({tabId, title: `JavaScript ${state} on ${host}`}),
		browser.browserAction.setIcon({tabId, path: `icons/${state.toLowerCase()}.svg`})
	]);
}

async function updateAllButtons() {
	// Tabs can close in the meantime, which must not affect the others.
	await Promise.allSettled((await browser.tabs.query({})).map(updateButton));
}

async function toggle({id, url}) {
	const host = blockableHost(url);
	if (!host) return;
	const hosts = hostnames(await savedWhitelist());
	const changed = hosts.includes(host) ? hosts.filter(entry => entry !== host) : [...hosts, host];
	await browser.storage.local.set({whitelist: changed.join('\n')});
	// Version 1.0.2 left blocked copies of pages in the cache.
	await browser.tabs.reload(id, {bypassCache: true});
}

browser.browserAction.disable();
browser.browserAction.onClicked.addListener(tab => run(() => toggle(tab)));
browser.tabs.onUpdated.addListener(tabId => run(async () => updateButton(await browser.tabs.get(tabId))));
browser.storage.onChanged.addListener(() => run(updateAllButtons));
run(updateAllButtons);
