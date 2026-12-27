import { sql } from "drizzle-orm";
import { type ContentAccess, tenantOwnerSql } from "./content-access";

// Build the visible forest once. Counts and folder visibility must share the
// same statement snapshot, even during concurrent moves. Never join raw
// documents to each ancestor: aggregate by direct folder before rolling up.
export function folderTotals(
	access: Pick<ContentAccess, "ctx" | "restricted" | "categoryId">,
) {
	const { ctx, restricted, categoryId } = access;
	const visible = restricted
		? sql`
  SELECT id,parent_id FROM owned WHERE category_id = ${categoryId}
  UNION
  SELECT child.id,child.parent_id FROM owned child
  JOIN visible parent ON child.parent_id=parent.id
  WHERE child.category_id IS NULL
 `
		: sql`SELECT id,parent_id FROM owned`;
	return sql`(
  WITH RECURSIVE owned AS MATERIALIZED (
    SELECT f.id,f.parent_id,f.category_id FROM folders f WHERE ${tenantOwnerSql("f", ctx)}
  ), visible AS (${visible}),
  direct AS MATERIALIZED (
    SELECT d.folder_id,count(*) AS n FROM documents d
    JOIN visible f ON f.id=d.folder_id
    WHERE ${tenantOwnerSql("d", ctx)} AND d.deleted_at IS NULL
    ${restricted ? sql`AND (d.category_id IS NULL OR d.category_id = ${categoryId})` : sql``}
    GROUP BY d.folder_id
  ), tree(root,id) AS (
    SELECT id,id FROM visible
    UNION
    SELECT tree.root,child.id FROM tree JOIN visible child ON child.parent_id=tree.id
  )
  SELECT tree.root,coalesce(sum(direct.n),0)::int AS docs,(count(*)-1)::int AS children
  FROM tree LEFT JOIN direct ON direct.folder_id=tree.id
  GROUP BY tree.root
 ) AS folder_totals`;
}
