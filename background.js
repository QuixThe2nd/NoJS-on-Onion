browser.webRequest.onHeadersReceived.addListener(
	async details => {
		let whitelist = [];
		try {
			const data = await browser.storage.local.get('whitelist');
			whitelist = (data.whitelist || '').split('\n').map(host => host.trim());
		} catch (error) {
			// An unreadable whitelist allows nothing, so scripts stay blocked.
			console.error(`Error: ${error}`);
		}

		if (!whitelist.includes(new URL(details.url).hostname)) {
			let newHeaders = details.responseHeaders.filter(header => {
				return header.name.toLowerCase() !== 'content-security-policy';
			});
			newHeaders.push({
				name: 'Content-Security-Policy',
				value: "script-src 'none'; object-src 'none';"
			});
			return {responseHeaders: newHeaders};
		}
	},
	{urls: ['*://*.onion/*']},
	['blocking', 'responseHeaders']
);
