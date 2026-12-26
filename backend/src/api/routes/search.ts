import { documentTags, tags as tagsTable } from "@hiai-docs/db/schema";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Elysia } from "elysia";
import { z } from "zod";
import { getEmbedding } from "../../embedding";
import type { EmbeddingResult } from "../../embedding/result";
import { EMBEDDING_NORM_EPSILON } from "../../embedding/validation";
import { verifiedClientIp } from "../../lib/client-ip";
import { config } from "../../lib/config";
import {
	type ContentAccess,
	canAccessContent,
	effectiveDocumentCategorySetCondition,
	effectiveDocumentCategoryValue,
	resolveContentAccess,
	tenantOwnerCondition,
	tenantOwnerSql,
} from "../../lib/content-access";
import { csvIds } from "../../lib/document-list-query";
import {
	documentLocation,
	documentPreview,
} from "../../lib/document-presentation";
import { logger } from "../../lib/logger";
import { publicSearchDiagnostics } from "../../lib/search-presentation";
import { resolveShareDocumentScope } from "../../lib/share-access";
import { withTenant } from "../../lib/with-tenant";
import {
	getCatalogIndex,
	matchesCatalogReader,
} from "../../search/catalog-index";
import {
	_buildGraphVisibilityScope,
	type GraphVisibilityScope,
} from "../../search/graph-retriever";
import {
	MAX_SEARCH_RANKING_WINDOW,
	SearchUnavailableError,
	searchDocuments,
} from "../../search/orchestrator";
import type { SearchExplanation } from "../../search/types";
import { rateLimitHeaders, searchRateLimiter } from "../middleware/rate-limit";
import {
	adminTenantContext,
	shareGuestTenantContext,
} from "../middleware/tenant";
import { verifyAdminKey } from "./admin-auth";

const BENCHMARK_SEARCH_PROFILE_HEADER = "x-docsmint-search-profile";
const USER_GRAPH_SEARCH_HEADER = "x-docsmint-graph-search";

function shouldBenchmarkRagOnly(request: Request): boolean {
	return (
		request.headers.get(BENCHMARK_SEARCH_PROFILE_HEADER) === "rag-only" &&
		verifyAdminKey(request)
	);
}

/**
 * GraphRAG stays on for every request unless the caller explicitly opts out.
 * The opt-out only removes graph traversal; all authorization predicates and
 * standard lexical/vector RAG channels remain unchanged. The benchmark header
 * is still admin-only so public clients cannot activate private benchmark mode.
 */
export function resolveGraphSearchEnabled(request: Request): boolean {
	return (
		!shouldBenchmarkRagOnly(request) &&
		request.headers.get(USER_GRAPH_SEARCH_HEADER)?.toLowerCase() !== "disabled"
	);
}

const searchQuerySchema = z.object({
	q: z.string().optional(),
	page: z.coerce.number().int().min(1).default(1),
	limit: z.coerce.number().int().min(1).max(100).default(20),
	sort: z
		.enum(["relevance", "date_desc", "date_asc", "name_asc", "name_desc"])
		.default("relevance"),
	folder: z.string().optional(),
	folderId: z.string().uuid().optional(),
	tags: z.string().optional(),
	tagIds: csvIds.optional(),
	tagMatch: z.enum(["all", "any"]).optional(),
	/**
	 * Optional category UUID filter. When supplied, results are restricted to
	 * documents whose own `category_id` matches OR whose folder's
	 * `category_id` matches (so a single category scope covers both direct
	 * document membership and folder-level classification).
	 */
	category: z.string().uuid().optional(),
	categoryId: z.string().uuid().optional(),
	dateFrom: z.string().optional(),
	dateTo: z.string().optional(),
	/** Deprecated compatibility fields. GraphRAG is now automatic for every search. */
	graph: z.coerce.boolean().optional().default(false),
	graphHops: z.coerce.number().int().min(1).max(3).optional(),
	graphBoost: z.coerce.number().min(0).max(2).optional(),
	/**
	 * When `true`, include the top-3 most relevant text chunks per
	 * document in the result items. Each chunk carries its character
	 * offsets and a cosine-distance score against the query embedding.
	 */
	includeChunks: z
		.preprocess(
			(value) => (value === "true" ? true : value === "false" ? false : value),
			z.boolean(),
		)
		.default(false),
	queryExpansion: z.enum(["auto", "cross_language"]).default("auto"),
	includeDiagnostics: z
		.preprocess(
			(value) => (value === "true" ? true : value === "false" ? false : value),
			z.boolean(),
		)
		.default(false),
});

const suggestQuerySchema = z.object({
	q: z.string().optional(),
});

type SearchResult = {
	id: string;
	title: string;
	snippet: string;
	score: number;
	preview?: string;
	categoryId?: string | null;
	categoryName?: string | null;
	effectiveCategoryId?: string | null;
	effectiveCategoryName?: string | null;
	folder_id: string | null;
	folder_name: string | null;
	created_at: string;
	updated_at: string;
	explanations?: SearchExplanation[];
	tags?: Array<{ id: string; name: string; color: string | null }>;
	chunks?: Array<{
		chunkIndex: number;
		chunkText: string;
		charStart: number;
		charEnd: number;
		score: number;
	}>;
};

export type SearchChunk = NonNullable<SearchResult["chunks"]>[number];

/** Keep the top three finite-scored chunks per document in relevance order. */
export function rankChunkRows(rows: Array<Record<string, unknown>>) {
	const byDoc = new Map<string, SearchChunk[]>();
	for (const raw of rows) {
		const docId = String(raw.document_id ?? "");
		const score = Number(raw.score);
		if (!docId || !Number.isFinite(score)) continue;
		const list = byDoc.get(docId) ?? [];
		list.push({
			chunkIndex: Number(raw.chunk_index ?? 0),
			chunkText: String(raw.chunk_text ?? ""),
			charStart: Number(raw.char_start ?? 0),
			charEnd: Number(raw.char_end ?? 0),
			score,
		});
		list.sort(
			(left, right) =>
				right.score - left.score || left.chunkIndex - right.chunkIndex,
		);
		byDoc.set(docId, list.slice(0, 3));
	}
	return byDoc;
}
// Keep indexed generation lookups for small categories. The extra row is
// an overflow marker, never a partial allow-list for retrieval.
const INLINE_CATEGORY_LIMIT = 5000;
function isWorkspaceCategory(access: ContentAccess) {
	const { ctx } = access;
	return (
		access.restricted &&
		!!access.categoryId &&
		ctx.source === "external" &&
		!!ctx.workspaceId &&
		ctx.resourceScope?.kind === "category" &&
		ctx.resourceScope.categoryId === access.categoryId
	);
}

export function createSearchRoutes(
	search: typeof searchDocuments = searchDocuments,
	hydrate: typeof hydrateResults = hydrateResults,
	resolveAccess: typeof resolveContentAccess = resolveContentAccess,
	loadScopedDocumentIds: typeof loadCategoryDocumentIds = loadCategoryDocumentIds,
) {
	return new Elysia({ prefix: "/api/search" })
		.get("/", async ({ query, set, request }) => {
			const ip = verifiedClientIp(request);
			const rl = await searchRateLimiter(ip, request);
			if (!rl.allowed) {
				set.status = 429;
				set.headers = rateLimitHeaders(0, rl.retryAfter);
				return { error: "Too many requests" };
			}
			set.headers = rateLimitHeaders(rl.remaining);

			const access = await resolveAccess(request);
			const graphEnabled = resolveGraphSearchEnabled(request);
			const ctx = access.ctx;
			let searchCtx = ctx;
			let shareDocumentIds: string[] | undefined;
			let scopedDocumentIds: string[] | undefined;
			let workspaceCategory: string | undefined;
			let graphVisibilityScope: GraphVisibilityScope | undefined;
			if (!access.principal) {
				const shareToken = request.headers.get("x-share-token")?.trim();
				if (!shareToken) {
					set.status = 401;
					return { error: "Unauthorized" };
				}
				const shareScope = await resolveShareDocumentScope(
					adminTenantContext(),
					shareToken,
				);
				if (!shareScope) {
					set.status = 401;
					return { error: "Unauthorized" };
				}
				if (shareScope.passwordHash) {
					const password = request.headers.get("x-share-password");
					if (
						!password ||
						!(await Bun.password.verify(password, shareScope.passwordHash))
					) {
						set.status = 401;
						return { error: "Unauthorized" };
					}
				}
				searchCtx = shareGuestTenantContext(shareScope.ownerId);
				shareDocumentIds = shareScope.documentIds;
				graphVisibilityScope = {
					kind: "share",
					ownerId: shareScope.ownerId,
					allowedDocumentIds: shareScope.documentIds,
				};
			} else if (!canAccessContent(access, "read")) {
				set.status = 403;
				return { error: "Forbidden" };
			} else {
				if (access.restricted) {
					const bounded = isWorkspaceCategory(access);
					if (
						bounded &&
						matchesCatalogReader(ctx, config.SEARCH_CATALOG_INDEX_SCOPE)
					) {
						workspaceCategory = access.categoryId ?? undefined;
					} else {
						const ids = await loadScopedDocumentIds(
							access,
							bounded ? INLINE_CATEGORY_LIMIT + 1 : undefined,
						);
						if (
							bounded &&
							access.categoryId &&
							ids.length > INLINE_CATEGORY_LIMIT
						) {
							workspaceCategory = access.categoryId;
						} else scopedDocumentIds = ids;
					}
				}
				graphVisibilityScope =
					workspaceCategory && ctx.workspaceId
						? { kind: "workspace", workspaceId: ctx.workspaceId }
						: access.restricted
							? {
									kind: "share",
									ownerId: access.userId,
									allowedDocumentIds: scopedDocumentIds ?? [],
								}
							: _buildGraphVisibilityScope(ctx);
			}
			const parsed = searchQuerySchema.safeParse(query);
			if (!parsed.success) {
				set.status = 400;
				return { error: "Invalid query", details: parsed.error.flatten() };
			}
			if (parsed.data.page * parsed.data.limit > MAX_SEARCH_RANKING_WINDOW) {
				set.status = 400;
				return {
					error: "Invalid query",
					details: {
						formErrors: ["Search ranking window must not exceed 1000"],
						fieldErrors: {},
					},
				};
			}
			try {
				const {
					q: rawQ,
					page,
					limit,
					sort,
					folder,
					tags,
					category,
					dateFrom,
					dateTo,
					includeChunks,
					includeDiagnostics,
					queryExpansion,
				} = parsed.data;
				const { folderId, categoryId, tagIds, tagMatch } = parsed.data;
				if (
					(folder !== undefined && folderId) ||
					(category && categoryId) ||
					(tags !== undefined && tagIds)
				) {
					set.status = 400;
					return {
						error: "Use either the current filter name or its legacy alias.",
					};
				}
				const q = rawQ ?? "";
				if (!q.trim()) return { items: [], total: 0, page, limit };
				if (queryExpansion === "cross_language") {
					if (!access.categoryId || !access.restricted) {
						set.status = 403;
						return {
							error: "Cross-language mode requires category-scoped access.",
						};
					}
					if (q.trim().length > 200) {
						set.status = 400;
						return {
							error: "Cross-language queries must not exceed 200 characters.",
						};
					}
				}
				const legacyGraphRequested = ["graph", "graphHops", "graphBoost"].some(
					(key) => request.url.includes(`${key}=`),
				);
				if (legacyGraphRequested) {
					set.headers.Deprecation = "true";
				}

				// The domain owns retrieval, confidence, GraphRAG, and RRF ranking. The
				// route only hydrates authorized display fields and applies presentation
				// filters so the public HTTP contract remains backwards compatible.
				if (
					workspaceCategory &&
					(categoryId ?? category) &&
					(categoryId ?? category)?.toLowerCase() !==
						workspaceCategory.toLowerCase()
				) {
					set.status = 403;
					return { error: "Forbidden" };
				}
				const catalog =
					workspaceCategory &&
					queryExpansion === "cross_language" &&
					matchesCatalogReader(ctx, config.SEARCH_CATALOG_INDEX_SCOPE) &&
					!folder &&
					!folderId &&
					!tagIds?.length &&
					!tags &&
					!dateFrom &&
					!dateTo &&
					(!sort || sort === "relevance") &&
					!/(?:^|\s)(?:-|OR\s)|"/u.test(q);
				if (catalog && !getCatalogIndex()) {
					set.status = 503;
					set.headers["Retry-After"] = "10";
					return { error: "Search catalog is initializing" };
				}
				const domain = await search(searchCtx, {
					...(catalog
						? {
								catalogLookup: (term: string, size: number) =>
									getCatalogIndex()?.lookup(term, size) ?? [],
							}
						: {}),
					query: q,
					...(queryExpansion === "cross_language"
						? { crossLanguageExpansion: true }
						: {}),
					page,
					limit,
					graphEnabled,
					filters: {
						folderId: folderId ?? folder,
						tagIds,
						tagMatch,
						tagNames: tags
							?.split(",")
							.map((tag) => tag.trim())
							.filter(Boolean),
						categoryId: workspaceCategory ?? categoryId ?? category,
						dateFrom,
						dateTo,
						sort,
					},
					documentIds: shareDocumentIds ?? scopedDocumentIds,
					authorizedCategoryId: access.restricted
						? (access.categoryId ?? undefined)
						: undefined,
					visibilityScope: graphVisibilityScope,
				});
				// Every retriever already checks tenant and effective category in SQL.
				// Revalidate the bounded result set before returning counts or content.
				if (workspaceCategory) {
					const candidates =
						domain.visibleDocumentIds ??
						domain.items.map((item) => item.documentId);
					scopedDocumentIds = candidates.length
						? await loadScopedDocumentIds(access, undefined, candidates)
						: [];
				}
				const authorizedDomain = scopedDocumentIds
					? restrictSearchResponse(domain, scopedDocumentIds)
					: domain;
				const rows = await hydrate(
					searchCtx,
					authorizedDomain.items,
					includeChunks,
					q,
					shareDocumentIds ?? scopedDocumentIds,
					authorizedDomain.queryEmbedding,
					authorizedDomain.visibleDocumentIds,
					workspaceCategory,
				);
				// `visibleTotal` is calculated over the complete filtered candidate set,
				// never from the current page. The hydrator may attach a refreshed count
				// when a document was deleted or hidden between retrieval and hydration.
				const hasDomainVisibilityMetadata =
					authorizedDomain.visibleTotal !== undefined ||
					authorizedDomain.visibleDocumentIds !== undefined;
				const visibleTotal =
					rows.visibleTotal ??
					(hasDomainVisibilityMetadata
						? (authorizedDomain.visibleTotal ?? authorizedDomain.total)
						: rows.length);
				return {
					items: rows.map((row) => {
						const { explanations, ...data } = row;
						return {
							...data,
							folderId: row.folder_id,
							folderName: row.folder_name,
							categoryId: row.categoryId ?? null,
							categoryName: row.categoryName ?? null,
							effectiveCategoryId:
								row.effectiveCategoryId ?? row.categoryId ?? null,
							effectiveCategoryName:
								row.effectiveCategoryName ?? row.categoryName ?? null,
							preview: row.preview ?? documentPreview(row.snippet),
							createdAt: row.created_at,
							updatedAt: row.updated_at,
							...documentLocation(
								row.id,
								searchCtx.workspaceId,
								config.PUBLIC_APP_URL,
							),
							...(includeDiagnostics ? { explanations } : {}),
						};
					}),
					total: visibleTotal,
					page,
					limit,
					...(includeDiagnostics
						? {
								diagnostics: publicSearchDiagnostics(
									authorizedDomain.diagnostics,
								),
							}
						: {}),
				};
			} catch (err) {
				if (err instanceof SearchUnavailableError) {
					const incomingId = request.headers.get("x-request-id");
					const requestId =
						incomingId && /^[a-z0-9-]{1,64}$/i.test(incomingId)
							? incomingId
							: crypto.randomUUID();
					logger.warn({ requestId }, "All search channels unavailable");
					set.headers["X-Request-Id"] = requestId;
					set.status = 503;
					return {
						error: "Search temporarily unavailable",
						code: "SEARCH_UNAVAILABLE",
						requestId,
					};
				}
				logger.error({ err }, "Search failed");
				set.status = 500;
				return { error: "Search failed" };
			}
		})
		.get("/suggest", async ({ query, set, request }) => {
			const ip = verifiedClientIp(request);
			const rl = await searchRateLimiter(ip, request);
			if (!rl.allowed) {
				set.status = 429;
				set.headers = rateLimitHeaders(0, rl.retryAfter);
				return { error: "Too many requests" };
			}
			set.headers = rateLimitHeaders(rl.remaining);

			const access = await resolveAccess(request);
			const ctx = access.ctx;
			if (!access.principal) {
				set.status = 401;
				return { error: "Unauthorized" };
			}
			if (!canAccessContent(access, "read")) {
				set.status = 403;
				return { error: "Forbidden" };
			}
			const _userId = ctx.userId;
			const parsed = suggestQuerySchema.safeParse(query);
			if (!parsed.success) {
				set.status = 400;
				return { error: "Invalid query", details: parsed.error.flatten() };
			}
			try {
				const q = parsed.data.q ?? "";
				if (!q.trim()) return [];
				const directCategory = isWorkspaceCategory(access)
					? access.categoryId
					: null;
				const scopedIds =
					access.restricted && !directCategory
						? await loadScopedDocumentIds(access)
						: undefined;
				if (scopedIds?.length === 0) return [];
				const results = await withTenant(ctx, async (tx) => {
					return tx.execute(sql`
					SELECT id, title, similarity(title, ${q}) as score
					FROM documents
					WHERE ${tenantOwnerSql("documents", ctx)}
						AND deleted_at IS NULL
						${
							scopedIds
								? sql`AND id IN (${sql.join(
										scopedIds.map((id) => sql`${id}`),
										sql`, `,
									)})`
								: sql``
						}
						${directCategory ? sql`AND ${effectiveDocumentCategorySetCondition(sql`documents.category_id`, sql`documents.folder_id`, ctx, directCategory)}` : sql``}
						AND title % ${q}
					ORDER BY score DESC LIMIT 5
				`);
				});
				return results;
			} catch (err) {
				logger.error({ err }, "Suggest failed");
				set.status = 500;
				return { error: "Suggest failed" };
			}
		});
}

/** Defence-in-depth: no adapter or ranking bug may restore an out-of-scope ID. */
export function restrictSearchResponse<
	T extends {
		items: Array<{ documentId: string }>;
		total: number;
		visibleTotal?: number;
		visibleDocumentIds?: string[];
	},
>(response: T, allowedDocumentIds: string[]): T {
	const allowed = new Set(allowedDocumentIds);
	const items = response.items.filter((item) => allowed.has(item.documentId));
	const visibleDocumentIds = (
		response.visibleDocumentIds ?? items.map((i) => i.documentId)
	).filter((id) => allowed.has(id));
	return {
		...response,
		items,
		total: visibleDocumentIds.length,
		visibleTotal: visibleDocumentIds.length,
		visibleDocumentIds,
	};
}

/** Limit the initial scope probe and recheck only ranked IDs on overflow. */
async function loadCategoryDocumentIds(
	access: ContentAccess,
	limit?: number,
	candidates?: string[],
): Promise<string[]> {
	if (!access.restricted || !access.categoryId) return [];
	const categoryId = access.categoryId;
	const { documents } = await import("@hiai-docs/db/schema");
	const rows = await withTenant(access.ctx, (tx) => {
		const query = tx
			.select({ id: documents.id })
			.from(documents)
			.where(
				and(
					tenantOwnerCondition(
						documents.ownerId,
						documents.workspaceId,
						access.ctx,
					),
					isNull(documents.deletedAt),
					candidates ? inArray(documents.id, candidates) : undefined,
					effectiveDocumentCategorySetCondition(
						documents.categoryId,
						documents.folderId,
						access.ctx,
						categoryId,
					),
				),
			);
		return limit ? query.limit(limit) : query;
	});
	return rows.map((row) => row.id);
}

export const searchRoutes = createSearchRoutes();

async function hydrateResults(
	ctx: import("../../api/middleware/tenant").TenantContext,
	items: Array<{
		documentId: string;
		score: number;
		explanations: SearchExplanation[];
	}>,
	includeChunks: boolean,
	query: string,
	allowedDocumentIds?: string[],
	queryEmbedding?: EmbeddingResult,
	candidateIds?: string[],
	workspaceCategory?: string,
): Promise<HydratedSearchResults> {
	if (items.length === 0 && (!candidateIds || candidateIds.length === 0))
		return [];
	const ids = items.map((item) => item.documentId);
	const visibleIds = [...new Set(candidateIds ?? ids)];
	const { documents, folders, categories } = await import(
		"@hiai-docs/db/schema"
	);
	const effectiveCategories = alias(categories, "search_effective_categories");
	const rows = await withTenant(ctx, async (tx) =>
		tx
			.select({
				id: documents.id,
				title: documents.title,
				content: documents.content,
				folderId: documents.folderId,
				folderName: folders.name,
				categoryId: documents.categoryId,
				effectiveCategoryId: effectiveDocumentCategoryValue(
					documents.categoryId,
					documents.folderId,
					ctx,
				).as("effective_category_id"),
				effectiveCategoryName: effectiveCategories.name,
				categoryName: categories.name,
				createdAt: documents.createdAt,
				updatedAt: documents.updatedAt,
			})
			.from(documents)
			.leftJoin(
				folders,
				and(
					eq(folders.id, documents.folderId),
					tenantOwnerCondition(folders.ownerId, folders.workspaceId, ctx),
				),
			)
			.leftJoin(
				categories,
				and(
					eq(categories.id, documents.categoryId),
					tenantOwnerCondition(categories.ownerId, categories.workspaceId, ctx),
				),
			)
			.leftJoin(
				effectiveCategories,
				and(
					eq(
						effectiveCategories.id,
						effectiveDocumentCategoryValue(
							documents.categoryId,
							documents.folderId,
							ctx,
						),
					),
					tenantOwnerCondition(
						effectiveCategories.ownerId,
						effectiveCategories.workspaceId,
						ctx,
					),
				),
			)
			.where(
				and(
					or(
						tenantOwnerCondition(documents.ownerId, documents.workspaceId, ctx),
						eq(documents.visibility, "public"),
					),
					isNull(documents.deletedAt),
					inArray(documents.id, visibleIds),
					workspaceCategory
						? and(
								tenantOwnerCondition(
									documents.ownerId,
									documents.workspaceId,
									ctx,
								),
								effectiveDocumentCategorySetCondition(
									documents.categoryId,
									documents.folderId,
									ctx,
									workspaceCategory,
								),
							)
						: undefined,
					allowedDocumentIds
						? inArray(documents.id, allowedDocumentIds)
						: undefined,
				),
			),
	);
	const byId = new Map(rows.map((row) => [row.id, row]));
	const hydrated: SearchResult[] = items.flatMap((item) => {
		const row = byId.get(item.documentId);
		if (!row) return [];
		return [
			{
				id: row.id,
				title: row.title,
				snippet: documentPreview(row.content),
				preview: documentPreview(row.content),
				categoryId: row.categoryId,
				categoryName: row.categoryName,
				effectiveCategoryId: row.effectiveCategoryId,
				effectiveCategoryName: row.effectiveCategoryName,
				score: item.score,
				folder_id: row.folderId,
				folder_name: row.folderName,
				created_at:
					row.createdAt instanceof Date
						? row.createdAt.toISOString()
						: String(row.createdAt ?? ""),
				updated_at:
					row.updatedAt instanceof Date
						? row.updatedAt.toISOString()
						: String(row.updatedAt ?? ""),
				explanations: item.explanations.slice(0, 3),
			},
		];
	});
	if (includeChunks && hydrated.length > 0) {
		// Chunk hydration is deliberately best-effort and tenant-scoped. Reuse one
		// query embedding and rank active, valid chunks by cosine similarity.
		try {
			const embedding = queryEmbedding ?? (await getEmbedding(query));
			if (embedding.ok) {
				const embeddingString = `[${embedding.vector.join(",")}]`;
				const chunks = await withTenant(ctx, async (tx) =>
					tx.execute(sql`
					SELECT de.document_id, de.chunk_index, de.chunk_text, de.char_start, de.char_end,
						(1 - (de.embedding <=> ${embeddingString}::vector))::double precision AS score
					FROM document_embeddings de
					JOIN documents d ON d.id = de.document_id
					WHERE de.document_id IN (${sql.join(
						ids.map((id) => sql`${id}`),
						sql`, `,
					)})
						AND ${tenantOwnerSql("d", ctx)}
						AND d.deleted_at IS NULL
						${workspaceCategory ? sql`AND ${effectiveDocumentCategorySetCondition(sql`d.category_id`, sql`d.folder_id`, ctx, workspaceCategory)}` : sql``}
						AND d.active_embedding_generation IS NOT NULL
						AND de.generation_id = d.active_embedding_generation
						AND de.is_valid = true
						AND de.embedding_dimensions = 1024
						AND de.embedding_profile = d.embedding_profile
						AND de.embedding_profile = ${embedding.profile}
						AND de.embedding IS NOT NULL
						AND vector_norm(de.embedding) > ${EMBEDDING_NORM_EPSILON}
					ORDER BY de.document_id, score DESC, de.chunk_index ASC
				`),
				);
				const byDoc = rankChunkRows(
					chunks as unknown as Array<Record<string, unknown>>,
				);
				for (const result of hydrated)
					result.chunks = byDoc.get(result.id) ?? [];
			} else {
				for (const result of hydrated) result.chunks = [];
			}
		} catch (err) {
			logger.warn({ err }, "Chunk hydration failed; continuing without chunks");
		}
	}
	const tagged = await withTags(ctx, hydrated);
	const result = tagged as HydratedSearchResults;
	// The query above is scoped to every authorized candidate ID, not only the
	// current page. This preserves global pagination while avoiding hidden counts.
	result.visibleTotal = rows.length;
	return result;
}

export type HydratedSearchResults = SearchResult[] & { visibleTotal?: number };

async function withTags<T extends { id: string }>(
	ctx: import("../../api/middleware/tenant").TenantContext,
	rows: T[],
): Promise<
	Array<T & { tags: Array<{ id: string; name: string; color: string | null }> }>
> {
	if (rows.length === 0) return [];
	const ids = rows.map((r) => r.id);
	const tagRows = await withTenant(ctx, async (tx) => {
		return tx
			.select({
				documentId: documentTags.documentId,
				id: tagsTable.id,
				name: tagsTable.name,
				color: tagsTable.color,
			})
			.from(documentTags)
			.innerJoin(tagsTable, eq(tagsTable.id, documentTags.tagId))
			.where(
				and(
					inArray(documentTags.documentId, ids),
					tenantOwnerCondition(tagsTable.ownerId, tagsTable.workspaceId, ctx),
				),
			);
	});

	const byDoc = new Map<
		string,
		Array<{ id: string; name: string; color: string | null }>
	>();
	for (const t of tagRows) {
		const list = byDoc.get(t.documentId) ?? [];
		list.push({ id: t.id, name: t.name, color: t.color });
		byDoc.set(t.documentId, list);
	}
	return rows.map((r) => ({ ...r, tags: byDoc.get(r.id) ?? [] }));
}
