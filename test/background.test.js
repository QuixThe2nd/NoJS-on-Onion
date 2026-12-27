const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const HOST = 'test.onion';
const OTHER = 'other.onion';
const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

// Lets everything the background scripts have started finish.
async function settle() {
	for (let i = 0; i < 100; i++) await new Promise(setImmediate);
}

// Runs the background scripts from the manifest in a fake Firefox with the given storage and tabs.
function start({stored = {}, urls = [], allVisible = false, get, set} = {}) {
	const listeners = {};
	const event = name => ({addListener: fn => { (listeners[name] ??= []).push(fn); }});
	const emit = (name, ...args) => listeners[name]?.map(fn => fn(...args));

	const tabs = new Map();
	const reloads = [];
	// Without the "tabs" permission, only URLs matching a host permission are visible.
	const visible = id => {
		if (!tabs.has(id)) throw new Error(`Invalid tab ID: ${id}`);
		const url = tabs.get(id);
		return allVisible || /^https?:\/\/([^/]+\.)?onion(:\d+)?\//.test(url) ? {id, url} : {id};
	};

	const button = {defaults: {enabled: true, title: manifest.browser_action?.default_title}, tabs: new Map()};
	const change = (tabId, values) => {
		if (tabId === undefined) return Object.assign(button.defaults, values);
		visible(tabId);
		button.tabs.set(tabId, {...button.tabs.get(tabId), ...values});
	};

	const local = {
		get: get ?? (async () => { await new Promise(setImmediate); return {...stored}; }),
		set: set ?? (async items => {
			await new Promise(setImmediate);
			const changes = Object.fromEntries(Object.entries(items).map(([key, newValue]) => [key, {oldValue: stored[key], newValue}]));
			Object.assign(stored, items);
			emit('changed', changes, 'local');
		})
	};
	const browser = {
		storage: {local, onChanged: event('changed')},
		webRequest: {onHeadersReceived: event('headers')},
		tabs: {
			onActivated: event('activated'),
			onUpdated: event('updated'),
			get: async id => visible(id),
			query: async () => [...tabs.keys()].map(visible),
			reload: async id => { reloads.push(id); }
		},
		browserAction: {
			onClicked: event('clicked'),
			enable: async tabId => change(tabId, {enabled: true}),
			disable: async tabId => change(tabId, {enabled: false}),
			setTitle: async ({tabId, title}) => change(tabId, {title: title ?? undefined}),
			setIcon: async ({tabId, path}) => change(tabId, {icon: path})
		}
	};

	const firefox = {
		stored,
		reloads,
		browser,
		headers: details => emit('headers', details)[0],
		// Firefox drops a tab's button values when the tab navigates.
		navigate(id, url) {
			tabs.set(id, url);
			button.tabs.delete(id);
			emit('updated', id, {status: 'loading', url: visible(id).url}, visible(id));
			emit('updated', id, {status: 'complete'}, visible(id));
		},
		close: id => tabs.delete(id),
		click: id => emit('clicked', visible(id)),
		button(id) {
			const {enabled, title, icon} = {...button.defaults, ...button.tabs.get(id)};
			const states = ['Blocked', 'Allowed'].filter(state => title?.includes(state));
			return {enabled, state: states.join(' and ') || 'none', icon: icon && JSON.stringify(icon)};
		}
	};
	urls.forEach((url, index) => tabs.set(index + 1, url));

	const context = vm.createContext({browser, URL, console: {error() {}}});
	for (const file of manifest.background.scripts) vm.runInContext(read(file), context, {filename: file});
	return firefox;
}

// Returns the headers Firefox would apply: the ones the listener resolves to,
// or the original ones if it throws or resolves to nothing.
async function appliedHeaders(readStorage, responseHeaders = [{name: 'Content-Type', value: 'text/html'}]) {
	const firefox = start({get: readStorage});
	let result;
	try {
		result = await firefox.headers({url: `http://${HOST}/page`, responseHeaders: structuredClone(responseHeaders)});
	} catch {}
	return structuredClone(result?.responseHeaders ?? responseHeaders);
}

const blocksScripts = headers => headers.some(({name, value}) =>
	name.toLowerCase() === 'content-security-policy' && value.includes("script-src 'none'")
);

for (const [name, readStorage] of [
	['nothing saved (fresh install)', async () => ({})],
	['empty whitelist', async () => ({whitelist: ''})],
	['only other hosts whitelisted', async () => ({whitelist: `${OTHER}\nnot${HOST}`})],
	['the text "undefined" saved by an older version', async () => ({whitelist: 'undefined'})],
	['storage read fails', async () => { throw new Error('storage unavailable'); }]
]) {
	test(`blocks scripts: ${name}`, async () => {
		const headers = await appliedHeaders(readStorage);
		assert.ok(blocksScripts(headers));
		assert.ok(headers.some(({name}) => name === 'Content-Type'), 'other headers are kept');
	});
}

for (const [name, whitelist] of [
	['only entry', HOST],
	['one of several entries', `${OTHER}\n${HOST}`],
	['surrounding whitespace and CRLF', ` ${OTHER}\r\n\t${HOST} \r\n`]
]) {
	test(`allows scripts on a whitelisted host: ${name}`, async () => {
		assert.ok(!blocksScripts(await appliedHeaders(async () => ({whitelist}))));
	});
}

const siteHeaders = [
	{name: 'Content-Type', value: 'text/html'},
	{name: 'content-security-policy', value: "img-src 'none'; script-src 'self'"},
	{name: 'Content-Security-Policy', value: 'frame-src https://example.com'},
	{name: 'Content-Security-Policy-Report-Only', value: "style-src 'none'"}
];

test("blocking keeps the site's own policies and adds one more", async () => {
	const headers = await appliedHeaders(async () => ({}), siteHeaders);
	const isSiteHeader = header => siteHeaders.some(({name, value}) => name === header.name && value === header.value);
	assert.deepEqual(headers.filter(isSiteHeader), siteHeaders);

	const added = headers.filter(header => !isSiteHeader(header));
	assert.equal(added.length, 1);
	assert.ok(blocksScripts(added));
	assert.ok(added[0].value.includes("object-src 'none'"));
});

test('headers of a whitelisted host are untouched', async () => {
	assert.deepEqual(await appliedHeaders(async () => ({whitelist: HOST}), siteHeaders), siteHeaders);
});

// Firefox caches the headers set by the add-on, with policies joined into one header.
function cache(headers) {
	const isPolicy = ({name}) => name.toLowerCase() === 'content-security-policy';
	const value = headers.filter(isPolicy).map(({value}) => value).join(', ');
	return [...headers.filter(header => !isPolicy(header)), ...value ? [{name: 'content-security-policy', value}] : []];
}

for (const [name, headers] of [['with its own policies', siteHeaders], ['without a policy', siteHeaders.slice(0, 1)]]) {
	test(`a page ${name} that was cached while blocked gets its own headers back once allowed`, async () => {
		const cached = cache(await appliedHeaders(async () => ({}), headers));
		assert.ok(blocksScripts(cached));
		assert.deepEqual(await appliedHeaders(async () => ({whitelist: HOST}), cached), cache(headers));
	});
}

test('a cached page that is still blocked does not collect more policies', async () => {
	const once = cache(await appliedHeaders(async () => ({}), siteHeaders));
	assert.deepEqual(cache(await appliedHeaders(async () => ({}), once)), once);
});

test("a site's own script-src 'none' still applies when the site is allowed", async () => {
	for (const value of ["script-src 'none'", "script-src 'none'; object-src 'none'", "script-src 'none'; object-src 'none';"]) {
		const headers = [{name: 'Content-Security-Policy', value}];
		assert.deepEqual(await appliedHeaders(async () => ({whitelist: HOST}), headers), headers);
	}
});

const PAGE = `http://${HOST}/page`;
const OTHER_PAGE = `https://${OTHER}:8443/`;
const list = firefox => firefox.stored.whitelist.split('\n');

test('button shows Blocked on a fresh install, for a tab that was already open', async () => {
	const firefox = start({urls: [PAGE]});
	await settle();
	assert.equal(firefox.button(1).enabled, true);
	assert.equal(firefox.button(1).state, 'Blocked');
});

test('one click allows the site and the next blocks it again, reloading only that tab', async () => {
	const firefox = start({urls: [PAGE, OTHER_PAGE]});
	await settle();
	const blocked = firefox.button(1);

	firefox.click(1);
	await settle();
	const allowed = firefox.button(1);
	assert.deepEqual(list(firefox), [HOST]);
	assert.deepEqual(firefox.reloads, [1]);
	assert.equal(allowed.state, 'Allowed');
	assert.notEqual(allowed.icon, blocked.icon);
	assert.equal(await firefox.headers({url: PAGE, responseHeaders: []}), undefined);
	assert.equal(firefox.button(2).state, 'Blocked');

	firefox.click(1);
	await settle();
	assert.equal(firefox.stored.whitelist, '');
	assert.deepEqual(firefox.reloads, [1, 1]);
	assert.deepEqual(firefox.button(1), blocked);
	assert.ok(blocksScripts((await firefox.headers({url: PAGE, responseHeaders: []})).responseHeaders));
});

test('the page is reloaded only after the whitelist is saved', async () => {
	const firefox = start({urls: [PAGE]});
	let savedAtReload;
	firefox.browser.tabs.reload = async () => { savedAtReload = firefox.stored.whitelist; };
	firefox.click(1);
	await settle();
	assert.equal(savedAtReload, HOST);
});

test('button is disabled on any other page', async () => {
	const urls = ['https://example.com/', 'about:blank', 'http://test.onion.example.com/', 'http://example.com/?test.onion', 'moz-extension://test.onion/options.html'];
	for (const allVisible of [false, true]) {
		const firefox = start({urls, allVisible});
		await settle();
		for (const [index, url] of urls.entries()) {
			assert.equal(firefox.button(index + 1).enabled, false, url);
			assert.equal(firefox.button(index + 1).state, 'none', url);
		}
	}
});

test('button follows navigation', async () => {
	const firefox = start({stored: {whitelist: OTHER}, urls: ['about:blank']});
	for (const [url, enabled, state] of [
		[PAGE, true, 'Blocked'],
		[OTHER_PAGE, true, 'Allowed'],
		['https://example.com/', false, 'none'],
		[OTHER_PAGE, true, 'Allowed'],
		[PAGE, true, 'Blocked']
	]) {
		firefox.navigate(1, url);
		await settle();
		const button = firefox.button(1);
		assert.deepEqual([button.enabled, button.state], [enabled, state], url);
	}
});

test('a slow storage read does not leave the state of the previous page', async () => {
	const waiting = [];
	const firefox = start({get: () => new Promise(resolve => waiting.push(resolve)), urls: ['about:blank']});
	firefox.navigate(1, OTHER_PAGE);
	await settle();
	firefox.navigate(1, PAGE);
	// Answers the newest read first.
	for (let i = 0; i < 20; i++) {
		waiting.pop()?.({whitelist: OTHER});
		await settle();
	}
	assert.equal(firefox.button(1).state, 'Blocked');
});

test('each tab keeps its own state, and tabs on the same site change together', async () => {
	const firefox = start({stored: {whitelist: OTHER}, urls: [PAGE, OTHER_PAGE, 'https://example.com/', `https://${HOST}/second`]});
	const states = () => [1, 2, 3, 4].map(id => firefox.button(id).state);
	await settle();
	assert.deepEqual(states(), ['Blocked', 'Allowed', 'none', 'Blocked']);
	firefox.click(4);
	await settle();
	assert.deepEqual(states(), ['Allowed', 'Allowed', 'none', 'Allowed']);
});

test('button follows edits made on the options page', async () => {
	const firefox = start({urls: [PAGE, OTHER_PAGE]});
	await settle();
	for (const [whitelist, expected] of [
		[`${HOST}\r\n`, ['Allowed', 'Blocked']],
		[OTHER, ['Blocked', 'Allowed']],
		['', ['Blocked', 'Blocked']]
	]) {
		await firefox.browser.storage.local.set({whitelist});
		await settle();
		assert.deepEqual([1, 2].map(id => firefox.button(id).state), expected);
	}
});

test('a tab closing does not stop the other tabs from updating', async () => {
	const firefox = start({urls: [PAGE, PAGE]});
	await settle();
	const {query} = firefox.browser.tabs;
	firefox.browser.tabs.query = async () => { const tabs = await query(); firefox.close(1); return tabs; };
	await firefox.browser.storage.local.set({whitelist: HOST});
	await settle();
	assert.equal(firefox.button(2).state, 'Allowed');
});

test('clicks keep the other entries', async () => {
	const firefox = start({stored: {whitelist: `a.onion\r\n\r\n ${OTHER} \nnot a hostname\n`}, urls: [PAGE]});
	firefox.click(1);
	await settle();
	assert.deepEqual(list(firefox).sort(), ['a.onion', 'not a hostname', OTHER, HOST].sort());
	firefox.click(1);
	await settle();
	assert.deepEqual(list(firefox).sort(), ['a.onion', 'not a hostname', OTHER].sort());
});

test('quick clicks in different tabs all count', async () => {
	const firefox = start({stored: {whitelist: 'a.onion'}, urls: [PAGE, OTHER_PAGE]});
	firefox.click(1);
	firefox.click(2);
	await settle();
	assert.deepEqual(list(firefox).sort(), ['a.onion', OTHER, HOST].sort());
});

for (const [clicks, expected] of [[2, 'Blocked'], [3, 'Allowed'], [10, 'Blocked']]) {
	test(`${clicks} quick clicks in one tab end up ${expected}`, async () => {
		const firefox = start({stored: {whitelist: OTHER}, urls: [PAGE]});
		for (let i = 0; i < clicks; i++) firefox.click(1);
		await settle();
		assert.deepEqual(list(firefox), expected === 'Allowed' ? [OTHER, HOST] : [OTHER]);
		assert.equal(firefox.button(1).state, expected);
	});
}

test('a click replaces the text "undefined" saved by an older version', async () => {
	const firefox = start({stored: {whitelist: 'undefined'}, urls: [PAGE]});
	firefox.click(1);
	await settle();
	assert.equal(firefox.stored.whitelist, HOST);
});

test('scripts stay blocked when saving fails, and a later click works', async () => {
	const firefox = start({urls: [PAGE]});
	const {set} = firefox.browser.storage.local;
	firefox.browser.storage.local.set = async () => { throw new Error('storage unavailable'); };
	firefox.click(1);
	await settle();
	assert.equal(firefox.button(1).state, 'Blocked');
	assert.ok(blocksScripts((await firefox.headers({url: PAGE, responseHeaders: []})).responseHeaders));

	firefox.browser.storage.local.set = set;
	firefox.click(1);
	await settle();
	assert.equal(firefox.button(1).state, 'Allowed');
});

test('a click saves nothing when the whitelist cannot be read', async () => {
	const saved = [];
	const firefox = start({
		get: async () => { throw new Error('storage unavailable'); },
		set: async items => { saved.push(items); },
		urls: [PAGE]
	});
	await settle();
	assert.equal(firefox.button(1).state, 'Blocked');
	firefox.click(1);
	await settle();
	assert.deepEqual(saved, []);
	assert.equal(firefox.button(1).state, 'Blocked');
});

test('the icons in the manifest exist', () => {
	const files = Object.values(manifest.icons ?? {}).concat(manifest.browser_action?.default_icon ?? []);
	assert.ok(manifest.icons?.['48']);
	for (const file of files) assert.ok(read(file).length > 0, file);
});
