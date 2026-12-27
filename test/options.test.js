const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(path.join(__dirname, '..', 'options.js'), 'utf8');

// Returns the text in the whitelist box once the options page has loaded.
async function boxText(stored) {
	let text = '';
	let onLoad;
	const whitelist = {
		get value() { return text; },
		set value(value) { text = String(value); } // a textarea stringifies undefined
	};
	const document = {
		getElementById: id => id === 'whitelist' ? whitelist : {addEventListener() {}},
		addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') onLoad = fn; }
	};
	const browser = {storage: {local: {get: async () => stored}}};
	vm.runInNewContext(source, {browser, document, console});

	onLoad();
	await new Promise(setImmediate);
	return text;
}

test('box is empty when nothing is saved', async () => {
	assert.equal(await boxText({}), '');
});

test('box shows the saved whitelist', async () => {
	assert.equal(await boxText({whitelist: 'a.test\nb.test'}), 'a.test\nb.test');
});
