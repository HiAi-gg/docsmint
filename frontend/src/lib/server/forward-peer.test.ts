import { expect, test } from "bun:test";
import { forwardPeer } from "./forward-peer";

test("web proxy appends its observed peer and strips other identity headers", () => {
	const h = new Headers({
		"x-forwarded-for": "192.0.2.9,192.0.2.8",
		"x-real-ip": "192.0.2.1",
		forwarded: "for=192.0.2.1",
		"x-docsmint-client-ip": "192.0.2.1",
	});
	forwardPeer(h, () => "192.0.2.3");
	expect([...h.entries()]).toEqual([
		["x-forwarded-for", "192.0.2.8, 192.0.2.3"],
	]);
	forwardPeer(h);
	expect(h.has("x-forwarded-for")).toBe(false);
});
