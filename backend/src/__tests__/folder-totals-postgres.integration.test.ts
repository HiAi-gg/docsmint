import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { folderTotals } from "../lib/folder-totals";

const url = Bun.env.CONTENT_ACCESS_TEST_DATABASE_URL;
test.skipIf(!url)(
	"subtree totals isolate inherited scopes, overrides, owners and cycles",
	async () => {
		const client = postgres(url as string, { max: 1 });
		try {
			await client.begin(async (tx) => {
				await tx`create temporary table folders(id int,parent_id int,category_id text,workspace_id text,owner_id text) on commit drop`;
				await tx`create temporary table documents(folder_id int,category_id text,workspace_id text,owner_id text,deleted_at timestamp) on commit drop`;
				await tx`insert into folders values (1,null,'a','w','u'),(2,1,null,'w','u'),(3,2,'b','w','u'),(4,3,null,'w','u'),(5,2,null,'z','u'),(6,7,'a','w','u'),(7,6,null,'w','u'),(8,null,'a',null,'u'),(9,null,null,null,'v')`;
				await tx`insert into documents values (2,null,'w','u',null),(2,'b','w','u',null),(2,null,'w','u',now()),(2,null,'z','u',null),(4,null,'w','u',null),(8,null,null,'u',null)`;
				async function totals(restricted: boolean, personal = false) {
					const fragment = folderTotals({
						ctx: {
							userId: "u",
							role: "user",
							source: personal ? "personal" : "external",
							workspaceId: personal ? undefined : "w",
						},
						restricted,
						categoryId: restricted ? "a" : null,
					});
					const q = new PgDialect().sqlToQuery(
						sql`select folders.id,docs,children from folders inner join ${fragment} on folder_totals.root=folders.id order by folders.id`,
					);
					return (await tx.unsafe(q.sql, q.params as string[])).map((r) => [
						r.id,
						r.docs,
						r.children,
					]);
				}
				expect(await totals(true)).toEqual([
					[1, 1, 1],
					[2, 1, 0],
					[6, 0, 1],
					[7, 0, 1],
				]);
				expect(await totals(false)).toEqual([
					[1, 3, 3],
					[2, 3, 2],
					[3, 1, 1],
					[4, 1, 0],
					[6, 0, 1],
					[7, 0, 1],
				]);
				expect(await totals(false, true)).toEqual([[8, 1, 0]]);
			});
		} finally {
			await client.end();
		}
	},
);
