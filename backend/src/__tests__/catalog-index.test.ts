import { expect, test } from "bun:test";
import type { TenantContext } from "@hiai-docs/db/with-tenant";
import {
	CatalogIndex,
	matchesCatalogReader,
	useCatalogIndex,
} from "../search/catalog-index";
import { analyzeQuery } from "../search/query-analyzer";
import { retrieveFastChannels } from "../search/retrievers";

const reader: TenantContext = {
	userId: "u",
	workspaceId: "w",
	role: "user",
	source: "external",
	actorRole: "viewer",
	resourceScope: { kind: "category", categoryId: "c", permissions: ["read"] },
};
test("catalog requires the exact verified principal and scope", () => {
	expect(matchesCatalogReader(reader, "u:w:c")).toBe(true);
	expect(matchesCatalogReader(reader, undefined)).toBe(false);
	for (const scope of ["", "other:w:c", "u:wrong:c", "u:w:other"])
		expect(matchesCatalogReader(reader, scope)).toBe(false);
	expect(
		matchesCatalogReader({ ...reader, actorRole: "editor" }, "u:w:c"),
	).toBe(false);
	expect(
		matchesCatalogReader({ ...reader, resourceScope: undefined }, "u:w:c"),
	).toBe(false);
});
test("catalog finds body matches beyond 5000 and supports typo candidates, Unicode and literal input", () => {
	const db = new CatalogIndex();
	try {
		db.add(
			Array.from({ length: 5010 }, (_, i) => ({
				id: String(i),
				title: "Reference",
				content: "Information",
			})),
		);
		db.add([
			{ id: "a", title: "Сантехник", content: "plumber tools" },
			{ id: "b", title: "Automation", content: "Slack API" },
		]);
		expect(db.lookup("сантехнег", 4)).toContain("a");
		expect(db.lookup("plumber", 4)).toContain("a");
		expect(db.lookup("Slack API", 4)).toContain("b");
		expect(db.lookup('!!!"', 4)).toEqual([]);
		expect(db.lookup("information", 4).length).toBeLessThanOrEqual(8);

		// Exact match remains discoverable alongside typo candidates
		expect(db.lookup("Сантехник", 4)).toContain("a");

		// No IDs repeat in lookup results
		const typoResults = db.lookup("сантехнег", 4);
		expect(new Set(typoResults).size).toBe(typoResults.length);
		expect(new Set(db.lookup("Slack API", 4)).size).toBe(db.lookup("Slack API", 4).length);

		// Repeated queries give stable results
		const run1 = db.lookup("сантехнег", 4);
		const run2 = db.lookup("сантехнег", 4);
		expect(run1).toEqual(run2);

		// Exact title versus one-character typo in same script (Cyrillic)
		expect(db.lookup("Сантехник", 4)).toContain("a");
		expect(db.lookup("сантехнег", 4)).toContain("a");
	} finally {
		db.close();
	}
});
test("catalog IDs cannot bypass SQL visibility or inject foreign candidates", async () => {
	const results = await retrieveFastChannels(reader, analyzeQuery("term"), {
		categoryId: "c",
		catalogLookup: () => ["a"],
		execute: async () => [
			{ document_id: "b", workspace_id: "w", score: 1 },
			{ document_id: "a", workspace_id: "wrong", score: 1 },
			{ document_id: "a", workspace_id: "w", score: 1 },
		],
	});
	expect(results.map((r) => r.channel)).toEqual(["exact", "fts", "fuzzy"]);
	for (const r of results)
		expect(r.candidates.map((c) => c.documentId)).toEqual(["a"]);
	await expect(
		retrieveFastChannels(reader, analyzeQuery("term"), {
			categoryId: "wrong",
			catalogLookup: () => ["a"],
		}),
	).rejects.toThrow("Invalid search scope");
});

import { localCatalogExpansion } from "../search/catalog-expansion";

test("catalog glossary keeps qualifiers and rejects unrelated terms", () => {
	for (const term of ["сантехник", "сантехнег", "canalizador", "plombier"])
		expect(
			localCatalogExpansion(analyzeQuery(term))?.plan.translations,
		).toEqual(["plumber"]);
	expect(
		localCatalogExpansion(analyzeQuery("электрик"))?.plan.translations,
	).toEqual(["electrician"]);
	for (const term of ["электрик авто", "автоматизация", "плотник по дереву"])
		expect(localCatalogExpansion(analyzeQuery(term))).toBeNull();
});

test("plain catalog reads use the authorized index in either expansion mode", () => {
	const query = {
		q: "Slack API",
		sort: "relevance",
		queryExpansion: "auto" as const,
	};
	expect(useCatalogIndex(reader, "u:w:c", "c", query)).toBe(true);
	expect(
		useCatalogIndex(reader, "u:w:c", "c", {
			...query,
			queryExpansion: "cross_language",
		}),
	).toBe(true);
	for (const patch of [
		{ folderId: "x" },
		{ folder: "x" },
		{ tagIds: ["t"] },
		{ tags: "tag" },
		{ dateFrom: "today" },
		{ dateTo: "today" },
		{ sort: "name_asc" },
		{ q: '"phrase"' },
		{ q: "A OR B" },
		{ q: "term -excluded" },
		{ q: "a".repeat(201) },
	])
		expect(useCatalogIndex(reader, "u:w:c", "c", { ...query, ...patch })).toBe(
			false,
		);
	expect(useCatalogIndex(reader, "u:w:c", "other", query)).toBe(false);
	expect(useCatalogIndex(reader, "u:w:c", undefined, query)).toBe(false);
	expect(useCatalogIndex(reader, "another:w:c", "c", query)).toBe(false);
	expect(useCatalogIndex(reader, undefined, "c", query)).toBe(false);
});
