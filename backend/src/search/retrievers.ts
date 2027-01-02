import type { TenantContext } from "@hiai-docs/db/with-tenant";
import { withTenant } from "@hiai-docs/db/with-tenant";
import { sql } from "drizzle-orm";
import { getEmbedding } from "../embedding";
import type { EmbeddingResult } from "../embedding/result";
import { EMBEDDING_NORM_EPSILON } from "../embedding/validation";
import { config } from "../lib/config";
import {
	effectiveDocumentCategorySetCondition,
	tenantOwnerSql,
} from "../lib/content-access";
import { documentTagCondition } from "../lib/document-list-query";
import {
	OPTIONAL_SEARCH_STATEMENT_TIMEOUT_MS,
	shouldCapStatement,
} from "../lib/statement-timeout";
import { memberLexicalCandidates } from "./catalog-index";
import type {
	ChannelResult,
	QueryPlan,
	SearchCandidate,
	SearchChannel,
	SearchFilters,
} from "./types";

type Row = Record<string, unknown>;
type LargeVectorQuery = {
	probe: ReturnType<typeof sql>;
	nearest: ReturnType<typeof sql>;
};
type SearchQueryExecutor = (
	channel: SearchChannel,
	ctx: TenantContext,
	query: unknown,
	largeWorkspace?: LargeVectorQuery,
) => Promise<unknown[]>;

export interface RetrieverOptions {
	catalogLookup?: (term: string, size: number) => string[];
	limit?: number;
	/** Optional document allow-list used by share guests and scoped callers. */
	documentIds?: string[];
	/** Effective category enforced for a restricted assertion. */
	categoryId?: string;
	filters?: Pick<
		SearchFilters,
		"folderId" | "tagIds" | "tagNames" | "tagMatch"
	>;
	vectorMinSimilarity?: number;
	fuzzyMinSimilarity?: number;
	includeExact?: boolean;
	queryEmbedding?: EmbeddingResult;
	getEmbedding?: (text: string) => Promise<EmbeddingResult>;
	/** Test adapter; production uses withTenant and a pinned transaction. */
	execute?: SearchQueryExecutor;
}

const DEFAULT_LIMIT = 20;
const INDEXED_VECTOR_MAX_DOCUMENTS = 5_000;

/**
 * Run the inexpensive retrieval channels in parallel. Every production query
 * executes inside the tenant transaction and also carries an owner predicate;
 * the owner check on returned rows is a final defence for adapter failures.
 */
export async function retrieveFastChannels(
	ctx: TenantContext,
	plan: QueryPlan,
	options: RetrieverOptions = {},
): Promise<ChannelResult[]> {
	const limit = clampLimit(options.limit ?? DEFAULT_LIMIT);
	if (options.catalogLookup) {
		if (
			options.documentIds ||
			!options.categoryId ||
			ctx.resourceScope?.categoryId !== options.categoryId
		)
			throw Error("Invalid search scope");
		options = {
			...options,
			documentIds: options.catalogLookup(plan.normalized, Math.max(64, limit)),
		};
	}
	const execute = options.execute ?? productionExecutor;
	const vectorMinSimilarity =
		options.vectorMinSimilarity ?? config.SEARCH_VECTOR_MIN_SIMILARITY;
	const fuzzyMinSimilarity =
		options.fuzzyMinSimilarity ?? config.SEARCH_FUZZY_MIN_SIMILARITY;
	if (options.documentIds && options.documentIds.length === 0) {
		return (
			options.catalogLookup
				? ["exact", "fts", "fuzzy"]
				: ["exact", "fts", "fuzzy", "vector"]
		).map((channel) => ({
			channel: channel as SearchChannel,
			candidates: [],
			durationMs: 0,
		}));
	}
	const scopedOptions = buildRetrievalScope(ctx, options);
	const narrowed = !!(
		options.filters?.folderId ||
		options.filters?.tagIds?.length ||
		options.filters?.tagNames?.length
	);
	const shortlist =
		options.documentIds || narrowed
			? undefined
			: memberLexicalCandidates(
					ctx,
					config.SEARCH_CATALOG_INDEX_SCOPE,
					options.categoryId,
					plan.normalized,
					limit,
				);
	const lexicalIds = shortlist ?? options.documentIds;
	const lexicalScope = shortlist
		? buildRetrievalScope(ctx, { ...options, documentIds: shortlist })
		: scopedOptions;
	const tasks: Array<Promise<ChannelResult>> = [
		options.includeExact === false
			? Promise.resolve({ channel: "exact", candidates: [], durationMs: 0 })
			: measure("exact", () =>
					retrieveExact(ctx, plan, limit, execute, lexicalScope, lexicalIds),
				),
		measure("fts", () =>
			retrieveFts(ctx, plan, limit, execute, lexicalScope, lexicalIds),
		),
		measure("fuzzy", () =>
			retrieveFuzzy(
				ctx,
				plan,
				limit,
				fuzzyMinSimilarity,
				execute,
				lexicalScope,
				lexicalIds,
			),
		),
		...(options.catalogLookup
			? []
			: [
					measure("vector", () =>
						retrieveVector(
							ctx,
							plan,
							limit,
							vectorMinSimilarity,
							execute,
							options.queryEmbedding,
							options.getEmbedding,
							scopedOptions,
							options.documentIds,
							(ctx.resourceScope?.kind !== "category" ||
								(!!options.categoryId &&
									options.categoryId === ctx.resourceScope.categoryId)) &&
								!narrowed,
						),
					),
				]),
	];

	const settled = await Promise.allSettled(tasks);
	return settled.map((item, index) => {
		const channel = ["exact", "fts", "fuzzy", "vector"][index] as SearchChannel;
		if (item.status === "fulfilled") return item.value;
		return {
			channel,
			candidates: [],
			durationMs: 0,
			errorCode: "query_failed",
		};
	});
}

async function measure(
	channel: SearchChannel,
	work: () => Promise<SearchCandidate[] | VectorFailure>,
): Promise<ChannelResult> {
	const start = Date.now();
	try {
		const result = await work();
		if (isVectorFailure(result)) {
			return {
				channel,
				candidates: [],
				durationMs: Date.now() - start,
				errorCode: result.code,
			};
		}
		return { channel, candidates: result, durationMs: Date.now() - start };
	} catch {
		return {
			channel,
			candidates: [],
			durationMs: Date.now() - start,
			errorCode: "query_failed",
		};
	}
}

interface VectorFailure {
	code: string;
}

function isVectorFailure(
	value: SearchCandidate[] | VectorFailure,
): value is VectorFailure {
	return !Array.isArray(value);
}

async function retrieveExact(
	ctx: TenantContext,
	plan: QueryPlan,
	limit: number,
	execute: SearchQueryExecutor,
	scope: ReturnType<typeof sql>,
	allowedDocumentIds?: string[],
): Promise<SearchCandidate[]> {
	const query = sql`
		SELECT d.id AS document_id, d.owner_id, d.workspace_id, d.title,
			1.0::double precision AS score
		FROM documents d
		WHERE ${tenantOwnerSql("d", ctx)}
			AND d.deleted_at IS NULL
			${scope}
			AND (
				lower(trim(d.title)) = lower(trim(${plan.normalized}))
				OR regexp_replace(lower(d.title), '[^[:alnum:]]+', '', 'g') =
					regexp_replace(lower(${plan.normalized}), '[^[:alnum:]]+', '', 'g')
				OR (
					lower(trim(${plan.normalized})) ~ '^[[:alnum:]_./:-]+$'
					AND EXISTS (
						SELECT 1
						FROM regexp_split_to_table(lower(d.title), '[^[:alnum:]]+') AS title_token
						WHERE title_token = lower(trim(${plan.normalized}))
					)
				)
			)
		ORDER BY score DESC, d.id ASC
		LIMIT ${limit}
	`;
	const rows = await execute("exact", ctx, query);
	return rowsToCandidates(
		rows,
		ctx,
		"exact",
		"Exact title or identifier match",
		undefined,
		allowedDocumentIds,
	);
}

async function retrieveFts(
	ctx: TenantContext,
	plan: QueryPlan,
	limit: number,
	execute: SearchQueryExecutor,
	scope: ReturnType<typeof sql>,
	allowedDocumentIds?: string[],
): Promise<SearchCandidate[]> {
	const englishQuery = sql`websearch_to_tsquery('english', ${plan.normalized})`;
	const simpleQuery = sql`websearch_to_tsquery('simple', ${plan.normalized})`;
	const englishMatch = sql`d.search_vector @@ ${englishQuery}`;
	const simpleMatch = sql`d.search_vector_simple @@ ${simpleQuery}`;
	const query = sql`
		SELECT d.id AS document_id, d.owner_id, d.workspace_id,
			GREATEST(
				CASE WHEN ${englishMatch} THEN ts_rank(d.search_vector, ${englishQuery}) END,
				CASE WHEN ${simpleMatch} THEN ts_rank(d.search_vector_simple, ${simpleQuery}) END
			)::double precision AS score
		FROM documents d
		WHERE ${tenantOwnerSql("d", ctx)}
			AND d.deleted_at IS NULL
			${scope}
			AND (${englishMatch} OR ${simpleMatch})
		ORDER BY score DESC, d.id ASC
		LIMIT ${limit}
	`;
	const rows = await execute("fts", ctx, query);
	return rowsToCandidates(
		rows,
		ctx,
		"fts",
		"English or language-neutral lexical match",
		undefined,
		allowedDocumentIds,
	);
}

async function retrieveFuzzy(
	ctx: TenantContext,
	plan: QueryPlan,
	limit: number,
	minimum: number,
	execute: SearchQueryExecutor,
	scope: ReturnType<typeof sql>,
	allowedDocumentIds?: string[],
): Promise<SearchCandidate[]> {
	const shortTitle = isShortTitleQuery(plan.normalized);
	const score = shortTitle
		? sql`GREATEST(similarity(d.title, ${plan.normalized}), strict_word_similarity(${plan.normalized}, d.title))`
		: sql`similarity(d.title, ${plan.normalized})`;
	const query = sql`
		SELECT d.id AS document_id, d.owner_id, d.workspace_id,
			(${score})::double precision AS score
		FROM documents d
		WHERE ${tenantOwnerSql("d", ctx)}
			AND d.deleted_at IS NULL
			${scope}
			AND (d.title % ${plan.normalized}
				${shortTitle ? sql`OR ${plan.normalized} <<% d.title` : sql``})
			AND ${score} >= ${minimum}
		ORDER BY score DESC, d.id ASC
		LIMIT ${limit}
	`;
	const rows = await execute("fuzzy", ctx, query);
	return rowsToCandidates(
		rows,
		ctx,
		"fuzzy",
		"Typo-tolerant title match",
		undefined,
		allowedDocumentIds,
	);
}

export function isShortTitleQuery(query: string): boolean {
	return /^(?:[\p{L}\p{N}]{2,}\s+){1,3}[\p{L}\p{N}]{2,}$/u.test(query);
}

async function retrieveVector(
	ctx: TenantContext,
	plan: QueryPlan,
	limit: number,
	minimum: number,
	execute: SearchQueryExecutor,
	providedEmbedding?: EmbeddingResult,
	embeddingProvider: (text: string) => Promise<EmbeddingResult> = getEmbedding,
	scope: ReturnType<typeof sql> = sql``,
	allowedDocumentIds?: string[],
	indexableScope = false,
): Promise<SearchCandidate[] | VectorFailure> {
	let queryEmbedding = providedEmbedding;
	if (!queryEmbedding) {
		try {
			queryEmbedding = await embeddingProvider(plan.normalized);
		} catch {
			return { code: "provider_error" };
		}
	}
	if (!queryEmbedding.ok) return { code: queryEmbedding.code };

	const embeddingString = `[${queryEmbedding.vector.join(",")}]`;
	const validEmbedding = sql`
		de.generation_id = d.active_embedding_generation
		AND de.is_valid = true
		AND de.embedding_dimensions = 1024
		AND de.embedding_profile = d.embedding_profile
		AND de.embedding_profile = ${queryEmbedding.profile}
		AND de.embedding IS NOT NULL
		AND vector_norm(de.embedding) > ${EMBEDDING_NORM_EPSILON}
	`;
	const documentScope = sql`
		${tenantOwnerSql("d", ctx)}
		AND d.deleted_at IS NULL
		${scope}
		AND d.active_embedding_generation IS NOT NULL
	`;
	const bestScore = sql`MAX(1 - (de.embedding <=> ${embeddingString}::vector))::double precision`;
	// The document score uses only its best eligible chunk. Aggregation avoids
	// sorting chunks within every document before applying the result limit.
	// For a small allow-list, look up each active generation through its index.
	const useIndexedLookup =
		ctx.resourceScope?.kind === "category" &&
		allowedDocumentIds !== undefined &&
		allowedDocumentIds.length <= INDEXED_VECTOR_MAX_DOCUMENTS;
	const query = useIndexedLookup
		? sql`
			SELECT d.id AS document_id, d.owner_id, d.workspace_id, scored.score
			FROM documents d
			CROSS JOIN LATERAL (
				SELECT ${bestScore} AS score
				FROM document_embeddings de
				WHERE de.document_id = d.id AND ${validEmbedding}
			) scored
			WHERE ${documentScope} AND scored.score >= ${minimum}
			ORDER BY scored.score DESC, d.id ASC
			LIMIT ${limit}
		`
		: sql`
		SELECT document_id, owner_id, workspace_id, score
		FROM (
			SELECT de.document_id, d.owner_id, d.workspace_id,
				${bestScore} AS score
			FROM document_embeddings de
			JOIN documents d ON d.id = de.document_id
			WHERE ${documentScope} AND ${validEmbedding}
			GROUP BY de.document_id, d.owner_id, d.workspace_id
		) scored_documents
		WHERE score >= ${minimum}
		ORDER BY score DESC, document_id ASC
		LIMIT ${limit}
	`;
	// Exact scoring is cheaper and more complete in small scopes and narrow folder/tag searches.
	// Probe only up to the crossover point, inside the same tenant transaction.
	// Keep the distance operator as the leading order key for the ANN index.
	const largeWorkspace =
		ctx.source === "external" &&
		ctx.workspaceId &&
		indexableScope &&
		!allowedDocumentIds
			? {
					probe: sql`SELECT EXISTS (
      SELECT 1 FROM documents d WHERE ${documentScope}
      AND d.embedding_profile = ${queryEmbedding.profile}
      OFFSET ${INDEXED_VECTOR_MAX_DOCUMENTS} LIMIT 1
   ) AS large`,
					nearest: sql`
    WITH hits AS MATERIALIZED (
      SELECT de.document_id, d.owner_id, d.workspace_id,
        de.embedding <=> ${embeddingString}::vector AS distance
      FROM document_embeddings de
      CROSS JOIN LATERAL (
         SELECT d.owner_id, d.workspace_id FROM documents d
         WHERE d.id = de.document_id AND ${documentScope}
         AND d.active_embedding_generation = de.generation_id
         AND d.embedding_profile = de.embedding_profile
         LIMIT 1
      ) d
      WHERE de.workspace_id = ${ctx.workspaceId}
      AND de.is_valid = true AND de.embedding_dimensions = 1024
      AND de.embedding_profile = ${queryEmbedding.profile}
      AND de.embedding IS NOT NULL AND vector_norm(de.embedding) > ${EMBEDDING_NORM_EPSILON}
      ORDER BY distance ASC
      LIMIT ${Math.max(256, limit * 8)}
    )
    SELECT document_id, owner_id, workspace_id, MAX(1 - distance)::double precision AS score
    FROM hits
    GROUP BY document_id, owner_id, workspace_id
    HAVING MAX(1 - distance) >= ${minimum}
    ORDER BY score DESC, document_id ASC LIMIT ${limit}
   `,
				}
			: undefined;
	const rows = await execute("vector", ctx, query, largeWorkspace);
	return rowsToCandidates(
		rows,
		ctx,
		"vector",
		"Semantic match",
		minimum,
		allowedDocumentIds,
	);
}

function rowsToCandidates(
	rows: unknown[],
	ctx: TenantContext,
	channel: SearchChannel,
	evidence: string,
	minimumScore?: number,
	allowedDocumentIds?: string[],
): SearchCandidate[] {
	const allowed = allowedDocumentIds ? new Set(allowedDocumentIds) : undefined;
	const valid = rows
		.map((value) =>
			value && typeof value === "object" ? (value as Row) : null,
		)
		.filter((row): row is Row => row !== null)
		.filter((row) => rowMatchesTenant(row, ctx))
		.map((row) => ({
			documentId: String(row.document_id ?? ""),
			rawScore: toFiniteNumber(row.score),
			isValid: row.is_valid,
			isActive: row.is_active,
			profileCompatible: row.profile_compatible,
		}))
		.filter(
			(row) =>
				row.documentId.length > 0 &&
				(!allowed || allowed.has(row.documentId)) &&
				row.rawScore !== undefined &&
				(minimumScore === undefined || row.rawScore >= minimumScore) &&
				(row.isValid === undefined || row.isValid === true) &&
				(row.isActive === undefined || row.isActive === true) &&
				(row.profileCompatible === undefined || row.profileCompatible === true),
		)
		.sort((a, b) => {
			if (b.rawScore !== a.rawScore)
				return (b.rawScore ?? 0) - (a.rawScore ?? 0);
			return a.documentId.localeCompare(b.documentId);
		});

	return valid.map((row, index) => ({
		documentId: row.documentId,
		channel,
		rank: index + 1,
		rawScore: row.rawScore,
		evidence,
	}));
}

function buildRetrievalScope(
	ctx: TenantContext,
	options: RetrieverOptions,
): ReturnType<typeof sql> {
	const ids = options.documentIds
		? sql`AND d.id = ANY(${sql.param(options.documentIds)}::uuid[])`
		: sql``;
	const category = options.categoryId
		? sql`AND ${effectiveDocumentCategorySetCondition(sql`d.category_id`, sql`d.folder_id`, ctx, options.categoryId)}`
		: sql``;
	const folder = options.filters?.folderId
		? sql`AND d.folder_id = ${options.filters.folderId}`
		: sql``;
	const tagCondition =
		options.filters && documentTagCondition(ctx, sql`d.id`, options.filters);
	return sql`${ids} ${category} ${folder} ${tagCondition ? sql`AND ${tagCondition}` : sql``}`;
}

function rowMatchesTenant(row: Row, ctx: TenantContext): boolean {
	if (ctx.source === "external" && ctx.workspaceId) {
		return row.workspace_id === ctx.workspaceId;
	}
	return (
		row.owner_id === ctx.userId &&
		(row.workspace_id === null || row.workspace_id === undefined)
	);
}

function toFiniteNumber(value: unknown): number | undefined {
	const number = typeof value === "number" ? value : Number(value);
	return Number.isFinite(number) ? number : undefined;
}

function clampLimit(value: number): number {
	if (!Number.isFinite(value)) return DEFAULT_LIMIT;
	return Math.max(1, Math.min(1_000, Math.floor(value)));
}

async function productionExecutor(
	channel: SearchChannel,
	ctx: TenantContext,
	query: unknown,
	largeWorkspace?: LargeVectorQuery,
): Promise<unknown[]> {
	return withTenant(ctx, async (tx) => {
		// A provider deadline cannot cancel a vector scan that has already
		// reached PostgreSQL. Bound just this transaction, retaining any
		// stricter role limit. Lexical channels use separate transactions.
		if (channel === "vector") {
			const [setting] = await tx.execute(sql`SHOW statement_timeout`);
			if (shouldCapStatement(setting?.statement_timeout)) {
				await tx.execute(
					sql.raw(
						`SET LOCAL statement_timeout = '${OPTIONAL_SEARCH_STATEMENT_TIMEOUT_MS}ms'`,
					),
				);
			}
		}
		if (largeWorkspace) {
			const [size] = await tx.execute(largeWorkspace.probe);
			if (size?.large === true) {
				// Prefer indexed RLS parent checks over hashing every visible document.
				// Settings expire with this vector transaction, never affect lexical work.
				await tx.execute(sql`SET LOCAL work_mem = '256kB'`);
				await tx.execute(sql`SET LOCAL jit = off`);
				await tx.execute(sql`SET LOCAL hnsw.ef_search = 256`);
				await tx.execute(sql`SET LOCAL hnsw.iterative_scan = 'strict_order'`);
				query = largeWorkspace.nearest;
			}
		}
		// For category keys, these short queries repeat per expansion variant.
		// PostgreSQL compilation costs more than it saves on this retrieval path.
		if (ctx.resourceScope?.kind === "category") {
			await tx.execute(sql`SET LOCAL jit = off`);
		}
		const result = await tx.execute(query as Parameters<typeof tx.execute>[0]);
		return result as unknown as unknown[];
	});
}
