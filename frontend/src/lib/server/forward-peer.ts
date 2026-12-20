import { isIP } from "node:net";

// adapter-node must expose the socket, not a configurable request header.
// Only carry the last upstream address. The API independently checks each hop.
export function forwardPeer(headers: Headers, getClientAddress?: () => string) {
	const upstream = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
	for (const h of [
		"forwarded",
		"x-real-ip",
		"x-docsmint-client-ip",
		"cf-connecting-ip",
		"x-forwarded-for",
	])
		headers.delete(h);
	if (process.env.ADDRESS_HEADER || !getClientAddress) return;
	const peer = getClientAddress();
	if (!isIP(peer) || peer.includes("%")) return;
	headers.set(
		"x-forwarded-for",
		upstream && isIP(upstream) && !upstream.includes("%")
			? [upstream, peer].join(", ")
			: peer,
	);
}
