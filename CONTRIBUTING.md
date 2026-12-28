# Contributing to DocsMint

Thanks for your interest in contributing!

## Pick a first test

1. Choose an unclaimed [good first issue](https://github.com/HiAi-gg/docsmint/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22). Comment with what you plan to check and check for other volunteers before starting. Let others know if you stop.
2. Work in a fork of the public repository. Use a disposable local environment and synthetic fixtures. You need no access to private code, hosted workspaces, credentials or deployment systems.
3. Run the command in the issue and reply there using [FEEDBACK.md](FEEDBACK.md). A reproducible failure or a clearly explained blocker is useful. A report alone is welcome.
4. For a test or fix, open a focused pull request from your fork. Link the issue, include the report and explain what changed. Keep generated files and private logs out of the diff.

Maintainers review changes before approving first-time contributors' fork workflows. Review the exact commit, including scripts, dependencies and workflow changes, before testing it in isolation. Never run untrusted code with deployment secrets. Only maintainers merge changes. They may request revisions or decline a submission. Preserve contributor attribution when merging.

Participation is voluntary and unpaid. An issue, label or assignment offers no employment or payment. You retain authorship and submit your contributions under the existing [Apache License 2.0](LICENSE). Only submit work you have the right to share.

## Getting Started

1. Fork the repository
2. Clone your fork
3. Create a feature branch: `git checkout -b feature/my-change`
4. Make your changes
5. Run checks: `bun run lint && bun run typecheck`
6. Commit with a clear message
7. Push and open a Pull Request

## Branch Naming

- `feature/description` — new features
- `fix/description` — bug fixes
- `refactor/description` — code refactoring
- `docs/description` — documentation changes

## Commit Messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add document version diff view
fix: resolve search pagination off-by-one
refactor: extract folder tree into separate component
docs: update API reference for share endpoints
```

## Code Style

- **Runtime**: Bun only (no npm/yarn)
- **Modules**: ESM only (`import`/`export`, no `require`)
- **TypeScript**: strict mode, no `any` types
- **Language**: English only — code, comments, docs, commit messages
- **Validation**: Zod for all API inputs
- **No Playwright**: use agent-browser for E2E tests

## Keyboard Shortcuts

The frontend has a global keyboard registry
(`frontend/src/lib/stores/keyboard.svelte.ts`) with scoped handlers. When
adding a new shortcut:

- **Pick an existing scope** (`global`, `editor`, `dialog`, `list`) or
  introduce a new one in `getShortcutsByScope`. New scopes must be added
  to the `SCOPES_ORDER` array in `ShortcutHelp.svelte` so users can
  discover them via the `?` help overlay.
- **Use the cross-platform modifier syntax**: write `mod+k`, not `cmd+k`
  or `ctrl+k`. The store translates `mod` to `⌘` on macOS and `Ctrl` on
  every other platform, matching the convention used in shadcn-svelte
  examples.
- **Always set `overrideInput`** explicitly. Use `true` when the shortcut
  must fire from inside an input/textarea (e.g. QuickSearch, dialog
  close); use `false` for shortcuts that should only fire outside text
  fields (the default for app-level bindings like `?`).
- **Register on mount, unregister on cleanup**. Always pair
  `registerShortcut` with an `unregisterShortcut` in the component's
  `$effect` cleanup so leaving a page releases the binding.
- **Don't shadow browser/OS defaults**. Reserve `Cmd+1..9` for the
  browser's tab-switching; prefer `Cmd+Shift+Digit` for app-level jumps.
- **Document every shortcut** in `docs/USAGE.md` and add
  a matching `m.shortcut_help_*` message in `frontend/messages/en.json`
  so the `?` overlay stays in sync with the source of truth.

## Project Structure

```
docsmint/
├── backend/          # Elysia API (Bun)
├── frontend/         # SvelteKit (Svelte 5 + Tailwind v4)
├── packages/db/      # Drizzle ORM schema + migrations
├── packages/sdk/     # Published TypeScript client and frontend contracts
├── packages/cli/     # Bun CLI
├── packages/mcp-server/ # MCP stdio/HTTP server, prompts, resources, and Skill
├── docker-compose.yml
└── .env.example
```

## Testing

```bash
# Backend unit tests
cd backend && bun test

# Frontend tests
cd frontend && bun run test

# Type check everything
bun run typecheck
```

## Pull Request Checklist

- [ ] Code compiles without errors (`bun run typecheck`)
- [ ] Linting passes (`bun run lint`)
- [ ] Tests pass (`bun test`)
- [ ] SDK builds successfully (`cd packages/sdk && bun run build`)
- [ ] No hardcoded secrets or paths
- [ ] Commit messages follow Conventional Commits
- [ ] Changes are focused — one feature/fix per PR

## Extension Guide

DocsMint exposes three stable integration surfaces. Use these instead of forking core.

### npm SDK — programmatic API access

```bash
bun add @hiai-gg/docsmint
```

```ts
import { DocsClient } from "@hiai-gg/docsmint";

const docs = new DocsClient({
  baseUrl: "https://your-docsmint-host.com",
  apiKey: process.env.HIAI_DOCS_API_KEY ?? "",
});

const { items } = await docs.listDocs();
const results = await docs.search("knowledge base setup");
```

The SDK has no runtime dependencies. Full method list in [packages/sdk/README.md](packages/sdk/README.md).

### Drizzle schema import — shared table definitions

If you share the same PostgreSQL database and want typed queries against DocsMint tables:

```ts
import { documents, folders, tags } from "@hiai-gg/docsmint/schema";
import { drizzle } from "drizzle-orm/postgres-js";
```

Peer deps required: `drizzle-orm`, `postgres`.

### MCP server — AI agent integration

Point a Model Context Protocol client (Claude, Cursor, etc.) at the built-in MCP server:

```bash
HIAI_DOCS_URL=http://localhost:50700 \
HIAI_DOCS_API_KEY='your-global-or-category-key' \
bun run packages/mcp-server/src/index.ts
```

The server is in `packages/mcp-server/` and exposes the same 17 document-manager
tools documented in [packages/mcp-server/README.md](packages/mcp-server/README.md).

### What NOT to add to core

The following are intentionally outside the DocsMint core:

- Product-specific analytics or usage tracking
- White-label UI themes
- Custom auth providers (use `.env`-configurable Better Auth plugins instead)
- Domain-specific document schemas (extend via the API, not the Drizzle schema)
- Features that require new env vars not related to the core knowledge-base use case

If you are unsure, open a GitHub Discussion before writing code.

---

## Questions?

Open an issue or start a discussion on GitHub.

### DocsMint build hosts

Run CI from a clean checkout of the exact commit on BUILD-01. DEV-01 is the fallback. GitHub stores source and pull requests. GitHub Actions is reserved for publishing the certified OSS npm package. GHCR distributes container images. A verification run does not publish images or deploy services.

Set `DOCSMINT_CI_RECEIPTS` to an absolute directory outside the checkout and run `bash run_ci.sh` with Bun 1.4.5 and a dedicated rootless Docker daemon with Compose. The run exercises services on local ports, stores scan and smoke evidence in that directory, and returns a nonzero exit status on failure.

For an OSS release, follow [Releasing](docs/RELEASING.md#3-publish). The native
release operator verifies the exact BUILD-01 archive and scan results before it
dispatches the short npm workflow. npm Trusted Publishing authorizes that workflow.

For unattended publication, install `scripts/publish-native-on-tag.sh` in
`~/.local/lib/docsmint-ci/` and the unit files from `scripts/native-release/` in
`~/.config/systemd/user/`. The timer reuses the native CI dispatch environment.
The operator host needs ORAS and an authenticated GitHub
CLI with workflow dispatch access. Set `DOCSMINT_GHCR_TOKEN_FILE` to the stored
GHCR credential for staging artifacts in `ghcr.io/hiai-gg/docsmint-npm`. Keep the separately scoped MCP
Registry key in `~/.config/docsmint-release/mcp-registry-github-pat` with mode
`600`. Reload the user units and enable `docsmint-oss-publish.timer`. The timer
waits for a single annotated stable tag on the current main commit and a
successful BUILD-01 result for that exact SHA. Its default `--check` mode verifies
the artifact locally.
