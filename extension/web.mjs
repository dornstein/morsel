// Web requests for Morsels. classifyWeb gives each request a verdict for the request manager.
// sendWeb sends an allowed request, connecting only to the addresses classifyWeb checked, so a
// name can't be switched to a private address between the check and the request.
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import { getDomain } from 'tldts';

const USER_AGENT = 'Morsel/0.1 (VS Code chat mini-app)';

// This computer, private networks and other special-use addresses. A request to a name that
// resolves to any of them is blocked. IPv4 addresses written in IPv6 form are checked as IPv4.
const PRIVATE_ADDRESSES = new net.BlockList();
for (const range of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4']) {
	const [prefix, bits] = range.split('/');
	PRIVATE_ADDRESSES.addSubnet(prefix, Number(bits), 'ipv4');
}
for (const range of ['::/96', '64:ff9b:1::/48', '100::/64', '2001::/32', '2001:db8::/32', '2002::/16', 'fc00::/7', 'fe80::/10', 'fec0::/10', 'ff00::/8']) {
	const [prefix, bits] = range.split('/');
	PRIVATE_ADDRESSES.addSubnet(prefix, Number(bits), 'ipv6');
}

const TOKEN = /^[!#$%&'*+.^`|~\w-]+$/;
const FORBIDDEN_METHODS = new Set(['CONNECT', 'TRACE', 'TRACK']);
// Headers that control the connection itself. Browsers don't let pages set them either.
const RESERVED_HEADERS = new Set(['accept-encoding', 'connection', 'content-length', 'expect', 'host', 'keep-alive', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

// request: { method, url, headers, body, redirectedFrom }.
export async function classifyWeb({ method, url, headers, body, redirectedFrom }) {
	let target;
	try {
		target = new URL(url);
	} catch {
		throw new Error(`morsel.fetch needs an absolute URL, not "${url}".`);
	}
	target.hash = '';
	if (!TOKEN.test(method) || FORBIDDEN_METHODS.has(method)) {
		throw new Error(`morsel.fetch can't send ${method} requests.`);
	}
	for (const name of Object.keys(headers)) {
		if (RESERVED_HEADERS.has(name.toLowerCase()) || /^proxy-/i.test(name)) {
			throw new Error(`morsel.fetch can't set the ${name} header.`);
		}
	}

	const display = {
		title: `${method} ${target.href}`,
		notes: redirectedFrom ? [`Redirected from ${redirectedFrom}`] : [],
		details: [
			...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
			...(body !== undefined ? ['', body] : []),
		].join('\n'),
		copy: { text: target.href, what: 'URL' },
	};
	const block = reason => ({ verdict: 'block', reason, display, scopes: [] });

	if (target.protocol !== 'http:' && target.protocol !== 'https:') {
		return block(`only http and https URLs are allowed, not ${target.protocol}`);
	}
	if (target.username || target.password) {
		return block('the URL contains a user name or password');
	}
	const host = target.hostname.replace(/^\[(.*)\]$/, '$1');
	let addresses;
	if (net.isIP(host)) {
		addresses = [{ address: host, family: net.isIP(host) }];
	} else {
		try {
			addresses = await dns.lookup(host, { all: true });
		} catch (error) {
			throw new Error(`Couldn't find ${host} (${error.code ?? error.message}).`);
		}
	}
	const inside = addresses.find(({ address, family }) => PRIVATE_ADDRESSES.check(address, family === 6 ? 'ipv6' : 'ipv4'));
	if (inside) {
		const address = inside.address === host ? '' : ` (${inside.address})`;
		return block(`${host} is on this computer or a private network${address}`);
	}

	const checked = { url: target.href, addresses };
	if (target.protocol === 'http:') {
		return { verdict: 'ask', reason: "Plain http isn't encrypted, so it can only be allowed once.", display, scopes: [], checked };
	}
	const site = getDomain(host, { allowPrivateDomains: true });
	return {
		verdict: 'ask-sticky',
		display,
		checked,
		scopes: [
			{ key: `url:${method} ${target.href}`, label: `${method} requests to ${target.href}` },
			{ key: `origin:${target.origin}`, label: `Any request to ${target.origin}`, default: true },
			...(site ? [{ key: `site:${site}`, label: `Any https request to ${site} and its subdomains` }] : []),
		],
	};
}

const DECODERS = new Map([
	['gzip', () => zlib.createGunzip({ flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH })],
	['x-gzip', () => zlib.createGunzip({ flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH })],
	['deflate', () => zlib.createInflate({ flush: zlib.constants.Z_SYNC_FLUSH, finishFlush: zlib.constants.Z_SYNC_FLUSH })],
	['br', () => zlib.createBrotliDecompress({ flush: zlib.constants.BROTLI_OPERATION_FLUSH, finishFlush: zlib.constants.BROTLI_OPERATION_FLUSH })],
]);

// Sends the request without following redirects. Resolves with
// { status, statusText, headers: [[name, value]], body: Buffer }.
export function sendWeb({ method, headers, body }, { url, addresses }, signal, timeoutMs) {
	const timeout = AbortSignal.timeout(timeoutMs);
	return new Promise((resolve, reject) => {
		// The message is for the Morsel; detail is for its activity, which already shows the URL.
		const fail = error => reject(timeout.aborted
			? Object.assign(new Error(`${url} didn't respond within ${timeoutMs / 1000} seconds.`), {
				status: 'timed out',
				detail: `The server didn't respond within ${timeoutMs / 1000} seconds.`,
			})
			: Object.assign(new Error(`Couldn't fetch ${url}: ${error.message}`), { detail: error.message }));
		const target = new URL(url);
		const request = (target.protocol === 'https:' ? https : http).request(target, {
			method,
			headers: { 'user-agent': USER_AGENT, accept: '*/*', ...headers, 'accept-encoding': 'gzip, deflate, br' },
			agent: false,
			lookup: (hostname, options, callback) => options?.all
				? callback(null, addresses)
				: callback(null, addresses[0].address, addresses[0].family),
			signal: AbortSignal.any([signal, timeout]),
		}, response => {
			const status = response.statusCode;
			const encoding = String(response.headers['content-encoding'] ?? '').trim().toLowerCase();
			const decoder = method !== 'HEAD' && status !== 204 && status !== 304 ? DECODERS.get(encoding) : undefined;
			const stream = decoder ? response.pipe(decoder()) : response;
			const chunks = [];
			stream.on('data', chunk => chunks.push(chunk));
			stream.on('error', fail);
			response.on('error', fail);
			stream.on('close', () => fail(new Error('The connection closed before the response ended.')));
			stream.on('end', () => {
				const pairs = [];
				for (let index = 0; index < response.rawHeaders.length; index += 2) {
					const name = response.rawHeaders[index];
					if (!decoder || !/^content-(encoding|length)$/i.test(name)) {
						pairs.push([name, response.rawHeaders[index + 1]]);
					}
				}
				resolve({ status, statusText: response.statusMessage ?? '', headers: pairs, body: Buffer.concat(chunks) });
			});
		});
		request.on('error', fail);
		request.end(body);
	});
}
