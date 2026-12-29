import { expect, test } from "bun:test";
import { handle } from "../../hooks.server";
import { GET } from "../../routes/api/[...path]/+server";

test("the browser receives the API attachment policy through the proxy and page hook", async () => {
	const path = "attachments/11111111-1111-4111-8111-111111111111/raw";
	const data = new Uint8Array([0, 127, 255]);
	for (const mode of ["attachment", "inline"]) {
		const type = mode === "inline" ? "image/webp" : "application/octet-stream";
		const event = {
			request: new Request(`http://localhost/api/${path}`),
			params: { path },
			getClientAddress: () => "127.0.0.1",
			fetch: async () =>
				new Response(data, {
					headers: {
						"content-type": type,
						"content-disposition": mode,
						"content-security-policy": "sandbox; default-src 'none'",
						"x-content-type-options": "nosniff",
						"cache-control": "private, no-store",
						"x-internal": "hidden",
					},
				}),
		} as unknown as Parameters<typeof GET>[0];
		const res = await handle({
			event,
			resolve: async () => await GET(event),
		} as Parameters<typeof handle>[0]);
		expect(res.headers.get("content-disposition")).toBe(mode);
		expect(res.headers.get("content-type")).toBe(type);
		expect(res.headers.get("content-security-policy")).toContain("sandbox");
		expect(res.headers.get("content-security-policy")).toContain(
			"frame-ancestors 'none'",
		);
		expect(res.headers.get("x-content-type-options")).toBe("nosniff");
		expect(res.headers.has("x-internal")).toBe(false);
		expect(new Uint8Array(await res.arrayBuffer())).toEqual(data);
	}
});
