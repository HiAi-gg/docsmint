# Self-hosted MCP over HTTP

This guide covers the Streamable HTTP endpoint on your own installation. For the
stdio bridge, the tool list, and permissions, see the
[MCP reference](../packages/mcp-server/README.md).

The same tools, prompts, and resources are available at `/mcp` on your installation's
**public web origin**. With the default Compose ports, that is
`http://localhost:50701/mcp`; with Caddy, use your normal application domain,
such as `https://docs.example.com/mcp`. The web server streams requests to the
backend using its trusted `API_URL` setting (`http://api:50700` in Compose).
Do not point `API_URL` back at the public web server.

Create a global or category-scoped key in **Settings → API**, then add your server
to each client you use. Replace `https://docs.example.com` with your own address.

## Claude

**Claude Code:**

```bash
claude mcp add --transport http docsmint https://docs.example.com/mcp \
  --header "Authorization: Bearer $HIAI_DOCS_API_KEY"
```

**Claude on the web, desktop, and phone.** Claude connects from Anthropic's servers,
so your installation needs a public HTTPS address.

1. Open the [Connectors page](https://claude.ai/customize/connectors) and select
   **Add → Add custom connector**. On Team and Enterprise plans, an owner does this
   in the organization settings.
2. Enter `https://docs.example.com/mcp`.
3. If the dialog offers **API key**, select it and configure the key to be
   sent as an `Authorization` header using the Bearer scheme.
   If **API key** is absent, choose **No sign-in**, open **Request headers**
   (under **Advanced** in some versions), and set `Authorization` to
   `Bearer <key>`. The server still requires the key.

On Team and Enterprise plans, everyone who uses the connector shares this key, so
create a category key with only the permissions they need. Claude's
[custom connector guide](https://claude.com/docs/connectors/custom/add-unlisted)
describes the dialog in detail.

## ChatGPT

**ChatGPT desktop app and Codex** [share MCP settings](https://developers.openai.com/codex/mcp/)
when they use the same Codex host. Configure the key on that host:

```bash
codex mcp add docsmint --url https://docs.example.com/mcp \
  --bearer-token-env-var HIAI_DOCS_API_KEY
```

An app started from the desktop may not see variables set in your terminal. In that
case, prefer setting the environment variable for the app. If you put a header
in `~/.codex/config.toml` instead, keep that file private and out of version control:

```toml
[mcp_servers.docsmint]
url = "https://docs.example.com/mcp"
http_headers = { Authorization = "Bearer <key>" }
```

Restart the app, then type `/mcp` in the message box to see the connected servers.

**ChatGPT on the web and phone** does not accept API keys for MCP servers; it needs
OAuth, which the self-hosted server does not provide.

## Gemini

**Gemini CLI:**

```bash
gemini mcp add --scope user --transport http docsmint https://docs.example.com/mcp \
  --header "Authorization: Bearer $HIAI_DOCS_API_KEY"
```

Gemini CLI disables MCP servers in folders you have not marked as trusted. Run
`gemini mcp list` to check the connection.

## Authentication and transport

Self-hosted HTTP uses `Authorization: Bearer <key>`; it does not implement
DocsMint Cloud OAuth or accept a browser session as an API credential. Category
keys keep their existing category and independent read/edit/write restrictions.
An ordinary OSS installation has a personal space rather than Cloud workspace
slugs: omit `X-Docsmint-Workspace` on these requests.

Configure the public application URL and the exact browser origins you trust:

```dotenv
PUBLIC_APP_URL=https://docs.example.com
CORS_ORIGINS=https://docs.example.com,https://trusted-client.example.com
MCP_HTTP_ENABLED=true
```

`PUBLIC_APP_URL` is used for trusted absolute document links; leaving it unset
keeps OSS document links relative. `CORS_ORIGINS` applies to the HTTP integration
endpoints. An allowed browser origin receives CORS headers, an unknown Origin
is rejected, and authenticated server clients may omit Origin. Do not use a
wildcard for credentialed browser access. Compose passes these settings to the
API container; restart the application through your normal deployment workflow
after changing them.

The HTTP transport is stateless and does not issue `Mcp-Session-Id`. Send MCP
JSON-RPC through POST; accepted notifications return 202. GET and DELETE return
405 because this endpoint provides neither a standalone SSE listener nor
server-side sessions. Clients must accept JSON and SSE responses: the installed
MCP SDK can use SSE for legacy protocol requests even when modern JSON mode is
configured. `/mcp/` is normalized internally without redirecting the POST or
dropping its Bearer header. The proxy preserves response status, authentication
challenges, CORS headers and streaming bodies, and does not forward browser
cookies or server workspace assertions as authority.

Set `MCP_HTTP_ENABLED=false` to disable this HTTP endpoint independently. The
existing REST API and stdio bridge remain available; existing stdio client
configuration does not need to change.
