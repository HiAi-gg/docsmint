-- The UUID breaks ties in both scan directions. Keep deleted rows out of the scan.
CREATE INDEX "documents_workspace_title_cursor_idx"
  ON "documents" ("workspace_id", lower("title"), "id")
  WHERE "deleted_at" IS NULL AND "workspace_id" IS NOT NULL;
