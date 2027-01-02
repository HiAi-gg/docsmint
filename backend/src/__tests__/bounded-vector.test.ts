import { expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import {
	type RetrieverOptions,
	retrieveFastChannels,
} from "../search/retrievers";
import type { QueryPlan } from "../search/types";

const plan: QueryPlan = {
	original: "example",
	normalized: "example",
	detectedLanguage: "en",
	translations: [],
	synonyms: [],
	concepts: [],
	namedEntities: [],
};
async function capture(filters: RetrieverOptions = {}) {
	const rendered: string[] = [];
	const results = await retrieveFastChannels(
		{
			userId: "owner",
			role: "user",
			source: "external",
			workspaceId: "workspace-a",
		},
		plan,
		{
			...filters,
			queryEmbedding: {
				ok: true,
				vector: Array(1024).fill(0.01),
				model: "example",
				provider: "primary",
				dimensions: 1024,
				profile: "example:1024:v1",
			},
			execute: async (channel, _, _query, large) => {
				if (channel !== "vector") return [];
				if (large) {
					for (const q of [large.probe, large.nearest]) {
						const row = new PgDialect().sqlToQuery(q);
						rendered.push(row.sql);
					}
				}
				return [
					{ document_id: "excluded", workspace_id: "workspace-b", score: 1 },
					{ document_id: "visible", workspace_id: "workspace-a", score: 0.99 },
				];
			},
		},
	);
	return {
		rendered,
		ids: results
			.find((x) => x.channel === "vector")
			?.candidates.map((x) => x.documentId),
	};
}
test("full workspace probes size and limits eligible chunks before grouping", async () => {
	const {
		rendered: [probe, nearest = ""],
		ids,
	} = await capture();
	expect(ids).toEqual(["visible"]);
	expect(probe).toContain("OFFSET");
	expect(probe).toContain("d.workspace_id =");
	const cutoff = nearest.indexOf("ORDER BY distance ASC");
	expect(cutoff).toBeGreaterThan(0);
	for (const predicate of [
		"d.workspace_id =",
		"de.workspace_id =",
		"d.deleted_at IS NULL",
		"d.active_embedding_generation = de.generation_id",
		"d.embedding_profile = de.embedding_profile",
		"de.embedding_profile =",
		"de.is_valid = true",
		"vector_norm(de.embedding) >",
	]) {
		expect(nearest.slice(0, cutoff)).toContain(predicate);
	}
	expect(nearest).toMatch(
		/ORDER BY distance ASC\s+LIMIT[\s\S]*GROUP BY[\s\S]*ORDER BY score DESC, document_id ASC/,
	);
});
test("folder, tag and explicit document grants never use workspace-wide nearest chunks", async () => {
	for (const scope of [
		{ documentIds: ["visible"] },
		{ filters: { folderId: "f" } },
		{ filters: { tagIds: ["t"] } },
		{ filters: { tagNames: ["example"] } },
	]) {
		expect((await capture(scope)).rendered).toEqual([]);
	}
});

test("category eligibility is inside both the sample and the nearest scan", async () => {
	const { rendered, ids } = await capture({ categoryId: "a" });
	expect(ids).toEqual(["visible"]);
	expect(rendered).toHaveLength(2);
	for (const [index, boundary] of [
		"OFFSET",
		"ORDER BY distance ASC",
	].entries()) {
		const query = rendered[index] ?? "";
		expect(query).toContain(boundary);
		const scope = query.slice(0, query.indexOf(boundary));
		expect(scope).toContain("d.category_id =");
		expect(scope).toContain("WITH RECURSIVE visible_folders");
		expect(scope).toContain("d.workspace_id =");
	}
});
