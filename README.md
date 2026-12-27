# NoJS on Onion

A Firefox add-on that blocks JavaScript on `.onion` sites, except the ones you allow.

**[Install from Firefox Add-ons](https://addons.mozilla.org/firefox/addon/nojs-on-onion/)**

## How it works

When you open a `.onion` page, the add-on tells Firefox not to run any scripts on it. Other websites are not affected.

Blocking is on as soon as you install it. If the list of allowed sites can't be read, scripts stay blocked.

## Allow a site

Some sites don't work without JavaScript. To allow one:

1. Open the add-on's settings from the Firefox add-ons page.
2. Add the site's hostname on its own line, such as `example.onion`. Leave out `http://` and anything after the name.
3. Save, then reload the site.

Each hostname is matched exactly, so list subdomains separately.

## Before you install

- Firefox must already be set up to open `.onion` sites through Tor. The add-on does not include Tor.
- Blocking scripts does not make you anonymous. For strong privacy, use [Tor Browser](https://www.torproject.org/).
- Use version 1.0.2 or later. Earlier versions did not block scripts.
- On blocked pages, the add-on replaces the site's own Content Security Policy header.

## You might also like

- [NoJS on I2P](https://addons.mozilla.org/firefox/addon/nojs-on-i2p/) ([source](https://github.com/QuixThe2nd/NoJS-on-I2P)): the same script blocking for `.i2p` sites.
- [Onion Everywhere](https://addons.mozilla.org/firefox/addon/onion-redirect/) ([source](https://github.com/QuixThe2nd/onion-everywhere)): opens the Tor version of a site when it offers one.
- [Domain Redirector](https://addons.mozilla.org/firefox/addon/domain-redirector/): send any domain to another one with your own rules.
