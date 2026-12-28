# Demo workspace

Seventeen short documents from **Fernway**, a fictional team that builds a
trail-planning app. Use them to try search, MCP clients, and version history
without uploading your own content. Every name, date, and number is invented.

With DocsMint running, create a global key in **Settings → API** and run:

```bash
HIAI_DOCS_URL=http://localhost:50700 \
HIAI_DOCS_API_KEY='your-global-key' \
bun scripts/seed-demo-workspace.ts
```

The script creates the folders, tags, and documents, then edits one document
twice so version history has something to show. It stops without writing if a
"Fernway" folder already exists. Delete that folder and its documents in the web
application when you are done.

Searches worth trying once indexing finishes:

| Query | What it shows |
| --- | --- |
| `how do we undo a bad deploy` | Finds the rollback runbook, although no word matches its title |
| `ofline maps` | Tolerates the typo |
| `restaurar copia de seguridad` | Spanish query, English backup guide |
| `why did we choose sqlite` | Finds a decision record |
