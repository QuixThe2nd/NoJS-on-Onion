const SAVED = 'Settings saved.';

const box = document.getElementById('whitelist');
const button = document.getElementById('save');
const message = document.getElementById('message');

let shown = ''; // The saved whitelist as last shown. Any other text in the box is the user's edit.
let latestLoad = 0;

async function load() {
	const thisLoad = ++latestLoad;
	let whitelist;
	try {
		whitelist = await savedWhitelist();
	} catch (error) {
		console.error(`Error: ${error}`);
		message.textContent = 'Could not read the whitelist. Scripts stay blocked.';
		return;
	}
	if (thisLoad !== latestLoad) return; // A newer load has started.

	button.disabled = false;
	whitelist = whitelist.replace(/\r\n?/g, '\n'); // The box does this too.
	if (whitelist === shown) return;
	if (box.value !== shown && box.value !== whitelist) {
		message.textContent = 'The whitelist was changed elsewhere. Saving replaces it with the text above.';
		return;
	}
	box.value = shown = whitelist;
	message.textContent = '';
}

async function save() {
	const whitelist = box.value;
	try {
		await browser.storage.local.set({whitelist});
	} catch (error) {
		console.error(`Error: ${error}`);
		message.textContent = 'Could not save the settings.';
		return;
	}
	shown = whitelist;
	message.textContent = SAVED;
}

button.addEventListener('click', save);
box.addEventListener('input', () => {
	if (message.textContent === SAVED) message.textContent = '';
});
browser.storage.onChanged.addListener(load);
document.addEventListener('DOMContentLoaded', load);
