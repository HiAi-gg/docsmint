import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Command } from "commander";
import { client } from "../client.js";
import { registerList } from "./list.js";
import { registerSearch } from "./search.js";

const originalFetch = globalThis.fetch;
let stdout = "";
let stderr = "";
let spies: Array<{ mockRestore(): void }> = [];

beforeEach(() => {
	stdout = "";
	stderr = "";
	spies = [
		spyOn(process.stdout, "write").mockImplementation((chunk) => {
			stdout += String(chunk);
			return true;
		}),
		spyOn(process.stderr, "write").mockImplementation((chunk) => {
			stderr += String(chunk);
			return true;
		}),
	];
});

afterEach(() => {
	for (const spy of spies) spy.mockRestore();
	globalThis.fetch = originalFetch;
	process.exitCode = 0;
});

async function run(args: string[], body: unknown, status = 200): Promise<void> {
	const response = () => (body instanceof Response ? body.clone() : Response.json(body, { status }));
	globalThis.fetch = (async () => response()) as unknown as typeof fetch;
	const program = new Command();
	registerList(program, () => client);
	registerSearch(program, () => client);
	await program.parseAsync(args, { from: "user" });
}

const list = {
	items: [
		{
			id: "doc-1",
			title: "Release checklist",
			folderId: null,
			createdAt: "2026-01-02T03:04:00.000Z",
			updatedAt: "2026-01-02T03:04:00.000Z",
		},
	],
	total: 1,
	page: 1,
	limit: 20,
};
const search = {
	items: [{ id: "doc-1", title: "Release checklist", snippet: "tag\nthe release", score: 0.5 }],
	total: 1,
};

describe("--json", () => {
	for (const [name, args, response, emptyText] of [
		["list", ["list"], list, "No documents.\n"],
		["search", ["search", "release"], search, "No matches.\n"],
	] as const) {
		const empty = { ...response, items: [], total: 0 };

		test(`${name} prints only the API response`, async () => {
			await run([...args, "--json"], response);
			expect(JSON.parse(stdout)).toEqual(response);
			expect(stderr).toBe("");
		});

		test(`${name} keeps extra response fields`, async () => {
			await run([...args, "--json"], { ...response, extra: 1 });
			expect(JSON.parse(stdout)).toEqual({ ...response, extra: 1 });
		});

		test(`${name} prints the API response when there are no results`, async () => {
			await run([...args, "--json"], empty);
			expect(JSON.parse(stdout)).toEqual(empty);
		});

		test(`${name} keeps errors on stderr with a non-zero exit code`, async () => {
			await run([...args, "--json"], { error: "Unauthorized" }, 401);
			expect(stdout).toBe("");
			expect(stderr).toContain("Unauthorized");
			expect(process.exitCode).toBe(1);
		});

		for (const [kind, body, contentType] of [
			["malformed JSON", '{"items":', "application/json"],
			["a non-JSON page", "<html>Sign in</html>", "text/html"],
			["JSON without items", '{"ok":true}', "application/json"],
		] as const) {
			test(`${name} rejects a 200 with ${kind}`, async () => {
				const headers = { "content-type": contentType };
				await run([...args, "--json"], new Response(body, { headers }));
				expect(stdout).toBe("");
				expect(stderr).toContain("Unexpected response");
				expect(stderr).not.toContain(body);
				expect(process.exitCode).toBe(1);
			});
		}

		test(`${name} without the flag still prints text`, async () => {
			await run([...args], response);
			expect(stdout).toContain("TITLE");
			await run([...args], empty);
			expect(stdout.endsWith(emptyText)).toBe(true);
		});
	}
});
