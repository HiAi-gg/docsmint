import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export function address(input?: string | null): string | undefined {
	const raw = input?.trim();
	if (!raw || raw.includes("%") || !isIP(raw)) return;
	if (isIP(raw) === 4) return raw;
	const normalized = new URL("http://[" + raw + "]/").hostname.slice(1, -1);
	const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(normalized);
	if (!mapped) return normalized;
	const hi = Number.parseInt(mapped[1] ?? "", 16),
		lo = Number.parseInt(mapped[2] ?? "", 16);
	return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
}

// Only operator-selected IP literals and explicit Compose service names.
// A DNS error removes trust. Never resolve a name supplied in an HTTP request.
export function proxyPeers(
	spec: string,
	resolve: (
		name: string,
		options: { all: true },
	) => Promise<ReadonlyArray<{ address: string }>> = lookup,
) {
	const fixed = new Set<string>();
	const services = new Set<string>();
	for (const token of spec
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean)) {
		if (token === "@caddy" || token === "@web") services.add(token.slice(1));
		else {
			const ip = address(token);
			if (!ip) throw new Error("Invalid DOCSMINT_TRUSTED_PROXIES entry");
			fixed.add(ip);
		}
	}
	let expires = 0;
	let cache: Promise<ReadonlySet<string>> | undefined;
	return (hasForwardedAddress = true): Promise<ReadonlySet<string>> => {
		if (!hasForwardedAddress || !services.size) return Promise.resolve(fixed);
		if (!cache || expires <= Date.now()) {
			expires = Date.now() + 10000;
			cache = Promise.all(
				[...services].map(async (name) => {
					// Services may start after the API or be disabled. Never wait for the OS DNS timeout.
					let timer: ReturnType<typeof setTimeout> | undefined;
					try {
						return await Promise.race([
							resolve(name, { all: true }),
							new Promise<never[]>((done) => {
								timer = setTimeout(() => done([]), 150);
							}),
						]);
					} catch {
						return [];
					} finally {
						if (timer) clearTimeout(timer);
					}
				}),
			).then((results) => {
				const peers = new Set(fixed);
				for (const item of results.flat()) {
					const ip = address(item.address);
					if (ip) peers.add(ip);
				}
				return peers;
			});
		}
		return cache;
	};
}

const identities = new WeakMap<Request, string>();
export function verifiedClientIp(request: Request) {
	return identities.get(request) ?? "unknown";
}

// Preserve only the in-process identity for REST aliases and MCP SDK dispatch.
export function inheritClientIp(parent: Request, child: Request) {
	identities.set(child, verifiedClientIp(parent));
	return child;
}

export function selectAddress(
	peer: string | undefined,
	forwarded: string | null,
	trusted: ReadonlySet<string>,
) {
	const socket = address(peer);
	if (!socket) return "unknown";
	if (!trusted.has(socket) || !forwarded || forwarded.length > 1024)
		return socket;
	const chain = forwarded.split(",");
	if (chain.length > 16) return socket;
	for (let i = chain.length - 1; i >= 0; i--) {
		const hop = address(chain[i]);
		if (!hop) return socket;
		if (!trusted.has(hop)) return hop;
	}
	return socket;
}

export function bindClientIp(
	request: Request,
	peer: string | undefined,
	trusted: ReadonlySet<string>,
) {
	const ip =
		identities.get(request) ??
		selectAddress(peer, request.headers.get("x-forwarded-for"), trusted);
	identities.set(request, ip);
	for (const name of [
		"forwarded",
		"x-real-ip",
		"cf-connecting-ip",
		"x-docsmint-client-ip",
		"x-forwarded-for",
	])
		request.headers.delete(name);
	if (ip !== "unknown") request.headers.set("x-forwarded-for", ip);
}
