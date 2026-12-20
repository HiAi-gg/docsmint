import { expect, test } from "bun:test";
import { Elysia } from "elysia";
import { createHealthRoutes } from "../api/routes/health";
import {
	address,
	bindClientIp,
	inheritClientIp,
	proxyPeers,
	selectAddress,
	verifiedClientIp,
} from "./client-ip";

test("addresses canonicalize and unknown peers cannot supply an identity", async () => {
	expect(address("0:0:0:0:0:FFFF:c000:201")).toBe("192.0.2.1");
	expect(address("2001:0db8:0::1")).toBe("2001:db8::1");
	expect(address("192.0.2.1:99")).toBeUndefined();
	expect(address("fe80::1%eth0")).toBeUndefined();
	expect(() => proxyPeers("*")).toThrow();
	expect(() => proxyPeers("example.org")).toThrow();
	expect((await proxyPeers("")()).size).toBe(0);
	const req = new Request("http://localhost", {
		headers: {
			"x-real-ip": "192.0.2.5",
			"x-docsmint-client-ip": "192.0.2.13",
			"x-forwarded-for": "192.0.2.3",
		},
	});
	bindClientIp(req, undefined, new Set());
	expect(verifiedClientIp(req)).toBe("unknown");
	expect(req.headers.has("x-forwarded-for")).toBe(false);
	expect(req.headers.has("x-docsmint-client-ip")).toBe(false);
});
test("Bun socket takes precedence at real HTTP ingress", async () => {
	const peers = proxyPeers("");
	const app = new Elysia()
		.onRequest(async ({ request, server }) => {
			bindClientIp(request, server?.requestIP(request)?.address, await peers());
		})
		.get("/", ({ request }) => [
			verifiedClientIp(request),
			request.headers.get("x-forwarded-for"),
			request.headers.get("x-real-ip"),
		])
		.listen({ hostname: "127.0.0.1", port: 0 });
	try {
		const response = await fetch("http://127.0.0.1:" + app.server?.port + "/", {
			headers: { "x-forwarded-for": "192.0.2.5", "x-real-ip": "192.0.2.9" },
		});
		expect(await response.json()).toEqual(["127.0.0.1", "127.0.0.1", null]);
	} finally {
		await app.stop(true);
	}
});

test("trusted peers are explicit, bounded and walked from the socket", () => {
	const trusted = new Set(["192.0.2.2", "192.0.2.3"]);
	expect(selectAddress("192.0.2.1", "192.0.2.9", trusted)).toBe("192.0.2.1");
	expect(
		selectAddress("192.0.2.2", "192.0.2.9,192.0.2.7,192.0.2.3", trusted),
	).toBe("192.0.2.7");
	for (const bad of [
		"192.0.2.9,invalid",
		null,
		"192.0.2.9,",
		"192.0.2.3",
		"x".repeat(1025),
	]) {
		expect(selectAddress("192.0.2.2", bad, trusted)).toBe("192.0.2.2");
	}
	const parent = new Request("http://local");
	bindClientIp(parent, "192.0.2.7", trusted);
	const child = inheritClientIp(parent, new Request("http://local"));
	bindClientIp(child, undefined, trusted);
	expect(verifiedClientIp(child)).toBe("192.0.2.7");
});

test("public health uses a bound identity even if forwarded headers are replaced", async () => {
	let observed = "";
	const yes = async () => true;
	const app = createHealthRoutes({
		rateLimiter: async (ip) => {
			observed = ip;
			return { allowed: false, remaining: 0, retryAfter: 9 };
		},
		databaseAvailable: yes,
		redisAvailable: yes,
		storageAvailable: yes,
		queueAvailable: () => true,
	});
	const req = new Request("http://localhost/api/health");
	bindClientIp(req, "192.0.2.11", new Set());
	req.headers.set("x-forwarded-for", "192.0.2.15");
	const response = await app.handle(req);
	expect(response.status).toBe(429);
	expect(observed).toBe("192.0.2.11");
	expect(response.headers.get("retry-after")).toBe("9");
});

test("direct readiness avoids DNS and a missing proxy cannot stall ingress", async () => {
	let calls = 0;
	const peers = proxyPeers("@web,@caddy", async (name) => {
		calls++;
		if (name === "web") return [{ address: "192.0.2.3" }];
		return new Promise<never>(() => {});
	});
	expect((await peers(false)).size).toBe(0);
	expect(calls).toBe(0);
	const resolved = await peers(true);
	expect(resolved.has("192.0.2.3")).toBe(true);
	expect(resolved.has("192.0.2.4")).toBe(false);
	expect(await peers(true)).toBe(resolved);
}, 2000);
