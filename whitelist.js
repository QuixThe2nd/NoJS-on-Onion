// Returns the saved whitelist, one hostname per line.
async function savedWhitelist() {
	const {whitelist} = await browser.storage.local.get('whitelist');
	return whitelist || '';
}

function hostnames(whitelist) {
	return whitelist.split('\n').map(host => host.trim()).filter(Boolean);
}

async function isWhitelisted(host) {
	try {
		return hostnames(await savedWhitelist()).includes(host);
	} catch (error) {
		// An unreadable whitelist allows nothing, so scripts stay blocked.
		console.error(`Error: ${error}`);
		return false;
	}
}
