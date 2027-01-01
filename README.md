<h1 align="center">DocsMint</h1>

<p align="center">
  <strong>The self-hosted knowledge base your AI agents can read and edit.</strong>
</p>

<p align="center">
  Write in a rich editor or Markdown. Find documents by meaning, not only by
  exact words.<br>Use it on your computer and phone, and give Claude, ChatGPT, Gemini,
  and your own code access to the same workspace.
</p>

<p align="center">
  <a href="#quickstart"><strong>Self-host with Docker</strong></a> ·
  <a href="#connect-your-ai"><strong>Connect your AI</strong></a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="#contributing">Contribute</a>
</p>

<div align="center">

[![Release](https://img.shields.io/github/v/release/hiai-gg/docsmint?sort=semver)](https://github.com/hiai-gg/docsmint/releases)
[![Apache-2.0 License](https://img.shields.io/badge/License-Apache--2.0-green.svg)](LICENSE)
[![npm](https://img.shields.io/npm/v/@hiai-gg/docsmint?logo=npm)](https://www.npmjs.com/package/@hiai-gg/docsmint)
[![DocsMint MCP server](https://glama.ai/mcp/servers/HiAi-gg/docsmint/badges/score.svg)](https://glama.ai/mcp/servers/HiAi-gg/docsmint)
[![MCP Badge](https://lobehub.com/badge/mcp/hiai-gg-docsmint)](https://lobehub.com/mcp/hiai-gg-docsmint)

</div>

<p align="center">
  <img src="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/agent-edit.gif" width="100%" alt="An agent searches DocsMint, reads the rollback runbook, and adds a section to the release checklist">
</p>

<p align="center">
  <sub>A real Claude Code session on a self-hosted server, shortened. ChatGPT and Gemini
  get the same tools.
  <a href="https://github.com/HiAi-gg/docsmint/blob/main/docs/assets/tour.mp4">Watch the one-minute tour</a>.</sub>
</p>

## Quickstart

You need Docker with Compose v2, and either an
[OpenRouter](https://openrouter.ai/) API key or a local
[Ollama](https://ollama.com/) instance.

```bash
git clone https://github.com/HiAi-gg/docsmint.git
cd docsmint
bash scripts/quickstart.sh
```

The script creates `.env`, generates the secrets, builds the images, applies the
migrations, and starts everything. Then choose your AI provider in `.env` and
run the script again:

```dotenv
# Option 1: OpenRouter
OPENROUTER_API_KEY=sk-or-your-key

# Option 2: Ollama, after `ollama pull bge-m3` and `ollama pull qwen3:8b`
AI_PROVIDER=ollama
```

Open **http://localhost:50701** and create your account. To explore with sample
content, load the [demo workspace](examples/demo-workspace/README.md).

To pin a version, check out a tag from the
[releases page](https://github.com/HiAi-gg/docsmint/releases). For domains, TLS,
backups, and provider tuning, see the [deployment guide](docs/DEPLOYMENT.md).

<details>
<summary>Let a coding agent install it for you</summary>

```text
Install DocsMint from https://github.com/HiAi-gg/docsmint.
Verify Docker and Docker Compose v2, clone the repository, and run
`bash scripts/quickstart.sh`. Do not print or commit .env. Ask me to enter only
an OpenRouter key or select Ollama, then run quickstart again. Verify
http://localhost:50701, http://localhost:50700/api/health, and
`docker compose ps`. Do not replace Bun, rewrite migrations, disable GraphRAG,
or delete volumes.
```

</details>

## Use it everywhere

<img src="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/devices.webp" width="100%" alt="The same document open in DocsMint on a computer and on a phone">

**On your computer and phone.** The web app is the full product on both: write,
search, organize, and share. Serve it over HTTPS and install it from the browser,
with no app store involved.

**In the AI you already use.** Claude, ChatGPT, and Gemini work with the documents
on your server. You choose what each key may read or change.

**Coming next:** mobile apps and plugins for more AI providers. See the
[roadmap](docs/ROADMAP.md).

## Connect your AI

Every client gets the same 24 tools to search, read, write, and organize documents,
plus 2 prompts and 3 resources. A category key limits it to one part of your library.

| | On your computer | On the web and phone |
|---|---|---|
| **Claude** | Claude Code, Claude Desktop | [Custom connector](docs/SELF_HOSTED_MCP.md#claude) with your server's address and key |
| **ChatGPT** | [ChatGPT desktop app](docs/SELF_HOSTED_MCP.md#chatgpt), Codex | [Official plugin](#official-plugins) with a DocsMint account |
| **Gemini** | [Gemini CLI](docs/SELF_HOSTED_MCP.md#gemini) | Not supported yet |

Create a key in **Settings → API**, then connect over HTTP:

```bash
export HIAI_DOCS_API_KEY='your-global-or-category-key'

# Claude Code
claude mcp add --transport http docsmint http://localhost:50701/mcp \
  --header "Authorization: Bearer $HIAI_DOCS_API_KEY"

# ChatGPT desktop app and Codex share this setting
codex mcp add docsmint --url http://localhost:50701/mcp \
  --bearer-token-env-var HIAI_DOCS_API_KEY

# Gemini CLI
gemini mcp add --scope user --transport http docsmint http://localhost:50701/mcp \
  --header "Authorization: Bearer $HIAI_DOCS_API_KEY"
```

Cursor, Claude Desktop, and other clients that start a local process can use the
stdio bridge. It needs Bun 1.4.4 or later:

```json
{
  "mcpServers": {
    "docsmint": {
      "command": "npx",
      "args": ["--yes", "--package", "@hiai-gg/docsmint@2.2.21", "docsmint-mcp"],
      "env": {
        "HIAI_DOCS_URL": "http://localhost:50700",
        "HIAI_DOCS_API_KEY": "your-global-or-category-key"
      }
    }
  }
}
```

See the [complete MCP reference](https://github.com/HiAi-gg/docsmint/blob/main/packages/mcp-server/README.md)
for every tool and permission, and
[self-hosted MCP over HTTP](docs/SELF_HOSTED_MCP.md) for step-by-step client setup,
domains, and transport details.

### Official plugins

DocsMint is also in the plugin directories of
[Claude](https://claude.ai/customize/plugins/id/a2001d1e-62cd-4ceb-92ca-0cf51ce69546%40anthropic-plugin-directory)
and [ChatGPT](https://chatgpt.com/plugins/plugin_asdk_app_6aee4bd75bb8819197c055b36431a09b).
These plugins open documents in a hosted DocsMint account, which has a
[free plan](https://docsmint.com/mcp/connect?source=github_mcp). They do not connect
to your own server; use the setup above for that.

### Agent skills

[Skills](https://www.skills.sh/) teach your agent how to work with DocsMint. They are
plain text instructions without scripts:

```bash
npx skills add HiAi-gg/docsmint
```

| Skill | What your agent learns |
|---|---|
| [`docsmint`](skills/docsmint/SKILL.md) | Find, read, edit, and organize documents |
| [`docsmint-self-host`](skills/docsmint-self-host/SKILL.md) | Install a server and connect Claude, ChatGPT, or Gemini |
| [`docsmint-agent-memory`](skills/docsmint-agent-memory/SKILL.md) | Remember decisions and results between sessions |
| [`docsmint-doc-upkeep`](skills/docsmint-doc-upkeep/SKILL.md) | Find outdated instructions and update them |

## What you get

<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/editor-dark.webp"><img src="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/editor-light.webp" alt="The DocsMint editor with nested folders, tags, and a table"></picture>

Search with a typo, in another language, or by describing what you need:

<img src="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/search.gif" width="100%" alt="Searching for 'ofline maps', a Spanish phrase, and a question, each returning the right document first">

<table>
<tr>
<td width="62%"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/versions-dark.webp"><img src="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/versions-light.webp" alt="An earlier version of a document next to its version history"></picture></td>
<td width="38%"><img src="https://raw.githubusercontent.com/HiAi-gg/docsmint/main/docs/assets/permissions.webp" alt="Read, edit, and write permissions for a category API key"></td>
</tr>
<tr>
<td align="center">Open and restore earlier versions</td>
<td align="center">Choose what each key may do</td>
</tr>
</table>


- **An editor people enjoy using.** Tables, task lists, images, and code in a
  visual editor, with a Markdown view of the same document.
- **Search that understands the question.** Keywords, meaning, typo tolerance,
  and related documents in one result list, across languages.
- **Version history.** Open earlier versions, save named snapshots, and restore
  the one you need.
- **Import and export.** Bring in Markdown, text, JSON, and DOCX. Export Markdown,
  DOCX, and PDF.
- **Sharing.** Send a link with an optional password and expiry date.
- **Precise access for integrations.** Category keys grant `read`, `edit`, and
  `write` separately.
- **Your infrastructure.** Documents, search index, and files stay in your own
  PostgreSQL and S3-compatible storage. With Ollama, the AI models run locally too.

## How search works

```mermaid
flowchart LR
  Q[Query] --> K[Titles and keywords]
  Q --> F[Typo-tolerant match]
  Q --> V[Vector similarity]
  K --> R[Rank fusion]
  F --> R
  V --> R
  R --> C[Reranker]
  C --> G[Related documents<br>from the graph]
  G --> A[Results you may access]
```

Saving a document queues it for indexing in the background. If a model provider
fails, the last complete index stays searchable and the remaining search methods
keep working. Access rules apply before retrieval and again before results are
returned.

On our 24-document labeled corpus with 16 queries, adding the reranker (Voyage
rerank-2.5) raised MRR from 0.969 to 1.000 and nDCG@10 from 0.958 to 0.986
compared with rank fusion alone. That is a small regression set, not a general
benchmark. Reranking needs a provider with a rerank endpoint; without one, results
keep the fused order. The [architecture guide](docs/ARCHITECTURE.md) has the details.

## Use it from code or the terminal

One package, `@hiai-gg/docsmint`, contains the TypeScript SDK, the CLI, and the
MCP bridge. They connect to a running DocsMint server.

```ts
import { DocsClient } from '@hiai-gg/docsmint';

const docs = new DocsClient({
  baseUrl: 'http://localhost:50700',
  apiKey: process.env.HIAI_DOCS_API_KEY,
});

await docs.createDoc({ title: 'Meeting notes', content: '# Agenda' });
const results = await docs.search('what did we decide?');
```

```bash
bunx --package @hiai-gg/docsmint docsmint init --url http://localhost:50700 --key 'your-key'
bunx --package @hiai-gg/docsmint docsmint search "project architecture"
```

References: [SDK](https://github.com/HiAi-gg/docsmint/blob/main/packages/sdk/README.md) ·
[CLI](https://github.com/HiAi-gg/docsmint/blob/main/packages/cli/README.md) ·
[REST API](https://github.com/HiAi-gg/docsmint/blob/main/docs/API.md) ·
[OpenAPI](https://github.com/HiAi-gg/docsmint/blob/main/docs/openapi.json)

## How it compares

These are all good tools with different priorities. Checked in December 2026;
please [open an issue](https://github.com/HiAi-gg/docsmint/issues) if something
has changed.

| | DocsMint | [Outline](https://github.com/outline/outline) | [Docmost](https://github.com/docmost/docmost) | [AFFiNE](https://github.com/toeverything/AFFiNE) |
| --- | --- | --- | --- | --- |
| Main focus | Knowledge shared by people and agents | Team wiki | Team wiki and documentation | Documents, whiteboards, and databases |
| License | Apache-2.0 | BSL 1.1 | AGPL-3.0 core, commercial editions | MIT, separate license for the backend |
| MCP server | Included | Built in | Paid editions | Built in |

Choose one of the others if you mainly need whiteboards or a mature team wiki.
DocsMint is a better fit when agents work with your documents as often as people do.

## FAQ

**Do I need an AI provider?** The editor, folders, sharing, and keyword search work
without one. Semantic search and the document graph need OpenRouter, Ollama, or
another OpenAI-compatible provider.

**Does my content leave my server?** With `AI_PROVIDER=ollama`, the quickstart points
every model at your local instance. With a hosted provider, the text needed for
indexing and search is sent to that provider. An AI client you connect, such as
Claude, ChatGPT, or Gemini, also receives the documents it reads.

**Do I need a separate mobile app?** No. Open your server in the phone's browser, or
install it to the home screen. Editing needs a connection to your server.

**What is the difference between Cloud and self-hosted?** Cloud is managed for you
and adds browser sign-in for MCP clients. The self-hosted application is this
repository, and its MCP endpoint uses API keys.

**What runs in Docker?** The web application, the API, PostgreSQL 18 with pgvector
and Apache AGE, Redis, and SeaweedFS for files.

## What's new

Version 2.2.21 keeps graph search fast and the database's memory use low on
large workspaces. See the
[release notes](docs/release/v2.2.21-notes.md) and the [changelog](CHANGELOG.md).

## Contributing

Pick a [good first issue](https://github.com/HiAi-gg/docsmint/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)
or something marked [help wanted](https://github.com/HiAi-gg/docsmint/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22).
Testing an installation and reporting what happened helps as much as code. Start
with [CONTRIBUTING.md](CONTRIBUTING.md), and report vulnerabilities through
[SECURITY.md](SECURITY.md) instead of a public issue.

```bash
bun install
bun run lint && bun run typecheck && bun run test
```

Thank you to everyone who has contributed:

<a href="https://github.com/vlgalib"><img src="https://github.com/vlgalib.png?size=96" width="48" height="48" alt="vlgalib"></a>
<a href="https://github.com/SaltGardenia"><img src="https://github.com/SaltGardenia.png?size=96" width="48" height="48" alt="SaltGardenia"></a>
<a href="https://github.com/flaviomartil"><img src="https://github.com/flaviomartil.png?size=96" width="48" height="48" alt="flaviomartil"></a>
<a href="https://github.com/kantorcodes"><img src="https://github.com/kantorcodes.png?size=96" width="48" height="48" alt="kantorcodes"></a>
<a href="https://github.com/blazze-dev"><img src="https://github.com/blazze-dev.png?size=96" width="48" height="48" alt="blazze-dev"></a>
<a href="https://github.com/Murtuza-Chawala"><img src="https://github.com/Murtuza-Chawala.png?size=96" width="48" height="48" alt="Murtuza-Chawala"></a>

## License

[Apache License 2.0](LICENSE). Built by [HiAi](https://github.com/HiAi-gg).
