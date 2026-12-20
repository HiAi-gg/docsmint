import { expect, spyOn, test } from "bun:test";
import { auth } from "../../lib/auth";
import { bindClientIp } from "../../lib/client-ip";
import { authRoutes } from "./auth";

test("registration and login share a ceiling, recovery is separate", async () => {
	const stub = spyOn(auth, "handler").mockImplementation(
		async () => new Response(null, { status: 204 }),
	);
	try {
		const run = async (path: string, peer = "192.0.2.17") => {
			const req = new Request("http://localhost/api/auth/" + path, {
				method: "POST",
				headers: { "x-forwarded-for": "192.0.2.23" },
			});
			bindClientIp(req, peer, new Set());
			return (await authRoutes.handle(req)).status;
		};
		for (const name of [
			"sign-in/email",
			"sign-up/email",
			"login",
			"sign-in/email",
			"sign-up/email",
		])
			expect(await run(name)).toBe(204);
		expect(await run("sign-in/email")).toBe(429);
		expect(await run("sign-up/email")).toBe(429);
		expect(await run("sign-in/email", "192.0.2.18")).toBe(204);
		for (let i = 0; i < 5; i++)
			expect(await run("request-password-reset")).toBe(204);
		expect(await run("reset-password")).toBe(429);
		expect(await run("get-session")).toBe(204);
		expect(stub).toHaveBeenCalledTimes(12);
	} finally {
		stub.mockRestore();
	}
});
