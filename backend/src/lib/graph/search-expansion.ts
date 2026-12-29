/**
 * GraphRAG search expansion.
 *
 * Given a set of seed document ids, traverse the AGE graph to find related
 * documents within `maxHops` relationship hops and return the edges we
 * crossed. Used by the search route to merge graph-discovered neighbors
 * into the merged result list — graph results are scored lower than direct
 * hits, so the user-visible ordering still favors semantic matches while
 * surface area is broadened by entity/relationship context.
 *
 * Feature-flagged: returns an empty Map when GRAPH_SEARCH_ENABLED is false
 * or when no seed ids are provided. AGE query errors are rethrown so the
 * search orchestrator can mark graphFailed while degrading to direct hits.
 */

import type { QueryPlan } from "../../search/types";
import { config } from "../config";
import { logger } from "../logger";
import {
	OPTIONAL_SEARCH_STATEMENT_TIMEOUT_MS,
	shouldCapStatement,
} from "../statement-timeout";
import { type GraphSqlClient, getGraphDbRequired } from "./init";

const DEFAULT_MAX_HOPS = 2;

export interface RelatedDoc {
	docId: string;
	generationId: string;
	seedGenerationId?: string;
	relationType: string;
	hopDistance: number;
}

/**
 * Resolve query-plan concepts and named entities to document vertices. This
 * is deliberately separate from document-seed expansion: a query with no
 * lexical/vector hit still gets one bounded AGE lookup without exposing any
 * hidden document metadata to the caller.
 */
export async function expandFromQueryPlan(
	plan: QueryPlan,
	limit = 20,
): Promise<RelatedDoc[]> {
	if (!config.GRAPH_SEARCH_ENABLED) return [];
	const terms = dedupe([
		...plan.concepts,
		...plan.namedEntities,
		...plan.translations,
		...plan.synonyms,
	]).map((term) => term.toLocaleLowerCase());
	if (terms.length === 0) return [];
	const sql = await getGraphDbRequired();
	const boundedLimit = Math.max(1, Math.min(Math.floor(limit), 100));

	try {
		const cypher = buildQuerySeedCypher(terms, boundedLimit);
		const rows = await runCypher(sql, cypher, {
			columns:
				"neighbor_id agtype, generation_id agtype, relation agtype, hops agtype",
		});
		const seen = new Set<string>();
		const out: RelatedDoc[] = [];
		for (const row of rows) {
			const docId = stripQuotes(String(row.neighbor_id ?? ""));
			if (!docId || seen.has(docId)) continue;
			seen.add(docId);
			const hops = Number(row.hops);
			out.push({
				docId,
				generationId: stripQuotes(String(row.generation_id ?? "")),
				relationType: stripQuotes(String(row.relation ?? "QUERY_ENTITY")),
				hopDistance: Number.isFinite(hops) ? Math.max(1, hops) : 1,
			});
			if (out.length >= boundedLimit) break;
		}
		return out;
	} catch (err) {
		logger.warn({ err, terms: terms.length }, "Graph query seed lookup failed");
		throw err;
	}
}

/**
 * For each seed document id, find related documents reachable in at most
 * `maxHops` relationship hops in the AGE graph. Returns a Map keyed by
 * the seed doc id; an empty Map means "no graph expansion available".
 *
 * Each value is the list of related documents that the graph traversal
 * discovered from that seed, including the edge type and hop distance.
 */
export async function expandResults(
	docIds: string[],
	maxHops: number = DEFAULT_MAX_HOPS,
): Promise<Map<string, RelatedDoc[]>> {
	const out = new Map<string, RelatedDoc[]>();

	// Normalize the input — the caller-facing name is `docIds` (matches
	// the upstream search-route contract) but inside the function we treat
	// them as seeds for graph traversal.
	const seeds = dedupe(docIds);

	if (!config.GRAPH_SEARCH_ENABLED) return out;
	if (seeds.length === 0) return out;

	const clampedHops = Math.max(1, Math.min(Math.floor(maxHops), 3));

	const sql = await getGraphDbRequired();

	try {
		const rows = await runGraphRead(sql, buildTraversalSql(clampedHops), [
			seeds,
		]);

		for (const row of rows) {
			const seedId = stripQuotes(String(row.seed_id ?? ""));
			const neighborId = stripQuotes(String(row.neighbor_id ?? ""));
			if (!seedId || !neighborId || seedId === neighborId) continue;
			const relation = stripQuotes(String(row.relation ?? ""));
			const hops = Number(row.hops);
			const hopDistance = Number.isFinite(hops) ? hops : 1;
			const list = out.get(seedId) ?? [];
			list.push({
				docId: neighborId,
				generationId: stripQuotes(String(row.generation_id ?? "")),
				seedGenerationId: stripQuotes(String(row.seed_generation_id ?? "")),
				relationType: relation,
				hopDistance,
			});
			out.set(seedId, list);
		}
	} catch (err) {
		logger.warn({ err, seeds: seeds.length }, "Graph expansion query failed");
		throw err;
	}

	return out;
}

/**
 * Build the SQL that, for each seed Document id, walks up to `maxHops`
 * MENTIONS edges in either direction and returns every related Document
 * once per seed, with the length of the shortest path to it.
 *
 * This reads AGE's label tables directly instead of using a Cypher
 * variable-length path (`[:MENTIONS*1..n]`). For those, AGE copies the whole
 * graph into the memory of every backend that runs one, which can exhaust
 * the database container under concurrent searches. Fixed one-hop steps only
 * touch the edges around the seeds, through the start_id/end_id indexes.
 *
 * Keeping the shortest distance per vertex is equivalent to the path search
 * for callers: a walk that reuses an edge ends on a vertex that is already
 * known at a smaller distance.
 *
 * `$1` is the text[] of seed document ids. The caller must put `ag_catalog`
 * on the search_path, which resolves the agtype operators.
 */
function buildTraversalSql(maxHops: number): string {
	const steps: string[] = [];
	for (let hop = 1; hop <= maxHops; hop++) {
		const from = hop === 1 ? "seeds" : `hop${hop - 1}`;
		steps.push(`hop${hop} AS MATERIALIZED (
			SELECT DISTINCT f.seed_vertex, step.vertex
			FROM ${from} f
			CROSS JOIN LATERAL (
				SELECT m.end_id AS vertex FROM docs_graph."MENTIONS" m WHERE m.start_id = f.vertex
				UNION ALL
				SELECT m.start_id AS vertex FROM docs_graph."MENTIONS" m WHERE m.end_id = f.vertex
			) step
			WHERE step.vertex <> f.seed_vertex
		)`);
	}
	const reached = Array.from(
		{ length: maxHops },
		(_, index) =>
			`SELECT seed_vertex, vertex, ${index + 1} AS hops FROM hop${index + 1}`,
	).join(" UNION ALL ");
	return `
		WITH seeds AS MATERIALIZED (
			SELECT d.id AS seed_vertex, d.id AS vertex, d.properties
			FROM unnest($1::text[]) AS requested(doc_id)
			JOIN docs_graph."Document" d
				ON d.properties @> agtype_build_map('id', requested.doc_id)
		),
		${steps.join(",\n\t\t")},
		nearest AS (
			SELECT seed_vertex, vertex, min(hops) AS hops
			FROM (${reached}) reached
			GROUP BY seed_vertex, vertex
		)
		SELECT (seeds.properties -> '"id"'::agtype)::text AS seed_id,
		       (seeds.properties -> '"generation_id"'::agtype)::text AS seed_generation_id,
		       (neighbor.properties -> '"id"'::agtype)::text AS neighbor_id,
		       (neighbor.properties -> '"generation_id"'::agtype)::text AS generation_id,
		       'MENTIONS' AS relation,
		       nearest.hops
		FROM nearest
		JOIN seeds ON seeds.seed_vertex = nearest.seed_vertex
		JOIN docs_graph."Document" neighbor ON neighbor.id = nearest.vertex
	`;
}

/**
 * Drop empty / duplicate ids so we don't bloat the IN-list passed to Cypher.
 */
function dedupe(ids: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const id of ids) {
		if (typeof id !== "string") continue;
		const trimmed = id.trim();
		if (!trimmed || seen.has(trimmed)) continue;
		seen.add(trimmed);
		out.push(trimmed);
	}
	return out;
}

function buildQuerySeedCypher(terms: string[], limit: number): string {
	const termList = terms.map((term) => JSON.stringify(term)).join(", ");
	return `
		MATCH (entity)-[:MENTIONS]-(document:Document)
		WHERE toLower(entity.name) IN [${termList}]
		RETURN DISTINCT document.id AS neighbor_id,
		       document.generation_id AS generation_id,
		       'QUERY_ENTITY' AS relation,
		       1 AS hops
		ORDER BY hops ASC, neighbor_id ASC
		LIMIT ${limit}
	`;
}

/**
 * AGE's cypher() accepts a literal dollar-quoted string, but a fixed `$$`
 * delimiter is unsafe when an LLM or user term contains the same sequence.
 * Select a deterministic tag that cannot occur in the generated body.
 */
function buildCypherSql(cypher: string, columns: string): string {
	let tag = "hiai";
	while (cypher.includes(`$${tag}$`)) tag = `${tag}_x`;
	const quoted = `$${tag}$ ${cypher} $${tag}$`;
	return `SELECT * FROM cypher('docs_graph', ${quoted}) AS (${columns})`;
}

/**
 * Pin AGE reads to one pooled connection and put `ag_catalog` first.
 * `cypher()` is schema-qualified only through search_path; a round-robin
 * pool connection with `public` first can return zero rows without throwing,
 * which the orchestrator records as graphAttempted + graphFailed=false.
 */
async function runCypher(
	sql: GraphSqlClient,
	cypher: string,
	options: { columns: string },
): Promise<Array<Record<string, unknown>>> {
	return runGraphRead(sql, buildCypherSql(cypher, options.columns));
}

/**
 * Run one graph read in its own transaction. The graph only supplements
 * direct matches, so PostgreSQL cancels a read that outlives its usefulness;
 * a stricter role limit stays in force. JIT compilation costs more than these
 * short index lookups.
 */
async function runGraphRead(
	sql: GraphSqlClient,
	query: string,
	params: string[][] = [],
): Promise<Array<Record<string, unknown>>> {
	return sql.begin(async (tx) => {
		const [setting] = await tx.unsafe("SHOW statement_timeout");
		if (shouldCapStatement(setting?.statement_timeout)) {
			await tx.unsafe(
				`SET LOCAL statement_timeout = '${OPTIONAL_SEARCH_STATEMENT_TIMEOUT_MS}ms'`,
			);
		}
		await tx.unsafe("SET LOCAL jit = off");
		await tx.unsafe("SET LOCAL search_path = ag_catalog, public");
		return (await tx.unsafe(query, params)) as Array<Record<string, unknown>>;
	});
}

/**
 * AGE returns string values wrapped in double quotes (e.g. `"foo"`). Strip
 * the quotes so callers receive plain string ids usable as document ids.
 */
function stripQuotes(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

/** Test-only traversal SQL helper. */
export function _buildTraversalSql(maxHops: number = DEFAULT_MAX_HOPS): string {
	return buildTraversalSql(maxHops);
}

/** Test-only query-seed cypher helper. */
export function _buildQuerySeedCypher(terms: string[], limit = 20): string {
	return buildQuerySeedCypher(
		dedupe(terms),
		Math.max(1, Math.min(Math.floor(limit), 100)),
	);
}

/** Test-only SQL wrapper used to lock down dollar-quote injection safety. */
export function _buildQuerySeedSql(terms: string[], limit = 20): string {
	const boundedLimit = Math.max(1, Math.min(Math.floor(limit), 100));
	return buildCypherSql(
		buildQuerySeedCypher(dedupe(terms), boundedLimit),
		"neighbor_id agtype, generation_id agtype, relation agtype, hops agtype",
	);
}

/**
 * Test-only type alias — `GraphSqlClient` is re-exported so consumers can
 * write `import type { GraphSqlClient }` without reaching into `init.ts`.
 */
export type { GraphSqlClient };
