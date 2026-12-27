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
async function appliedHeaders(readStorage) {
	let listener;
	const browser = {
		storage: {local: {get: readStorage}},
		webRequest: {onHeadersReceived: {addListener: fn => { listener = fn; }}}
	};
	const context = vm.createContext({browser, URL, console: {error() {}}});
	for (const file of manifest.background.scripts) vm.runInContext(read(file), context, {filename: file});

	const responseHeaders = [{name: 'Content-Type', value: 'text/html'}];
	let result;
	try {
		result = await listener({url: `http://${HOST}/page`, responseHeaders});
	} catch {}
	return result?.responseHeaders ?? responseHeaders;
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
