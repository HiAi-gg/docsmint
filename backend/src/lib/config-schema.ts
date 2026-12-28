import { z } from "zod";
import {
	OPENROUTER_PUBLIC_BASE_URL,
	OPENROUTER_PUBLIC_EXPANSION_MODELS,
	OPENROUTER_PUBLIC_RERANK_MODELS,
} from "./openrouter-public-matrix";

const adminApiKeyPlaceholder =
	/^(?:change[-_ ]?me|changeme|your[-_ ]?api[-_ ]?key)(?:\b|[-_ ])/i;

// Single source of truth for the runtime environment schema.
//
// This module is intentionally free of side effects (no `process.env`
// parsing, no logger calls, no `process.exit`) so it can be imported by
// tests without running the bootstrap that `config.ts` performs. `config.ts`
// imports this schema and applies the parse-at-load + warn-on-defaults
// behavior on top of it.
export const envSchema = z
	.object({
		DATABASE_URL: z
			.string()
			.default("postgresql://hiai_app:changeme@localhost:5437/hiai_docs"),
		REDIS_URL: z.string().default("redis://localhost:6384"),
		AI_PROVIDER: z.enum(["openrouter", "ollama"]).default("openrouter"),
		OLLAMA_PORT: z.coerce.number().int().min(1).max(65535).default(11_434),
		EMBEDDING_OLLAMA_URL: z.preprocess(
			(value) => (value === "" ? undefined : value),
			z.string().url().optional(),
		),
		QUEUE_PREPARE_CONCURRENCY: z.coerce
			.number()
			.int()
			.min(1)
			.max(64)
			.default(2),
		QUEUE_EMBED_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(3),
		QUEUE_GRAPH_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(2),
		QUEUE_SUMMARY_CONCURRENCY: z.coerce
			.number()
			.int()
			.min(1)
			.max(64)
			.default(1),
		QUEUE_FINALIZE_CONCURRENCY: z.coerce
			.number()
			.int()
			.min(1)
			.max(64)
			.default(2),
		QUEUE_EMBED_BATCH_SIZE: z.coerce.number().int().min(1).max(32).default(5),
		QUEUE_MAX_ACTIVE_BATCHES_PER_DOCUMENT: z.coerce
			.number()
			.int()
			.min(1)
			.max(32)
			.default(2),
		QUEUE_MAX_ACTIVE_PREPARE_PER_OWNER: z.coerce
			.number()
			.int()
			.min(1)
			.max(32)
			.default(2),
		QUEUE_MAX_ACTIVE_EMBED_PER_OWNER: z.coerce
			.number()
			.int()
			.min(1)
			.max(32)
			.default(4),
		QUEUE_MAX_ACTIVE_GRAPH_PER_OWNER: z.coerce
			.number()
			.int()
			.min(1)
			.max(32)
			.default(1),
		QUEUE_JOB_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
		QUEUE_RETRY_BASE_DELAY_MS: z.coerce
			.number()
			.int()
			.min(100)
			.max(300_000)
			.default(1_000),
		QUEUE_RECOVERY_STALE_AFTER_MS: z.coerce
			.number()
			.int()
			.min(1_000)
			.max(86_400_000)
			.default(120_000),
		QUEUE_COMPLETED_RETENTION_COUNT: z.coerce
			.number()
			.int()
			.min(0)
			.max(100_000)
			.default(1_000),
		QUEUE_FAILED_RETENTION_COUNT: z.coerce
			.number()
			.int()
			.min(0)
			.max(100_000)
			.default(5_000),
		QUEUE_SHUTDOWN_GRACE_MS: z.coerce
			.number()
			.int()
			.min(1_000)
			.max(300_000)
			.default(30_000),
		PROVIDER_LIMITER_MODE: z
			.enum(["disabled", "local", "remote"])
			.default("remote"),
		PROVIDER_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(4),
		PROVIDER_REQUESTS_PER_MINUTE: z.coerce
			.number()
			.int()
			.min(0)
			.max(100_000)
			.default(0),
		PROVIDER_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
		PROVIDER_RETRY_BASE_DELAY_MS: z.coerce
			.number()
			.int()
			.min(1)
			.max(300_000)
			.default(250),
		PROVIDER_CIRCUIT_FAILURE_THRESHOLD: z.coerce
			.number()
			.int()
			.min(1)
			.max(100)
			.default(5),
		PROVIDER_CIRCUIT_COOLDOWN_MS: z.coerce
			.number()
			.int()
			.min(1_000)
			.max(3_600_000)
			.default(30_000),
		STORAGE_ENDPOINT: z.string().default("localhost"),
		STORAGE_PORT: z.coerce.number().default(50702),
		STORAGE_PUBLIC_ENDPOINT: z.string().default("localhost"),
		STORAGE_PUBLIC_PORT: z.coerce.number().default(50702),
		STORAGE_ACCESS_KEY: z.string().default("hiai-docs"),
		STORAGE_SECRET_KEY: z.string().default("change-me-to-random-32-chars"),
		STORAGE_BUCKET: z.string().default("hiai-docs"),
		STORAGE_REGION: z.string().default("us-east-1"),
		STORAGE_FORCE_PATH_STYLE: z
			.string()
			.optional()
			.default("true")
			.transform((v) => v === "true"),
		/** Canonical server-to-server S3 endpoint; legacy host/port fields remain compatible. */
		STORAGE_INTERNAL_ENDPOINT_URL: z.string().url().optional(),
		/** Canonical browser-visible S3 endpoint used only while presigning. */
		STORAGE_PUBLIC_ENDPOINT_URL: z.string().url().optional(),
		BETTER_AUTH_SECRET: z
			.string()
			.min(1, "BETTER_AUTH_SECRET must not be empty")
			.default("change-me-to-random-32-chars")
			.refine(
				(val) =>
					process.env.NODE_ENV !== "production" ||
					val !== "change-me-to-random-32-chars",
				"BETTER_AUTH_SECRET must be set in production",
			),
		// CSRF: dedicated signing key — must NOT equal BETTER_AUTH_SECRET
		CSRF_SECRET: z
			.string()
			.min(1, "CSRF_SECRET must not be empty")
			.default("change-me-to-random-32-chars")
			.refine(
				(val) =>
					process.env.NODE_ENV !== "production" ||
					val !== "change-me-to-random-32-chars",
				"CSRF_SECRET must be set in production",
			),
		// Webhook: dedicated HMAC key — must NOT equal STORAGE_SECRET_KEY
		WEBHOOK_SECRET: z
			.string()
			.min(1, "WEBHOOK_SECRET must not be empty")
			.default("change-me-to-random-32-chars")
			.refine(
				(val) =>
					process.env.NODE_ENV !== "production" ||
					val !== "change-me-to-random-32-chars",
				"WEBHOOK_SECRET must be set in production",
			),
		BETTER_AUTH_URL: z.string().default("http://localhost:50700"),
		CORS_ORIGINS: z.string().optional(),
		TRUSTED_ORIGINS: z.string().optional(),
		WEB_PORT: z.coerce.number().default(50701),
		EMBEDDING_BASE_URL: z.string().optional(),
		EMBEDDING_API_KEY: z.string().optional(),
		EMBEDDING_MODEL: z.string().optional(),
		// Shared OpenRouter credential used by the preconfigured public profile.
		// Explicit EMBEDDING_*_API_KEY values still take precedence, so Ollama and
		// other local providers remain valid without an API key.
		OPENROUTER_API_KEY: z.string().optional(),
		// Local models may need tens of seconds to swap into memory. Keep this
		// configurable so a cold Ollama load does not silently become a zero vector.
		EMBEDDING_TIMEOUT_MS: z.coerce
			.number()
			.int()
			.min(1_000)
			.max(300_000)
			.default(20_000),
		EMBEDDING_FALLBACK_BASE_URL: z.string().optional(),
		EMBEDDING_FALLBACK_API_KEY: z.string().optional(),
		EMBEDDING_FALLBACK_MODEL: z.string().optional(),
		EMBEDDING_FALLBACK_2_BASE_URL: z.string().optional(),
		EMBEDDING_FALLBACK_2_API_KEY: z.string().optional(),
		EMBEDDING_FALLBACK_2_MODEL: z.string().optional(),
		MCP_HTTP_ENABLED: z
			.enum(["true", "false"])
			.default("true")
			.transform((value) => value === "true"),
		PUBLIC_APP_URL: z.preprocess(
			(value) => (value === "" ? undefined : value),
			z
				.string()
				.url()
				.refine(
					(value) => ["http:", "https:"].includes(new URL(value).protocol),
					"PUBLIC_APP_URL must use HTTP or HTTPS",
				)
				.optional(),
		),
		DOCSMINT_TRUSTED_PROXIES: z.string().default(""),
		API_PORT: z.coerce.number().default(50700),
		NODE_ENV: z
			.enum(["development", "production", "test"])
			.default("development"),
		LOG_LEVEL: z
			.enum(["trace", "debug", "info", "warn", "error", "fatal"])
			.default("info"),
		HIAI_DOCS_API_KEY: z
			.string()
			.trim()
			.optional()
			.default("")
			.transform((value) => value || undefined)
			.refine(
				(value) =>
					process.env.NODE_ENV !== "production" ||
					(!!value && !adminApiKeyPlaceholder.test(value)),
				"HIAI_DOCS_API_KEY must be set to a non-placeholder value in production",
			),
		API_KEY_ENCRYPTION_SECRET: z
			.string()
			.min(32, "API_KEY_ENCRYPTION_SECRET must be at least 32 characters")
			.default("change-me-to-random-32-chars-long")
			.refine(
				(value) =>
					process.env.NODE_ENV !== "production" ||
					value !== "change-me-to-random-32-chars-long",
				"API_KEY_ENCRYPTION_SECRET must be set in production",
			),
		OWNER_ID: z.string().uuid().default("00000000-0000-4000-8000-000000000001"),
		DOCSMINT_ATTACHMENT_WEBP_ENABLED: z
			.enum(["true", "false"])
			.default("false")
			.transform((value) => value === "true"),
		DOCSMINT_WORKSPACE_ENABLED: z
			.string()
			.optional()
			.default("false")
			.transform((value) => value === "true"),
		DOCSMINT_WORKSPACE_ISSUER: z.string().trim().optional(),
		DOCSMINT_WORKSPACE_SECRET: z.string().optional(),
		DOCSMINT_WORKSPACE_CLOCK_SKEW_SECONDS: z.coerce
			.number()
			.int()
			.min(0)
			// Must match the verifier's frozen maximum.
			.max(5)
			.default(5),
		// Number of auto-saved (non-snapshot) versions to retain per document.
		// Snapshots are never pruned. Default 50.
		VERSION_RETENTION_COUNT: z.coerce.number().default(50),
		// Number of days a soft-deleted document remains restorable. OSS keeps
		// the policy configurable; 30 days is only the safe default.
		DOCUMENT_TRASH_RETENTION_DAYS: z.coerce
			.number()
			.int()
			.min(0)
			.max(3650)
			.default(30),
		// Maximum attachment (image) size in MB enforced by the presigned-upload
		// endpoints. Default 25 MB — well above the legacy 10 MB ceiling but
		// still small enough to bound SeaweedFS storage exposure from a single
		// authenticated user. The legacy POST /documents/:id/attachments route
		// keeps its own 10 MB cap to preserve backwards compatibility.
		ATTACHMENT_MAX_SIZE_MB: z.coerce.number().int().min(1).max(500).default(25),
		// Presigned PUT URL lifetime in seconds. Default 15 min — enough for a
		// slow residential upload of a 25 MB image but short enough that a
		// leaked URL becomes useless quickly.
		ATTACHMENT_PRESIGN_EXPIRY_SECONDS: z.coerce
			.number()
			.int()
			.min(60)
			.max(3600)
			.default(900),
		// Chunking (optional, defaults: 500 tokens, 50 overlap)
		CHUNK_TARGET_TOKENS: z.coerce
			.number()
			.int()
			.min(100)
			.max(2000)
			.default(500),
		CHUNK_OVERLAP_TOKENS: z.coerce.number().int().min(0).max(500).default(50),
		// Apache AGE (GraphRAG) lives in the same database as the rest of
		// the data, so there is no separate AGE connection string. The
		// presence of the `age` extension in the shared database is
		// detected at runtime by `lib/graph/init.ts` and graph features
		// degrade gracefully if the extension is missing.
		// GraphRAG is part of the normal retrieval path. Missing AGE or provider
		// configuration still degrades safely at runtime, while these defaults
		// ensure a configured graph is never silently bypassed.
		GRAPH_EXTRACT_ENABLED: z
			.string()
			.optional()
			.default("true")
			.transform((v) => v === "true"),
		GRAPH_SEARCH_ENABLED: z
			.string()
			.optional()
			.default("true")
			.transform((v) => v === "true"),
		// LLM used by entity extraction. It never inherits the embedding model.
		GRAPH_EXTRACT_MODEL: z.string().optional(),
		// Optional OpenAI-compatible reasoning control. Ollama Qwen3 models need
		// `none` here so the response token budget is spent on the JSON payload
		// instead of a reasoning trace. Omitted by default for providers/models
		// that do not support the field.
		GRAPH_EXTRACT_REASONING_EFFORT: z.preprocess(
			(value) => (value === "" ? undefined : value),
			z.enum(["none", "low", "medium", "high", "max"]).optional(),
		),
		GRAPH_EXTRACT_TIMEOUT_MS: z.coerce
			.number()
			.int()
			.min(1_000)
			.max(300_000)
			.default(30_000),
		// Base URL for the LLM that performs entity extraction. This endpoint
		// MUST accept OpenAI-compatible chat completion requests
		// (POST {url}/chat/completions). When absent, extraction is disabled.
		GRAPH_EXTRACT_BASE_URL: z.string().optional(),
		// API key for the entity extraction LLM. Optional for the preconfigured
		// OpenRouter profile (which may use OPENROUTER_API_KEY); custom/local
		// endpoints must provide this dedicated key and never inherit an embedding
		// provider credential.
		GRAPH_EXTRACT_API_KEY: z.string().optional(),
		// Fallback LLM for entity extraction.
		GRAPH_EXTRACT_FALLBACK_BASE_URL: z.string().optional(),
		GRAPH_EXTRACT_FALLBACK_API_KEY: z.string().optional(),
		GRAPH_EXTRACT_FALLBACK_MODEL: z.string().optional(),
		GRAPH_EXTRACT_FALLBACK_2_BASE_URL: z.string().optional(),
		GRAPH_EXTRACT_FALLBACK_2_API_KEY: z.string().optional(),
		GRAPH_EXTRACT_FALLBACK_2_MODEL: z.string().optional(),
		// Minimum confidence (0.0–1.0) for entities to be persisted. Entities
		// extracted by the LLM with confidence strictly below this threshold are
		// dropped during parsing — they still count as cache misses but never
		// reach AGE. Default 0.5 keeps moderate-confidence extractions while
		// discarding speculative ones.
		GRAPH_EXTRACT_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.5),
		// Adaptive multilingual query expansion. The public profile uses the same
		// OpenRouter credential as embeddings and GraphRAG; custom endpoints only
		// receive an explicitly configured provider key.
		SEARCH_EXPANSION_ENABLED: z
			.string()
			.optional()
			.default("true")
			.transform((v) => v === "true"),
		SEARCH_EXPANSION_BASE_URL: z.string().default(OPENROUTER_PUBLIC_BASE_URL),
		SEARCH_EXPANSION_API_KEY: z.string().optional(),
		SEARCH_EXPANSION_MODEL: z
			.string()
			.default(OPENROUTER_PUBLIC_EXPANSION_MODELS.primary),
		SEARCH_EXPANSION_FALLBACK_BASE_URL: z
			.string()
			.default(OPENROUTER_PUBLIC_BASE_URL),
		SEARCH_EXPANSION_FALLBACK_API_KEY: z.string().optional(),
		SEARCH_EXPANSION_FALLBACK_MODEL: z
			.string()
			.default(OPENROUTER_PUBLIC_EXPANSION_MODELS.fallback),
		SEARCH_EXPANSION_FALLBACK_2_BASE_URL: z
			.string()
			.default(OPENROUTER_PUBLIC_BASE_URL),
		SEARCH_EXPANSION_FALLBACK_2_API_KEY: z.string().optional(),
		SEARCH_EXPANSION_FALLBACK_2_MODEL: z
			.string()
			.default(OPENROUTER_PUBLIC_EXPANSION_MODELS.fallback_2),
		SEARCH_TRANSLATED_CATEGORY_MATCH: z
			.enum(["lexical", "hybrid"])
			.default("lexical"),
		SEARCH_CATALOG_INDEX_SCOPE: z
			.string()
			.default("")
			.refine(
				(value) =>
					!value ||
					(value.split(":").length === 3 &&
						value.split(":").every((id) => z.uuid().safeParse(id).success)),
			),
		SEARCH_TRANSLATED_LEXICAL_CATEGORY_IDS: z
			.string()
			.default("")
			.transform((value) =>
				value
					.split(",")
					.map((id) => id.trim().toLowerCase())
					.filter(Boolean),
			)
			.pipe(z.array(z.uuid())),
		SEARCH_RERANK_ENABLED: z
			.string()
			.optional()
			.default("true")
			.transform((v) => v === "true"),
		SEARCH_RERANK_BASE_URL: z.string().default(OPENROUTER_PUBLIC_BASE_URL),
		SEARCH_RERANK_API_KEY: z.string().optional(),
		SEARCH_RERANK_MODEL: z
			.string()
			.default(OPENROUTER_PUBLIC_RERANK_MODELS.primary),
		SEARCH_RERANK_FALLBACK_BASE_URL: z
			.string()
			.default(OPENROUTER_PUBLIC_BASE_URL),
		SEARCH_RERANK_FALLBACK_API_KEY: z.string().optional(),
		SEARCH_RERANK_FALLBACK_MODEL: z
			.string()
			.default(OPENROUTER_PUBLIC_RERANK_MODELS.fallback),
		SEARCH_RERANK_FALLBACK_2_BASE_URL: z
			.string()
			.default(OPENROUTER_PUBLIC_BASE_URL),
		SEARCH_RERANK_FALLBACK_2_API_KEY: z.string().optional(),
		SEARCH_RERANK_FALLBACK_2_MODEL: z
			.string()
			.default(OPENROUTER_PUBLIC_RERANK_MODELS.fallback_2),
		SEARCH_RERANK_TIMEOUT_MS: z.coerce
			.number()
			.int()
			.min(250)
			.max(30_000)
			.default(3_000),
		SEARCH_RERANK_TOP_N: z.coerce.number().int().min(1).max(100).default(20),
		SEARCH_RERANK_MAX_CHARS: z.coerce
			.number()
			.int()
			.min(120)
			.max(8_000)
			.default(1_500),
		SEARCH_RERANK_GRAPH_POSITION: z.enum(["before", "after"]).default("after"),
		SEARCH_EXPANSION_TIMEOUT_MS: z.coerce
			.number()
			.int()
			.min(1_000)
			.max(300_000)
			.default(6_000),
		SEARCH_VECTOR_PROVIDER_TIMEOUT_MS: z.coerce
			.number()
			.int()
			.min(250)
			.max(30_000)
			.default(2_500),
		SEARCH_EXPANSION_CACHE_TTL_SECONDS: z.coerce
			.number()
			.int()
			.min(0)
			.max(2_592_000)
			.default(86_400),
		SEARCH_EXPANSION_MAX_VARIANTS: z.coerce
			.number()
			.int()
			.min(1)
			.max(100)
			.default(12),
		SEARCH_EXPANSION_ESTIMATED_COST_MICROUNITS: z.coerce
			.number()
			.int()
			.min(0)
			.default(0),
		SEARCH_RRF_K: z.coerce.number().int().min(1).default(60),
		SEARCH_EXACT_BOOST: z.coerce.number().min(0).max(1).default(0.02),
		SEARCH_CHANNEL_AGREEMENT_BOOST: z.coerce
			.number()
			.min(0)
			.max(1)
			.default(0.01),
		SEARCH_GRAPH_MAX_CONTRIBUTION: z.coerce
			.number()
			.min(0)
			.max(1)
			.default(0.03),
		SEARCH_VECTOR_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.35),
		SEARCH_FUZZY_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.25),
		SEARCH_MIN_CHANNEL_AGREEMENT: z.coerce
			.number()
			.int()
			.min(1)
			.max(10)
			.default(2),
		SEARCH_GRAPH_SEED_LIMIT: z.coerce
			.number()
			.int()
			.min(1)
			.max(100)
			.default(10),
		SEARCH_GRAPH_MAX_HOPS: z.coerce.number().int().min(1).max(3).default(2),
		SEARCH_GRAPH_RESULT_LIMIT: z.coerce
			.number()
			.int()
			.min(1)
			.max(100)
			.default(20),
		// Hybrid search weights — applied to the merged text + semantic score.
		// Both must be in [0, 1]; defaults preserve the historical 0.4 text /
		// 0.6 semantic balance from the README contract.
		// When `false`, admin reindex endpoints require an explicit `?ownerId=`
		// query parameter. When `true` (default, backward-compatible), they are
		// cross-tenant and the ownerId parameter is optional.
		ADMIN_CROSS_TENANT: z
			.string()
			.optional()
			.default("true")
			.transform((v) => v === "true"),
		HYBRID_TEXT_WEIGHT: z.coerce.number().min(0).max(1).default(0.4),
		HYBRID_SEMANTIC_WEIGHT: z.coerce.number().min(0).max(1).default(0.6),
		// Metadata-triggered re-embed batch caps. When a folder / category /
		// tag is renamed or deleted, every affected document needs a fresh
		// embedding because the preamble includes those names. The cap
		// bounds how many docs can be re-embedded in a single tick so a
		// rename of a mega-folder doesn't spike embedding costs. Set to 0
		// to disable the cap (process everything in one go - not recommended
		// for production with >10k docs per folder).
		FOLDER_REEMBED_BATCH_SIZE: z.coerce.number().int().min(0).default(100),
		CATEGORY_REEMBED_BATCH_SIZE: z.coerce.number().int().min(0).default(100),
		TAG_REEMBED_BATCH_SIZE: z.coerce.number().int().min(0).default(500),
		// Smart re-embed triggers. When a document is edited, the diff
		// between the new content and the previously embedded version is
		// measured in (word_changes, char_changes). If the change exceeds
		// either threshold, the document is queued for re-embedding.
		// REEMBED_MAX_IDLE_HOURS bounds staleness — a document that hasn't
		// been re-embedded for longer than this is eligible for a refresh
		// even if the diff is small (handles gradual drift + model upgrades).
		// Defaults: 20 words, 100 chars, 24h idle.
		REEMBED_MIN_WORD_CHANGES: z.coerce.number().int().min(0).default(20),
		REEMBED_MIN_CHAR_CHANGES: z.coerce.number().int().min(0).default(100),
		REEMBED_MAX_IDLE_HOURS: z.coerce.number().min(0).default(24),
		// Re-embed cron tick frequencies (in minutes). The metadata cron
		// runs much more frequently than the content cron because metadata
		// extractions are cheap and the staleness window for them is short.
		// Default 15 min for content, 1 min for metadata.
		REEMBED_CRON_INTERVAL_MINUTES: z.coerce.number().int().min(0).default(15),
		METADATA_REEMBED_CRON_INTERVAL_MINUTES: z.coerce
			.number()
			.int()
			.min(0)
			.default(1),
	})
	.superRefine((value, ctx) => {
		if (value.NODE_ENV === "production") {
			const publicEndpoint = value.STORAGE_PUBLIC_ENDPOINT_URL;
			const parsed =
				publicEndpoint && URL.canParse(publicEndpoint)
					? new URL(publicEndpoint)
					: undefined;
			// The quickstart runs the production image on one machine without
			// TLS. Loopback traffic never leaves that machine.
			const isLoopbackHttp =
				parsed?.protocol === "http:" &&
				["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
			if (parsed?.protocol !== "https:" && !isLoopbackHttp) {
				ctx.addIssue({
					code: "custom",
					path: ["STORAGE_PUBLIC_ENDPOINT_URL"],
					message:
						"STORAGE_PUBLIC_ENDPOINT_URL must be an HTTPS URL in production, except on localhost",
				});
			}
		}
		if (value.DOCSMINT_WORKSPACE_ENABLED) {
			if (!value.DOCSMINT_WORKSPACE_ISSUER) {
				ctx.addIssue({
					code: "custom",
					path: ["DOCSMINT_WORKSPACE_ISSUER"],
					message:
						"DOCSMINT_WORKSPACE_ISSUER is required when workspace context is enabled",
				});
			}
			if (!value.DOCSMINT_WORKSPACE_SECRET) {
				ctx.addIssue({
					code: "custom",
					path: ["DOCSMINT_WORKSPACE_SECRET"],
					message:
						"DOCSMINT_WORKSPACE_SECRET is required when workspace context is enabled",
				});
			}
		}
	});
