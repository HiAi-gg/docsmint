import { expect, test } from "bun:test";
import postgres from "postgres";
import { _buildTraversalSql } from "../lib/graph/search-expansion";

const url = Bun.env.CONTENT_ACCESS_TEST_DATABASE_URL;

interface Row {
	seed_id: string;
	neighbor_id: string;
	hops: unknown;
}

const key = (row: Row) =>
	`${row.seed_id.replaceAll('"', "")}>${row.neighbor_id.replaceAll('"', "")}`;

test.skipIf(!url)(
	"graph expansion returns the same nearest documents as the Cypher path search",
	async () => {
		const client = postgres(url as string, { max: 1 });
		const rollback = new Error("rollback");
		try {
			await client.begin(async (tx) => {
				await tx.unsafe("LOAD 'age'");
				await tx.unsafe("SET LOCAL search_path = ag_catalog, public");
				// a-b share a topic, c is two topics away, d links to a directly,
				// e is unrelated. Entities also mention other entities.
				await tx.unsafe(`SELECT * FROM cypher('docs_graph', $$
					CREATE (a:Document {id: 'graph-test-a', generation_id: 'ga'}),
					       (b:Document {id: 'graph-test-b', generation_id: 'gb'}),
					       (c:Document {id: 'graph-test-c', generation_id: 'gc'}),
					       (d:Document {id: 'graph-test-d', generation_id: 'gd'}),
					       (e:Document {id: 'graph-test-e', generation_id: 'ge'}),
					       (t1:Topic {name: 'graph-test-1'}),
					       (t2:Concept {name: 'graph-test-2'}),
					       (t3:Topic {name: 'graph-test-3'}),
					       (a)-[:MENTIONS]->(t1), (b)-[:MENTIONS]->(t1),
					       (a)-[:MENTIONS]->(t2), (b)-[:MENTIONS]->(t2),
					       (t1)-[:MENTIONS]->(t3), (c)-[:MENTIONS]->(t3),
					       (d)-[:MENTIONS]->(a), (d)-[:MENTIONS]->(t1),
					       (e)-[:RELATED_TO]->(t1)
				$$) AS (r agtype)`);
				const seeds = ["graph-test-a", "graph-test-c", "missing' OR true --"];
				for (const hops of [1, 2, 3]) {
					const expected = new Map<string, number>();
					const paths = (await tx.unsafe(`SELECT * FROM cypher('docs_graph', $$
						MATCH path=(seed:Document)-[:MENTIONS*1..${hops}]-(neighbor:Document)
						WHERE seed.id IN ['graph-test-a', 'graph-test-c'] AND seed <> neighbor
						RETURN DISTINCT seed.id, neighbor.id, length(path)
					$$) AS (seed_id agtype, neighbor_id agtype, hops agtype)`)) as unknown as Row[];
					for (const row of paths) {
						const distance = Number(row.hops);
						const known = expected.get(key(row));
						if (known === undefined || distance < known)
							expected.set(key(row), distance);
					}
					const rows = (await tx.unsafe(_buildTraversalSql(hops), [
						seeds,
					])) as unknown as Row[];
					const actual = new Map(
						rows.map((row) => [key(row), Number(row.hops)]),
					);
					expect(rows).toHaveLength(actual.size);
					expect(Object.fromEntries(actual)).toEqual(
						Object.fromEntries(expected),
					);
					expect(actual.get("graph-test-a>graph-test-d")).toBe(1);
					expect(actual.has("graph-test-a>graph-test-b")).toBe(hops >= 2);
					expect(actual.has("graph-test-a>graph-test-c")).toBe(hops >= 3);
				}
				throw rollback;
			});
		} catch (error) {
			if (error !== rollback) throw error;
		} finally {
			await client.end();
		}
	},
);
