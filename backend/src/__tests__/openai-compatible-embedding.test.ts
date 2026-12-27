import { afterEach, describe, expect, test } from "bun:test";

import { getOpenAICompatibleEmbedding } from "../embedding/providers/openai-compatible";
import { EMBEDDING_DIMENSIONS } from "../embedding/utils";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

function embeddingResponse(embedding: number[], status = 200): Response {
	return new Response(JSON.stringify({ data: [{ embedding }] }), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

describe("OpenAI-compatible embedding provider dimensions", () => {
	test("requests and returns exactly 1024 dimensions", async () => {
		let requestBody: Record<string, unknown> | undefined;
		const vector = Array.from(
			{ length: EMBEDDING_DIMENSIONS },
			(_, index) => index,
		);

		globalThis.fetch = (async (_input, init) => {
			requestBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
			return embeddingResponse(vector);
		}) as typeof globalThis.fetch;

		const result = await getOpenAICompatibleEmbedding(
			"test text",
			"https://example.test/v1",
			"test-key",
			"test-embedding-model",
			5_000,
		);

		expect(requestBody).toEqual({
			model: "test-embedding-model",
			input: "test text",
			dimensions: EMBEDDING_DIMENSIONS,
		});
		expect(result).toEqual(vector);
		expect(result).toHaveLength(EMBEDDING_DIMENSIONS);
	});

	test("rejects providers that ignore the requested dimensions", async () => {
		globalThis.fetch = (async () =>
			embeddingResponse(
				Array.from({ length: 1_536 }, () => 0),
			)) as unknown as typeof globalThis.fetch;

		await expect(
			getOpenAICompatibleEmbedding(
				"test text",
				"https://example.test/v1",
				"",
				"test-embedding-model",
				5_000,
			),
		).rejects.toThrow(
			"OpenAI-compatible provider returned 1536 dimensions; expected 1024",
		);
	});
});

test("exhausted key pauses both models without logging provider text, independent key still works", async () => {
	let calls = 0;
	globalThis.fetch = (async () =>
		++calls === 1
			? new Response(
					'{"error":{"message":"API key limit exceeded: do-not-log"}}',
					{ status: 403 },
				)
			: embeddingResponse(Array(1024).fill(1))) as unknown as typeof fetch;
	const embed = (key: string, model: string) =>
		getOpenAICompatibleEmbedding(
			"test",
			"https://quota.example/v1",
			key,
			model,
			500,
		);
	await expect(embed("a", "primary")).rejects.toThrow(
		/^Embedding provider HTTP 403, retry in \d+ms$/,
	);
	await expect(embed("a", "fallback")).rejects.toThrow("HTTP 403");
	expect(calls).toBe(1);
	expect(await embed("b", "fallback")).toHaveLength(1024);
	expect(calls).toBe(2);
});
test("temporary provider overload respects Retry-After and permits other models", async () => {
	let calls = 0;
	globalThis.fetch = (async () =>
		++calls === 1
			? new Response("busy", { status: 429, headers: { "retry-after": "4" } })
			: embeddingResponse(Array(1024).fill(1))) as unknown as typeof fetch;
	const embed = (model: string) =>
		getOpenAICompatibleEmbedding(
			"test",
			"https://busy.example/v1",
			"a",
			model,
			500,
		);
	await expect(embed("primary")).rejects.toThrow("4000ms");
	await expect(embed("primary")).rejects.toThrow("HTTP 429");
	expect(await embed("fallback")).toHaveLength(1024);
	expect(calls).toBe(2);
});
