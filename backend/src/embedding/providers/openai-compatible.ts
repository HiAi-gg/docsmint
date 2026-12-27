/**
 * Generic OpenAI-compatible embedding provider.
 * Works with any service that exposes an OpenAI-style /embeddings endpoint
 * (OpenAI, OpenRouter, Voyage, local Ollama, etc.).
 */

import { EMBEDDING_DIMENSIONS } from "../utils";
import { EmbeddingCooldown, providerGuard } from "./cooldown";

interface OpenAICompatibleEmbeddingResponse {
	data: Array<{ embedding: number[] }>;
}

/**
 * Get an embedding vector from any OpenAI-compatible API.
 * @param text - Text to embed
 * @param baseUrl - Base URL of the embeddings API (e.g. https://api.openai.com/v1)
 * @param apiKey - API key (omit or pass empty string for unauthenticated local servers)
 * @param model - Model name to use for embedding
 * @returns number[] of length 1024
 */
export async function getOpenAICompatibleEmbedding(
	text: string,
	baseUrl: string,
	apiKey: string,
	model: string,
	timeoutMs: number,
): Promise<number[]> {
	const url = `${baseUrl.replace(/\/$/, "")}/embeddings`;

	const fail = providerGuard(url, apiKey, model);
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), timeoutMs);

	const headers: Record<string, string> = {
		"Content-Type": "application/json",
	};
	if (apiKey) {
		headers.Authorization = `Bearer ${apiKey}`;
	}

	try {
		const response = await fetch(url, {
			method: "POST",
			redirect: "error",
			headers,
			body: JSON.stringify({
				model,
				input: text,
				dimensions: EMBEDDING_DIMENSIONS,
			}),
			signal: controller.signal,
		});

		if (!response.ok) {
			const body = await response.text().catch(() => "unknown");
			fail(response.status, body, response.headers.get("retry-after"));
		}

		const data = (await response.json()) as OpenAICompatibleEmbeddingResponse;
		const embedding = data.data?.[0]?.embedding;

		if (!Array.isArray(embedding) || embedding.length === 0) {
			throw new Error(
				"OpenAI-compatible provider returned empty or invalid embedding",
			);
		}

		if (embedding.length !== EMBEDDING_DIMENSIONS) {
			throw new Error(
				`OpenAI-compatible provider returned ${embedding.length} dimensions; expected ${EMBEDDING_DIMENSIONS}`,
			);
		}

		return embedding;
	} catch (err) {
		if (err instanceof Error && err.name === "AbortError") {
			throw new Error(
				`OpenAI-compatible embedding timed out after ${timeoutMs}ms`,
			);
		}
		if (
			err instanceof EmbeddingCooldown ||
			(err instanceof Error &&
				/^OpenAI-compatible (embedding failed: [0-9]{3}$|provider returned)/.test(
					err.message,
				))
		)
			throw err;
		throw new Error("Embedding request failed or returned invalid JSON");
	} finally {
		clearTimeout(timeout);
	}
}
