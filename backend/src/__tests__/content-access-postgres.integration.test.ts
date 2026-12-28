import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import postgres from "postgres";
import {
	effectiveDocumentCategorySetCondition,
	effectiveDocumentCategorySql,
	resolveFolderEffectiveCategory,
} from "../lib/content-access";

const databaseUrl = process.env.CONTENT_ACCESS_TEST_DATABASE_URL;

test.skipIf(!databaseUrl)(
	"recursive folder category resolution executes on PostgreSQL",
	async () => {
		const client = postgres(databaseUrl as string, { max: 1 });
		const dialect = new PgDialect();
		const ownerId = crypto.randomUUID();
		const categoryId = crypto.randomUUID();
		const parentId = crypto.randomUUID();
		const childId = crypto.randomUUID();
		try {
			await client.begin(async (tx) => {
				await tx`CREATE TEMP TABLE folders (id uuid PRIMARY KEY, owner_id uuid NOT NULL, workspace_id text, parent_id uuid, category_id uuid) ON COMMIT DROP`;
				await tx`SET LOCAL search_path TO pg_temp`;
				await tx`INSERT INTO folders (id, owner_id, parent_id, category_id) VALUES (${parentId}::uuid, ${ownerId}::uuid, NULL, ${categoryId}::uuid), (${childId}::uuid, ${ownerId}::uuid, ${parentId}::uuid, NULL)`;
				const executor = {
					execute: async (query: Parameters<PgDialect["sqlToQuery"]>[0]) => {
						const rendered = dialect.sqlToQuery(query);
						return tx.unsafe(rendered.sql, rendered.params as never[]);
					},
				};
				await expect(
					resolveFolderEffectiveCategory(
						executor,
						{
							userId: ownerId,
							source: "personal",
							role: "user",
						},
						childId,
					),
				).resolves.toBe(categoryId);
			});
		} finally {
			await client.end();
		}
	},
);

test.skipIf(!databaseUrl)(
	"search category sets preserve tenant bounds and nearest category overrides on PostgreSQL",
	async () => {
		const client = postgres(databaseUrl as string, { max: 1 });
		const dialect = new PgDialect();
		const allowed = crypto.randomUUID();
		const denied = crypto.randomUUID();
		const owner = crypto.randomUUID();
		const root = crypto.randomUUID();
		const child = crypto.randomUUID();
		const override = crypto.randomUUID();
		const branch = crypto.randomUUID();
		const remote = crypto.randomUUID();
		const hidden = crypto.randomUUID();
		const ctx = {
			userId: owner,
			workspaceId: "test-workspace",
			source: "external",
			role: "user",
		} as const;
		try {
			await client.begin(async (tx) => {
				await tx`CREATE TEMP TABLE folders (id uuid PRIMARY KEY, workspace_id text NOT NULL, parent_id uuid, category_id uuid) ON COMMIT DROP`;
				await tx`CREATE TEMP TABLE docs (id integer PRIMARY KEY, workspace_id text NOT NULL, folder_id uuid, category_id uuid) ON COMMIT DROP`;
				await tx`SET LOCAL search_path TO pg_temp`;
				await tx`INSERT INTO folders VALUES
					(${root}::uuid, ${ctx.workspaceId}, NULL, ${allowed}::uuid),
					(${child}::uuid, ${ctx.workspaceId}, ${root}::uuid, NULL),
					(${override}::uuid, ${ctx.workspaceId}, ${child}::uuid, ${denied}::uuid),
					(${branch}::uuid, ${ctx.workspaceId}, ${override}::uuid, NULL),
					(${remote}::uuid, 'other-workspace', ${root}::uuid, NULL),
					(${hidden}::uuid, ${ctx.workspaceId}, ${remote}::uuid, NULL)`;
				await tx`INSERT INTO docs VALUES
					(1, ${ctx.workspaceId}, ${child}::uuid, NULL),
					(2, ${ctx.workspaceId}, ${branch}::uuid, NULL),
					(3, ${ctx.workspaceId}, ${branch}::uuid, ${allowed}::uuid),
					(4, ${ctx.workspaceId}, ${child}::uuid, ${denied}::uuid),
					(5, ${ctx.workspaceId}, ${hidden}::uuid, NULL),
					(6, ${ctx.workspaceId}, NULL, NULL),
					(7, ${ctx.workspaceId}, NULL, ${allowed}::uuid),
					(8, 'other-workspace', ${remote}::uuid, ${allowed}::uuid)`;
				// Autovacuum never analyzes temporary tables. Use actual row counts
				// so the reference recursive query plans for this tiny fixture.
				await tx`ANALYZE folders, docs`;
				const select = async (condition: ReturnType<typeof sql>) => {
					const query = dialect.sqlToQuery(sql`SELECT d.id FROM docs d
						WHERE d.workspace_id = ${ctx.workspaceId} AND ${condition} ORDER BY id`);
					return Array.from(
						await tx.unsafe(query.sql, query.params as never[]),
						(row) => row.id,
					);
				};
				const candidate = await select(
					effectiveDocumentCategorySetCondition(
						sql`d.category_id`,
						sql`d.folder_id`,
						ctx,
						allowed,
					),
				);
				expect(candidate).toEqual([1, 3, 7]);
				// Exercise a page boundary inside a title tie, with an excluded
				// nested override and a direct document override on either side.
				const visible = effectiveDocumentCategorySetCondition(
					sql`d.category_id`,
					sql`d.folder_id`,
					ctx,
					allowed,
				);
				const page = async (after: number) => {
					const query = dialect.sqlToQuery(sql`
						WITH eligible AS (
							SELECT d.id, lower(CASE WHEN d.id < 5 THEN 'A' ELSE 'B' END) AS title
							FROM docs d WHERE d.workspace_id = ${ctx.workspaceId} AND ${visible}
						)
						SELECT id, (SELECT count(*)::int FROM eligible) AS total
						FROM eligible WHERE (title, id) > ('a', ${after}::int)
						ORDER BY title, id LIMIT 2`);
					return Array.from(
						await tx.unsafe(query.sql, query.params as never[]),
						(row) => [row.id, row.total],
					);
				};
				expect(await page(0)).toEqual([
					[1, 3],
					[3, 3],
				]);
				expect(await page(1)).toEqual([
					[3, 3],
					[7, 3],
				]);
				expect(await page(3)).toEqual([[7, 3]]);
				expect(candidate).toEqual(
					await select(effectiveDocumentCategorySql("d", ctx, allowed)),
				);
			});
		} finally {
			await client.end();
		}
	},
	30_000,
);

test.skipIf(!databaseUrl)(
	"occupied replay keys distinguish authorized replay from a non-disclosing conflict",
	async () => {
		const client = postgres(databaseUrl as string, { max: 1 });
		try {
			await client.begin(async (tx) => {
				await tx`CREATE TEMP TABLE replay_documents (id uuid PRIMARY KEY, category_id uuid, deleted_at timestamptz) ON COMMIT DROP`;
				await tx`CREATE TEMP TABLE replay_operations (workspace_id text, actor_user_id uuid, idempotency_key text, document_id uuid REFERENCES replay_documents(id), UNIQUE(workspace_id, actor_user_id, idempotency_key)) ON COMMIT DROP`;
				const actorId = crypto.randomUUID();
				const allowedCategory = crypto.randomUUID();
				const deniedCategory = crypto.randomUUID();
				const allowedDocument = crypto.randomUUID();
				const deniedDocument = crypto.randomUUID();
				await tx`INSERT INTO replay_documents VALUES (${allowedDocument}::uuid, ${allowedCategory}::uuid, NULL), (${deniedDocument}::uuid, ${deniedCategory}::uuid, NULL)`;
				await tx`INSERT INTO replay_operations VALUES ('workspace', ${actorId}::uuid, 'allowed-key', ${allowedDocument}::uuid), ('workspace', ${actorId}::uuid, 'occupied-key', ${deniedDocument}::uuid)`;
				const lookup = (key: string) =>
					tx`SELECT d.id, (d.deleted_at IS NULL AND d.category_id = ${allowedCategory}::uuid) AS authorized FROM replay_operations o JOIN replay_documents d ON d.id = o.document_id WHERE o.workspace_id = 'workspace' AND o.actor_user_id = ${actorId}::uuid AND o.idempotency_key = ${key}`;
				const [allowed] = await lookup("allowed-key");
				const [occupied] = await lookup("occupied-key");
				expect(allowed?.authorized).toBe(true);
				expect(occupied?.authorized).toBe(false);
				expect(occupied?.id).toBe(deniedDocument);
			});
		} finally {
			await client.end();
		}
	},
);
