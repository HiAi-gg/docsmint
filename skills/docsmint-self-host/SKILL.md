---
name: docsmint-self-host
description: Install DocsMint on the user's own computer or server with Docker, choose hosted or local AI models, and connect Claude, ChatGPT, Codex, Gemini, or Cursor to it. Use when the user wants to self-host DocsMint, connect an AI client to their own server, or fix an installation that does not start.
license: Apache-2.0
---

# Self-host DocsMint

DocsMint is an open-source knowledge base (Apache-2.0). The source and full guides are at [github.com/HiAi-gg/docsmint](https://github.com/HiAi-gg/docsmint).

## Ground rules

- Never print, commit, or paste `.env` or any key into the chat. Ask the user to enter secrets themselves.
- Never delete Docker volumes: they hold the user's documents.
- Do not replace the PostgreSQL image. Search needs the extensions in the bundled one.
- Ask before you open ports, change DNS, or expose the server to the internet.

## Install

1. Check the requirements with `docker compose version` and `git --version`. DocsMint needs Docker Compose v2.
2. Ask which AI provider to use:
   - **OpenRouter**: hosted models. The user needs an API key, and the text needed for indexing and search goes to that provider.
   - **Ollama**: local models. The user needs a machine that can run `bge-m3` and `qwen3:8b`.
3. Clone and start:

   ```bash
   git clone https://github.com/HiAi-gg/docsmint.git
   cd docsmint
   bash scripts/quickstart.sh
   ```

   The first build takes several minutes. The script creates `.env` and generates the secrets.
4. Set the provider in `.env`, then run the script again. The user enters `OPENROUTER_API_KEY` themselves. For Ollama, run `ollama pull bge-m3` and `ollama pull qwen3:8b`, then set `AI_PROVIDER=ollama`.
5. Check the result:

   ```bash
   docker compose ps
   curl -fsS http://localhost:50700/api/health
   ```

6. Ask the user to open `http://localhost:50701` and create an account.

## Connect AI clients

Ask the user to create a key in **Settings → API**. A category key limits the client to one part of the library. Do not use the `HIAI_DOCS_API_KEY` value from the server's `.env`: that one is for operators.

The user sets the new key in their own shell as `HIAI_DOCS_API_KEY`. Then run the command for their client:

```bash
# Claude Code
claude mcp add --transport http docsmint http://localhost:50701/mcp \
  --header "Authorization: Bearer $HIAI_DOCS_API_KEY"

# ChatGPT desktop app and Codex
codex mcp add docsmint --url http://localhost:50701/mcp \
  --bearer-token-env-var HIAI_DOCS_API_KEY

# Gemini CLI
gemini mcp add --scope user --transport http docsmint http://localhost:50701/mcp \
  --header "Authorization: Bearer $HIAI_DOCS_API_KEY"
```

- Claude on the web and phone can use a custom connector, but the server needs a public HTTPS address.
- ChatGPT on the web and phone needs OAuth, which a self-hosted server does not provide.
- Cursor and other clients that start a local process use the stdio bridge.

The [client setup guide](https://github.com/HiAi-gg/docsmint/blob/main/docs/SELF_HOSTED_MCP.md) covers each case. To confirm that a client works, ask it to find and read one document.

## Use it on a phone or from other devices

Put the server behind HTTPS and set the public addresses as described in the [deployment guide](https://github.com/HiAi-gg/docsmint/blob/main/docs/DEPLOYMENT.md). The user can then install DocsMint from the browser.

## When something fails

| Symptom | Check |
|---|---|
| The API does not start | `docker compose logs api --tail 50`; the message names the setting to fix |
| Port already in use | Change the published port in `.env`, then run the script again |
| Search finds only exact words | The provider key, or whether Ollama is running and has both models |
| The client gets a 401 | The key is missing, revoked, or not sent as `Authorization: Bearer <key>` |

Remove keys and private text from logs before sharing them. Report problems in the [issue tracker](https://github.com/HiAi-gg/docsmint/issues).

## Before an upgrade

Back up PostgreSQL and the attachment storage together, and read the [upgrade notes](https://github.com/HiAi-gg/docsmint/blob/main/docs/DEPLOYMENT.md#upgrades-and-migrations).
