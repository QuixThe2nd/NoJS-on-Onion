// The unusual ending tells this policy apart from one sent by the site.
const POLICY = "script-src 'none'; object-src 'none';;";
const POLICY_HEADER = 'Content-Security-Policy';

// Firefox caches the headers set below, so a page can come back with the policy from an earlier visit.
function hasPolicy({name, value}) {
	return name.toLowerCase() === POLICY_HEADER.toLowerCase() && Boolean(value?.split(', ').includes(POLICY));
}

function withoutPolicy(header) {
	if (!hasPolicy(header)) return header;
	const value = header.value.split(', ').filter(policy => policy !== POLICY).join(', ');
	return value ? {name: header.name, value} : [];
}

browser.webRequest.onHeadersReceived.addListener(
	async details => {
		const allowed = await isWhitelisted(new URL(details.url).hostname);
		if (allowed && !details.responseHeaders.some(hasPolicy)) return;

		const responseHeaders = details.responseHeaders.flatMap(withoutPolicy);
		// Firefox enforces every policy, so the site's own ones still apply.
		if (!allowed) responseHeaders.push({name: POLICY_HEADER, value: POLICY});
		return {responseHeaders};
	},
	{urls: ['*://*.onion/*']},
	['blocking', 'responseHeaders']
);
