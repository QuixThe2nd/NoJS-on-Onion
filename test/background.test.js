const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const HOST = 'test.onion';
const OTHER = 'other.onion';
const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');
const manifest = JSON.parse(read('manifest.json'));

// Returns the headers Firefox would apply: the ones the listener resolves to,
// or the original ones if it throws or resolves to nothing.
async function appliedHeaders(readStorage, responseHeaders = [{name: 'Content-Type', value: 'text/html'}]) {
	let listener;
	const browser = {
		storage: {local: {get: readStorage}},
		webRequest: {onHeadersReceived: {addListener: fn => { listener = fn; }}}
	};
	const context = vm.createContext({browser, URL, console: {error() {}}});
	for (const file of manifest.background.scripts) vm.runInContext(read(file), context, {filename: file});

	let result;
	try {
		result = await listener({url: `http://${HOST}/page`, responseHeaders: structuredClone(responseHeaders)});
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

test('the icons in the manifest exist', () => {
	const files = Object.values(manifest.icons ?? {}).concat(manifest.browser_action?.default_icon ?? []);
	assert.ok(manifest.icons?.['48']);
	for (const file of files) assert.ok(read(file).length > 0, file);
});
