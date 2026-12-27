browser.webRequest.onHeadersReceived.addListener(
	async details => {
		if (await isWhitelisted(new URL(details.url).hostname)) return;

		// Firefox enforces every policy, so the site's own ones still apply.
		const policy = {name: 'Content-Security-Policy', value: "script-src 'none'; object-src 'none';"};
		return {responseHeaders: [...details.responseHeaders, policy]};
	},
	{urls: ['*://*.onion/*']},
	['blocking', 'responseHeaders']
);
