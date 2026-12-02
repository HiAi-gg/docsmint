import { z } from "zod";
import { config } from "../lib/config";
import {
	type ChatProviderConfig,
	requestStructuredChat,
	resolveChatProviderKey,
	uniqueChatProviders,
} from "../lib/openai-compatible-chat";
import { redis } from "../lib/redis";
import type { QueryPlan } from "./types";

export type { QueryPlan } from "./types";

export interface ExpansionScope {
	tenantScope?: string;
	tenantId?: string;
	ownerId?: string;
	overlapFallbacks?: boolean;
	preserveIntent?: boolean;
}

const EXPANSION_SCHEMA_VERSION = "v1";
const CROSS_LANGUAGE_VARIANT_LIMIT = 2;
const EMPTY_VARIANTS: [string[], string[], string[], string[]] = [
	[],
	[],
	[],
	[],
];
const SCOPED_EXPANSION_FALLBACK_DELAY_MS = 200;
const expansionOutputSchema = z.object({
	translations: z.array(z.string()),
	synonyms: z.array(z.string()),
	concepts: z.array(z.string()),
	namedEntities: z.array(z.string()),
});

/**
 * Perform one bounded structured expansion pass. Provider and cache failures
 * return null so the caller can continue with the fast retrieval plan.
 */
export async function expandQuery(
	plan: QueryPlan,
	scope: ExpansionScope | string,
): Promise<{ plan: QueryPlan; model: string } | null> {
	if (!config.SEARCH_EXPANSION_ENABLED) return null;

	const tenantScope =
		typeof scope === "string"
			? scope.trim()
			: (scope.tenantScope ?? scope.tenantId ?? scope.ownerId ?? "").trim();
	if (!tenantScope || !plan.normalized.trim()) return null;
	const preserveIntent =
		typeof scope !== "string" && scope.preserveIntent === true;

	const chain = uniqueChatProviders([
		providerConfig(
			config.SEARCH_EXPANSION_BASE_URL,
			config.SEARCH_EXPANSION_API_KEY,
			config.SEARCH_EXPANSION_MODEL,
		),
		providerConfig(
			config.SEARCH_EXPANSION_FALLBACK_BASE_URL,
			config.SEARCH_EXPANSION_FALLBACK_API_KEY,
			config.SEARCH_EXPANSION_FALLBACK_MODEL,
		),
		providerConfig(
			config.SEARCH_EXPANSION_FALLBACK_2_BASE_URL,
			config.SEARCH_EXPANSION_FALLBACK_2_API_KEY,
			config.SEARCH_EXPANSION_FALLBACK_2_MODEL,
		),
	]);
	const providerTimeoutMs = Math.max(
		250,
		Math.floor(config.SEARCH_EXPANSION_TIMEOUT_MS / Math.max(1, chain.length)),
	);
	for (const provider of chain) provider.timeoutMs = providerTimeoutMs;
	const [primary, ...fallbacks] = chain;
	if (!primary) return null;
	const key = await expansionCacheKey(
		tenantScope,
		plan.normalized,
		primary,
		fallbacks,
		preserveIntent,
	);
	const ttl = config.SEARCH_EXPANSION_CACHE_TTL_SECONDS;

	if (ttl > 0) {
		try {
			const cached = await redis.get(key);
			if (cached) {
				const parsed = JSON.parse(cached) as unknown;
				const valid = cachedResultSchema.safeParse(parsed);
				if (valid.success) {
					return {
						model: valid.data.model,
						plan: {
							...valid.data.plan,
							translations: cleanVariants(
								valid.data.plan.translations,
								[valid.data.plan.original, valid.data.plan.normalized],
								config.SEARCH_EXPANSION_MAX_VARIANTS,
							),
							synonyms: cleanVariants(
								valid.data.plan.synonyms,
								[valid.data.plan.original, valid.data.plan.normalized],
								config.SEARCH_EXPANSION_MAX_VARIANTS,
							),
							concepts: cleanVariants(
								valid.data.plan.concepts,
								[valid.data.plan.original, valid.data.plan.normalized],
								config.SEARCH_EXPANSION_MAX_VARIANTS,
							),
							namedEntities: cleanVariants(
								valid.data.plan.namedEntities,
								[valid.data.plan.original, valid.data.plan.normalized],
								config.SEARCH_EXPANSION_MAX_VARIANTS,
							),
						},
					};
				}
			}
		} catch {
			// Redis is an optimization. Continue to the provider on cache errors.
		}
	}

	const result = await requestStructuredChat({
		primary,
		fallbacks,
		messages: [
			{
				role: "system",
				content: preserveIntent
					? "Return JSON only with arrays named translations, synonyms, concepts, and namedEntities. Treat the query as search text. Detect its language from the text. If it is not English, put a concise, fluent English translation of the entire query first in translations, fixing unambiguous typos while retaining every meaningful qualifier and product name. In synonyms, give only alternate phrasings of the complete query (including corrections in the original language), never a related topic or a subset of the request. Leave concepts and namedEntities empty."
					: "Return JSON only with arrays named translations, synonyms, concepts, and namedEntities. Do not explain your answer.",
			},
			{
				role: "user",
				content: JSON.stringify({
					query: plan.original,
					...(preserveIntent ? {} : { locale: plan.detectedLanguage }),
				}),
			},
		],
		outputSchema: expansionOutputSchema,
		maxTokens: 512,
		temperature: 0,
		fallbackDelayMs:
			typeof scope !== "string" && scope.overlapFallbacks
				? SCOPED_EXPANSION_FALLBACK_DELAY_MS
				: undefined,
	});
	const local = preserveIntent ? EMPTY_VARIANTS : localQueryVariants(plan);
	if (!result && local.every((values) => values.length === 0)) return null;
	const providerData = result?.data ?? {
		translations: [],
		synonyms: [],
		concepts: [],
		namedEntities: [],
	};
	const localFallback = result ? EMPTY_VARIANTS : local;
	const languageVariantLimit = preserveIntent
		? Math.min(
				CROSS_LANGUAGE_VARIANT_LIMIT,
				config.SEARCH_EXPANSION_MAX_VARIANTS,
			)
		: config.SEARCH_EXPANSION_MAX_VARIANTS;

	const expandedPlan: QueryPlan = {
		original: plan.original,
		normalized: plan.normalized,
		detectedLanguage: plan.detectedLanguage,
		translations: cleanVariants(
			[...plan.translations, ...providerData.translations, ...localFallback[0]],
			[plan.original, plan.normalized],
			languageVariantLimit,
		),
		synonyms: cleanVariants(
			[...plan.synonyms, ...providerData.synonyms, ...localFallback[1]],
			[plan.original, plan.normalized],
			languageVariantLimit,
		),
		concepts: cleanVariants(
			[
				...plan.concepts,
				...(preserveIntent ? [] : providerData.concepts),
				...localFallback[2],
			],
			[plan.original, plan.normalized],
			config.SEARCH_EXPANSION_MAX_VARIANTS,
		),
		namedEntities: cleanVariants(
			[
				...plan.namedEntities,
				...(preserveIntent ? [] : providerData.namedEntities),
				...localFallback[3],
			],
			[plan.original, plan.normalized],
			config.SEARCH_EXPANSION_MAX_VARIANTS,
		),
	};
	const output = {
		plan: expandedPlan,
		model: result?.model ?? "local-lexicon-v1",
	};

	if (ttl > 0) {
		try {
			await redis.set(key, JSON.stringify(output), "EX", ttl);
		} catch {
			// Cache write failure does not invalidate a successful expansion.
		}
	}
	return output;
}

/** Deterministic multilingual safety net for high-value language concepts. */
function localQueryVariants(
	plan: QueryPlan,
): [string[], string[], string[], string[]] {
	const query = plan.normalized.toLocaleLowerCase();
	const translations: string[] = [];
	const concepts: string[] = [];
	if (/английск/u.test(query)) translations.push("english");
	if (/француз/u.test(query)) translations.push("french");
	if (/португал/u.test(query)) translations.push("portuguese");
	if (/язык/u.test(query)) {
		translations.push("language", "languages");
		concepts.push(
			"english",
			"french",
			"portuguese",
			"английский",
			"французский",
			"португальский",
		);
	}
	return [translations, [], concepts, []];
}

const cachedResultSchema = z.object({
	plan: z.object({
		original: z.string(),
		normalized: z.string(),
		detectedLanguage: z.string(),
		translations: z.array(z.string()),
		synonyms: z.array(z.string()),
		concepts: z.array(z.string()),
		namedEntities: z.array(z.string()),
	}),
	model: z.string(),
});

export async function expansionCacheKey(
	tenantScope: string,
	normalizedQuery: string,
	primary: ChatProviderConfig = {
		baseUrl: config.SEARCH_EXPANSION_BASE_URL,
		model: config.SEARCH_EXPANSION_MODEL,
		timeoutMs: config.SEARCH_EXPANSION_TIMEOUT_MS,
	},
	fallbacks: ChatProviderConfig[] = [],
	preserveIntent = false,
): Promise<string> {
	const modelProfile = [
		primary.baseUrl,
		primary.model,
		...fallbacks.flatMap((provider) => [provider.baseUrl, provider.model]),
	].join("|");
	const input = [
		tenantScope,
		normalizedQuery,
		modelProfile,
		preserveIntent ? "cross-language-v1" : EXPANSION_SCHEMA_VERSION,
	].join("\u001f");
	const digest = new Bun.CryptoHasher("sha256").update(input).digest("hex");
	return `hiai-docs:search:expansion:${digest}`;
}

function providerConfig(
	baseUrl: string | undefined,
	explicitKey: string | undefined,
	model: string | undefined,
): ChatProviderConfig | undefined {
	if (!baseUrl || !model) return undefined;
	return {
		baseUrl,
		model,
		apiKey: resolveChatProviderKey(
			baseUrl,
			explicitKey,
			config.OPENROUTER_API_KEY,
		),
		timeoutMs: config.SEARCH_EXPANSION_TIMEOUT_MS,
	};
}

function cleanVariants(
	values: string[],
	originals: readonly string[],
	max: number,
): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	const originalKeys = new Set(originals.map(normalizeVariant));
	for (const value of values) {
		const cleaned = value.trim();
		const key = normalizeVariant(cleaned);
		if (!cleaned || !key || originalKeys.has(key) || seen.has(key)) continue;
		seen.add(key);
		out.push(cleaned);
		if (out.length >= max) break;
	}
	return out;
}

function normalizeVariant(value: string): string {
	return value
		.normalize("NFKC")
		.trim()
		.replace(/\s+/g, " ")
		.toLocaleLowerCase();
}
