const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const read = file => readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('options.html');
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(([, file]) => file);

const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise(setImmediate);
};

// Opens the options page from options.html with the given storage.
async function open(stored, local = {}) {
	const elements = {};
	const element = id => elements[id] ??= {
		text: '',
		listeners: {},
		disabled: new RegExp(`id="${id}"[^>]*\\sdisabled`).test(html),
		textContent: '',
		get value() { return this.text; },
		set value(value) { this.text = String(value).replace(/\r\n?/g, '\n'); }, // as a textarea does
		addEventListener(type, fn) { this.listeners[type] = fn; }
	};
	let onLoad;
	const document = {
		getElementById: element,
		addEventListener: (type, fn) => { if (type === 'DOMContentLoaded') onLoad = fn; }
	};
	const changed = [];
	const alerts = [];
	const browser = {storage: {
		local: {
			get: async () => ({...stored}),
			set: async items => { page.store(items.whitelist); },
			...local
		},
		onChanged: {addListener: fn => changed.push(fn)}
	}};

	const page = {
		alerts,
		stored,
		local: browser.storage.local,
		box: element('whitelist'),
		button: element('save'),
		message: () => element('message').textContent,
		// Changes the whitelist, as this page, the toolbar button or a second options page would.
		store(whitelist) {
			const oldValue = stored.whitelist;
			stored.whitelist = whitelist;
			for (const fn of changed) fn({whitelist: {oldValue, newValue: whitelist}}, 'local');
		},
		type(text) {
			page.box.value = text;
			page.box.listeners.input?.();
		},
		save() {
			if (!page.button.disabled) page.button.listeners.click();
		}
	};
	const context = vm.createContext({browser, document, console: {error() {}}, alert: text => alerts.push(text)});
	for (const file of scripts) vm.runInContext(read(file), context, {filename: file});
	onLoad();
	await settle();
	return page;
}

// Returns the text in the whitelist box once the options page has loaded.
const boxText = async stored => (await open(stored)).box.value;

test('box is empty when nothing is saved', async () => {
	assert.equal(await boxText({}), '');
});

test('box shows the saved whitelist', async () => {
	assert.equal(await boxText({whitelist: 'a.test\nb.test'}), 'a.test\nb.test');
});

test('the text "undefined" saved by an older version is shown as empty', async () => {
	assert.equal(await boxText({whitelist: 'undefined'}), '');
	assert.equal(await boxText({whitelist: 'undefined\na.test'}), 'undefined\na.test');
});

test('saving stores the text and says so on the page, without an alert', async () => {
	const page = await open({whitelist: 'a.test'});
	assert.equal(page.message(), '');
	page.type('a.test\nb.test');
	page.save();
	await settle();
	assert.equal(page.stored.whitelist, 'a.test\nb.test');
	assert.match(page.message(), /saved/i);
	assert.equal(page.box.value, 'a.test\nb.test');
	assert.deepEqual(page.alerts, []);
});

test('the saved message goes away when the user types again', async () => {
	const page = await open({});
	page.type('a.test');
	page.save();
	await settle();
	assert.match(page.message(), /saved/i);
	page.type('a.test\nb');
	assert.equal(page.message(), '');
});

test('a failed save says so and keeps the text', async () => {
	const page = await open({whitelist: 'a.test'}, {set: async () => { throw new Error('storage unavailable'); }});
	page.type('b.test');
	page.save();
	await settle();
	assert.match(page.message(), /could not/i);
	assert.equal(page.box.value, 'b.test');
	page.store('c.test');
	await settle();
	assert.equal(page.box.value, 'b.test');
});

test('box follows changes made elsewhere while the page is open', async () => {
	const page = await open({whitelist: 'a.test\r\n'});
	for (const [whitelist, expected] of [['a.test\nb.test', 'a.test\nb.test'], ['b.test\r\n', 'b.test\n'], ['undefined', ''], ['c.test', 'c.test'], [undefined, '']]) {
		page.store(whitelist);
		await settle();
		assert.equal(page.box.value, expected);
	}
	assert.equal(page.message(), '');
});

test('a change made elsewhere keeps the text being edited and warns the user', async () => {
	const page = await open({whitelist: 'a.test'});
	page.type('a.test\nmy-edit');
	page.store('a.test\nb.test');
	await settle();
	assert.equal(page.box.value, 'a.test\nmy-edit');
	const warning = page.message();
	assert.match(warning, /changed/i);

	page.type('a.test\nmy-edit.test');
	assert.equal(page.message(), warning, 'typing does not hide the warning');
	page.save();
	await settle();
	assert.equal(page.stored.whitelist, 'a.test\nmy-edit.test');
	assert.match(page.message(), /saved/i);

	page.store('b.test');
	await settle();
	assert.equal(page.box.value, 'b.test', 'saved text is no longer being edited');
});

test('text typed while saving is kept', async () => {
	const page = await open({whitelist: 'a.test'});
	page.type('b.test');
	page.save();
	page.type('b.test\nc');
	await settle();
	assert.equal(page.stored.whitelist, 'b.test');
	assert.equal(page.box.value, 'b.test\nc');
	assert.doesNotMatch(page.message(), /changed/i);
	page.store('d.test');
	await settle();
	assert.equal(page.box.value, 'b.test\nc');
});

test('text typed before the whitelist has loaded is kept', async () => {
	let answer;
	const page = await open({}, {get: () => new Promise(resolve => { answer = resolve; })});
	page.type('mine.test');
	answer({whitelist: 'a.test'});
	await settle();
	assert.equal(page.box.value, 'mine.test');
});

test('an old read that finishes late does not replace a newer one', async () => {
	const answers = [];
	const page = await open({}, {get: () => new Promise(resolve => answers.push(resolve))});
	page.store('new.test');
	await settle();
	answers[1]?.({whitelist: 'new.test'});
	await settle();
	answers[0]({whitelist: 'old.test'});
	await settle();
	assert.equal(page.box.value, 'new.test');
});

test('an unread whitelist cannot be overwritten', async () => {
	const page = await open({whitelist: 'a.test'}, {get: async () => { throw new Error('storage unavailable'); }});
	assert.match(page.message(), /could not/i);
	page.save();
	await settle();
	assert.equal(page.stored.whitelist, 'a.test');
});
