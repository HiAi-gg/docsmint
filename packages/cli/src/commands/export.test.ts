import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const markdown = "# Café 日本語\n\nBody without a trailing newline.";
const entrypoint = fileURLToPath(new URL("../index.ts", import.meta.url));
let root: string;
let preload: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "docsmint-export-"));
	preload = join(root, "fetch-stub.ts");
	writeFileSync(
		preload,
		`globalThis.fetch = async (input, options) => {
			if (String(input) !== "https://docs.example.test/api/documents/example/export" ||
				options?.method !== "GET" ||
				new Headers(options?.headers).get("Accept") !== "text/markdown") {
				throw new Error("Unexpected export request");
			}
			return process.env.EXPORT_STATUS === "401"
				? new Response("Unauthorized", { status: 401 })
				: new Response(${JSON.stringify(markdown)}, {
					headers: { "content-type": "text/markdown; charset=utf-8" },
				});
		};`,
	);
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function runExport(args: string[] = [], status = "200") {
	const result = Bun.spawnSync({
		cmd: [process.execPath, "--no-env-file", "--preload", preload, entrypoint, "export", "example", ...args],
		cwd: root,
		env: {
			HOME: root,
			USERPROFILE: root,
			HIAI_DOCS_URL: "https://docs.example.test",
			HIAI_DOCS_API_KEY: "",
			EXPORT_STATUS: status,
		},
		stdin: "ignore",
		stdout: "pipe",
		stderr: "pipe",
	});
	return result;
}

describe("CLI Markdown export", () => {
	test("writes exact Markdown bytes to stdout", () => {
		const result = runExport();
		expect(result.exitCode).toBe(0);
		expect(result.stdout).toEqual(Buffer.from(markdown, "utf8"));
		expect(result.stderr.toString()).toBe("");
	});

	test("writes a new output file without a warning", () => {
		const file = join(root, "new.md");
		const result = runExport(["--output", file]);
		expect(result.exitCode).toBe(0);
		expect(readFileSync(file)).toEqual(Buffer.from(markdown, "utf8"));
		expect(result.stderr.toString()).toBe("");
	});

	test("replaces an existing file and warns on stderr", () => {
		const file = join(root, "existing.md");
		writeFileSync(file, "Previous copy");
		const result = runExport(["--output", file]);
		expect(result.exitCode).toBe(0);
		expect(readFileSync(file)).toEqual(Buffer.from(markdown, "utf8"));
		expect(result.stderr.toString()).toBe(`Overwriting ${file}\n`);
	});

	test("preserves the previous file when the server returns HTTP 401", () => {
		const file = join(root, "existing.md");
		const previous = Buffer.from("Previous copy\n");
		writeFileSync(file, previous);
		const result = runExport(["--output", file], "401");
		expect(result.exitCode).not.toBe(0);
		expect(result.stdout.toString()).toBe("");
		expect(result.stderr.toString()).toContain("Unauthorized");
		expect(result.stderr.toString()).not.toContain("Overwriting");
		expect(readFileSync(file)).toEqual(previous);
	});
});
