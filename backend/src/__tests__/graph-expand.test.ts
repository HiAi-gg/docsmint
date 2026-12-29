import { describe, expect, test } from "bun:test";

describe("graph expand module", () => {
	test("reads neighbors without a variable-length Cypher path", async () => {
		const { _buildTraversalSql } = await import(
			"../lib/graph/search-expansion"
		);
		const query = _buildTraversalSql(2);
		// AGE loads the whole graph into backend memory for `*1..n` paths.
		expect(query).not.toContain("cypher(");
		expect(query).toContain("unnest($1::text[])");
		expect(query).toContain("m.start_id = f.vertex");
		expect(query).toContain("m.end_id = f.vertex");
	});

	test("honors the maximum traversal depth in generated SQL", async () => {
		const { _buildTraversalSql } = await import(
			"../lib/graph/search-expansion"
		);
		for (const hops of [1, 2, 3]) {
			const query = _buildTraversalSql(hops);
			expect(query).toContain(`hop${hops} AS MATERIALIZED`);
			expect(query).not.toContain(`hop${hops + 1} `);
		}
	});

	test("expandResults returns empty Map when GRAPH_SEARCH_ENABLED is false", async () => {
		const { config } = await import("../lib/config");
		const prev = config.GRAPH_SEARCH_ENABLED;
		config.GRAPH_SEARCH_ENABLED = false;
		const { _resetGraphForTests } = await import("../lib/graph/init");
		_resetGraphForTests();
		try {
			const { expandResults } = await import("../lib/graph/search-expansion");
			const result = await expandResults(["doc-1", "doc-2"], 2);
			expect(result).toBeInstanceOf(Map);
			expect(result.size).toBe(0);
		} finally {
			config.GRAPH_SEARCH_ENABLED = prev;
		}
	});

	test("expandResults returns empty Map when no seed ids are provided", async () => {
		const { expandResults } = await import("../lib/graph/search-expansion");
		const empty = await expandResults([], 2);
		expect(empty.size).toBe(0);

		const withInvalid = await expandResults([""], 2);
		expect(withInvalid.size).toBe(0);
	});

	test("builds a query-plan entity seed traversal", async () => {
		const { _buildQuerySeedCypher } = await import(
			"../lib/graph/search-expansion"
		);
		const cypher = _buildQuerySeedCypher(["Authentication", "English"], 10);
		expect(cypher).toContain("MATCH (entity)-[:MENTIONS]-(document:Document)");
		expect(cypher).toContain("QUERY_ENTITY");
		expect(cypher).toContain("document.generation_id AS generation_id");
		expect(cypher).toContain("ORDER BY hops ASC, neighbor_id ASC");
		expect(cypher.indexOf("ORDER BY")).toBeLessThan(cypher.indexOf("LIMIT"));
		expect(cypher).toContain("LIMIT 10");
	});

	test("AGE search expansion pins cypher() to ag_catalog search_path", async () => {
		const source = await Bun.file(
			new URL("../lib/graph/search-expansion.ts", import.meta.url),
		).text();
		expect(source).toContain("SET LOCAL search_path = ag_catalog, public");
		expect(source).toContain("sql.begin");
		expect(source).toContain("SET LOCAL statement_timeout");
		expect(source).not.toContain("await sql.unsafe(");
	});

	test("uses a safe dollar tag for hostile query-plan terms", async () => {
		const { _buildQuerySeedSql } = await import(
			"../lib/graph/search-expansion"
		);
		const query = _buildQuerySeedSql(
			["safe$$ RETURN document", "break$hiai$ MATCH (x)"],
			10,
		);
		expect(query).toContain("cypher('docs_graph', $hiai_x$");
		expect(query).not.toContain("cypher('docs_graph', $$");
		expect(query).toContain("safe$$ RETURN document");
		expect(query.match(/\$hiai_x\$/g)).toHaveLength(2);
	});
});
