import { Database } from "bun:sqlite";
import { type TenantContext, withTenant } from "@hiai-docs/db/with-tenant";
import { sql } from "drizzle-orm";
import {
	effectiveDocumentCategorySetCondition,
	tenantOwnerSql,
} from "../lib/content-access";

type SourceRow = { id: string; title: string; content: string };
function words(text: string) {
	return (
		text
			.normalize("NFC")
			.toLowerCase()
			.match(/[\p{L}\p{N}]+/gu) ?? []
	);
}
function trigrams(tokens: string[]) {
	const grams = new Set<string>();
	for (const token of tokens) {
		const padded = "  " + token + " ";
		for (let i = 2; i < padded.length; i++)
			grams.add(padded.slice(i - 2, i + 1).replaceAll(" ", "0"));
	}
	return [...grams];
}
// Contentless FTS is a candidate generator. Never serve a document from it.
export class CatalogIndex {
	private readonly db = new Database(":memory:");
	private readonly ids: string[] = [""];
	constructor() {
		this.db.run("PRAGMA temp_store=MEMORY");
		this.db.run("PRAGMA max_page_count=131072");
		this.db.run(
			"CREATE VIRTUAL TABLE docs USING fts5(title, body,content='', tokenize='porter unicode61')",
		);
		this.db.run("CREATE VIRTUAL TABLE grams USING fts5(tokens,content='')");
	}
	get size() {
		return this.ids.length - 1;
	}
	close() {
		this.db.close();
	}
	add(rows: SourceRow[]) {
		const add = this.db.query(
			"INSERT INTO docs(rowid,title,body) VALUES(?,?,?)",
		);
		const fuzzy = this.db.query("INSERT INTO grams(rowid,tokens) VALUES(?,?)");
		this.db.transaction(() => {
			for (const row of rows) {
				const id = this.ids.push(row.id) - 1;
				add.run(id, row.title, row.content);
				fuzzy.run(id, trigrams(words(row.title)).join(" "));
			}
		})();
	}
	lookup(text: string, limit: number) {
		const tokens = words(text);
		if (!tokens.length) return [];
		const query = tokens.map((t) => '"' + t + '"').join(" AND ");
		const hits = this.db
			.query<{ rowid: number }, [string, number]>(
				"SELECT rowid FROM docs WHERE docs MATCH ? ORDER BY bm25(docs,12,1),rowid LIMIT ?",
			)
			.all(query, limit);
		const grams = trigrams(tokens).slice(0, 64);
		const near = this.db
			.query<{ rowid: number }, [string, number]>(
				"SELECT rowid FROM grams WHERE grams MATCH ? ORDER BY bm25(grams),rowid LIMIT ?",
			)
			.all(grams.map((t) => '"' + t + '"').join(" OR "), limit);
		return [
			...new Set(
				[...hits, ...near]
					.map((hit) => this.ids[hit.rowid])
					.filter((id): id is string => !!id),
			),
		];
	}
}
export async function buildCatalogIndex(
	ctx: TenantContext,
	categoryId: string,
) {
	if (
		ctx.source !== "external" ||
		!ctx.workspaceId ||
		ctx.resourceScope?.categoryId !== categoryId ||
		!ctx.resourceScope.permissions.includes("read")
	)
		throw Error("Invalid index scope");
	const index = new CatalogIndex();
	try {
		await withTenant(ctx, async (tx) => {
			await tx.execute(sql`SET LOCAL jit=off`);
			await tx.execute(sql`SET LOCAL statement_timeout='15s'`);
			await tx.execute(sql`DECLARE catalog_rows NO SCROLL CURSOR FOR
 SELECT d.id,d.title,d.content FROM documents d WHERE ${tenantOwnerSql("d", ctx)}
 AND d.deleted_at IS NULL AND ${effectiveDocumentCategorySetCondition(sql`d.category_id`, sql`d.folder_id`, ctx, categoryId)}`);
			for (;;) {
				const rows = await tx.execute(sql`FETCH FORWARD 128 FROM catalog_rows`);
				if (!rows.length) break;
				index.add(rows as unknown as SourceRow[]);
			}
			await tx.execute(sql`CLOSE catalog_rows`);
		});
		return index;
	} catch (error) {
		index.close();
		throw error;
	}
}

export function matchesCatalogReader(ctx: TenantContext, scope?: string) {
	if (!scope) return false;
	const [reader, workspace, category] = scope.split(":");
	return Boolean(
		ctx.role === "user" &&
			ctx.source === "external" &&
			ctx.actorRole === "viewer" &&
			ctx.userId === reader &&
			ctx.workspaceId === workspace &&
			ctx.resourceScope?.kind === "category" &&
			ctx.resourceScope.categoryId === category &&
			ctx.resourceScope.permissions.includes("read"),
	);
}

// Only plain relevance requests can use the bounded lexical shortlist.
// Expansion controls query variants, not which index is authorized.
export function useCatalogIndex(
	ctx: TenantContext,
	scope: string | undefined,
	category: string | undefined,
	query: {
		q?: string;
		queryExpansion: "auto" | "cross_language";
		sort: string;
		folder?: string;
		folderId?: string;
		tags?: string;
		tagIds?: readonly string[];
		dateFrom?: string;
		dateTo?: string;
	},
) {
	const text = query.q?.trim();
	return Boolean(
		text &&
			text.length <= 200 &&
			category &&
			ctx.resourceScope?.categoryId === category &&
			matchesCatalogReader(ctx, scope) &&
			!query.folder &&
			!query.folderId &&
			!query.tagIds?.length &&
			!query.tags &&
			!query.dateFrom &&
			!query.dateTo &&
			query.sort === "relevance" &&
			!/(?:^|\s)(?:-|OR\s)|"/u.test(text),
	);
}

// A verified full-workspace member can filter by the configured category.
// This is only an ID shortlist. No reader identity, contents or permissions
// are borrowed. SQL still checks visibility, category and lexical match.
export function memberLexicalCandidates(
	ctx: TenantContext,
	scope: string | undefined,
	category: string | undefined,
	term: string,
	limit: number,
	index = getCatalogIndex(),
) {
	if (
		!index ||
		!scope ||
		!category ||
		!ctx.workspaceId ||
		!ctx.actorRole ||
		ctx.role !== "user" ||
		ctx.source !== "external" ||
		ctx.resourceScope ||
		!term.trim() ||
		term.length > 200 ||
		/(?:^|\s)(?:-|OR\s)|"/u.test(term)
	)
		return undefined;
	const [, workspaceId, categoryId] = scope.split(":");
	if (workspaceId !== ctx.workspaceId || categoryId !== category)
		return undefined;
	return index.lookup(term, Math.max(64, limit));
}

let current: CatalogIndex | undefined;
export function getCatalogIndex() {
	return current;
}
export async function refreshCatalog(scope: string) {
	const [userId, workspaceId, categoryId] = scope.split(":");
	if (!userId || !workspaceId || !categoryId)
		throw Error("Invalid search scope");
	const next = await buildCatalogIndex(
		{
			userId,
			workspaceId,
			role: "user",
			source: "external",
			actorRole: "viewer",
			resourceScope: { kind: "category", categoryId, permissions: ["read"] },
		},
		categoryId,
	);
	const old = current;
	current = next;
	old?.close();
	return next.size;
}
