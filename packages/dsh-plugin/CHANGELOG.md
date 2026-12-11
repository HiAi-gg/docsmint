# Changelog

## [1.0.10] — 2026-12-11

- `docsmint_list_workspace_structure` now honours `workspaceId`: the panel bridge dropped the parameter entirely and the server answers with every visible workspace, so a caller naming one still received all of them. The bridge forwards it, rows whose workspace does not match are dropped, and rows carrying no workspace stay visible.

## [1.0.9] — 2026-12-11

- `docsmint_create_document` accepts `categoryId`, so a document is filed under the category its project owns instead of landing uncategorised; `docsmint_update_document` accepts `categoryId` and `folderId` to move an existing document into place. The argument mapper already forwards declared fields, so both reach `save_document` unchanged.

## [1.0.8] — 2026-12-10

- `docsmint_update_document` rejected its own valid result: the server returns `workspaceId`, `workspaceSlug`, `folderId` and `categoryId`, which the output schema did not declare, so the tool failed on validation after the document had already been written.

## [1.0.7] — 2026-12-10

- `docsmint_create_document` accepts `workspaceId`. An account-scoped server refuses to guess a workspace (`AMBIGUOUS_WORKSPACE`), so the agent tool could not create a document at all on a multi-workspace account.
- Surface the server's own explanation for a rejected tool call and for a JSON-RPC error, redacted of the credential the request carried, instead of "The DocsMint MCP tool reported an error." without a reason.

## [1.0.6] — 2026-12-09

- An account-scoped connection lists documents across every visible workspace and returns `scopedResults`, so the rows sit one level down and the panel showed "0 / 0" with "no documents yet" for a populated account. Flatten the per-scope rows, keep the workspace identity each row carries, and sum the per-scope totals.
- That fan-out makes one page several megabytes; the 1 MiB response bound rejected real data as "unreadable or oversized". Raise the bound to 8 MiB, export it, and let the oversize tests follow the constant instead of a hardcoded size.

## [1.0.5] — 2026-12-09

- The authorization server redirects the browser to the callback from another origin, and the Host refuses cross-site requests, so `GET /docsmint/oauth/callback` answered 403 Forbidden after an otherwise successful consent and no token was stored. The callback route is now `anonymous` with a prepended `webserver/authorize` decision for that path only; the state this Host issued, its ten-minute lifetime, the PKCE verifier it holds and the callback host check remain the credentials for the exchange. `/docsmint/rpc` still requires the Host admission.
- Cover the callback admission and its isolation in the plugin suite.

## [1.0.4] — 2026-12-09

- Run on DSH 0.2.3, which admits a Web route before its handler and passes the Peer: a request the Host already admitted is served, `connection.admit` is honoured when present, and only a carrier offering neither a Peer nor an admission API is refused closed. Previously the bridge demanded `connection.requestRejection` and answered 503 on 0.2.3, so the panel showed "The Host authorization service is unavailable." on every call.
- Build the OAuth redirect from the advertised public URL (`webApp.getAdvertisedUrl()`) instead of the loopback bind address, so a remote or HTTPS deployment returns the consent screen to an origin the browser can actually reach; the callback is accepted only from the host the registration named.
- Cover the admission carriers and the public redirect in the plugin suite.

## [1.0.3] — 2026-11-11

- Offer the OAuth consent link in the panel, next to the MCP endpoint, with copy and
  reopen actions: when the browser blocks the popup, the tab is lost, or the flow
  never completes, the link can still be copied and opened by hand.
- Keep the pending consent link in Host state, so it survives a page reload for as
  long as the authorization is valid; withdrawing it on disconnect and replacing it
  when another flow starts.
- Degrade copy to manual selection where the clipboard API is unavailable, and
  report that next to the link instead of in a surface the setup view does not show.

## [1.0.2] — 2026-11-11

- Let the DSH agent discover visible folders and categories with their IDs before placing documents.

## [1.0.1] — 2026-11-11

- Report the DocsMint token refusal reason (`error` / `error_description` from the
  token endpoint) in the panel message, with request credentials redacted, so a
  failure explains itself instead of showing a bare HTTP 400.
- Drop a revoked or expired OAuth record when a refresh is refused with
  `invalid_grant`, and ask for a fresh consent instead of replaying the same 400 on
  every request until the user guesses that reconnecting is the fix.
- Cover both behaviours in the adapter and plugin suites.

## [1.0.0] — 2026-11-04

- Load further document pages while preserving filters and sorting, with unique rows and a shown/total counter.
- Stop pagination when a transport repeats a page; preserve totals and allow retries after errors.
- Show the last successful list refresh time in English and Russian.
- Publish the stable package through the existing OIDC workflow and synchronize a package-root catalog mirror.
- Preserve the rc.2 Host, MCP adapter, authorization and runtime compatibility.

## [1.0.0-rc.2] — 2026-11-04

Repository release candidate. The published rc.1 is a pre-refactoring snapshot
and differs from repository main; rc.2 establishes the repository implementation
as the release source. No rc.1 version is overwritten.

- Include all three test suites, including registered-client coverage.
- Restore updating/removing and troubleshooting documentation.
- Install the packed archive in CI and resolve its public entry points and assets.
- Publish matching release tags to next through OIDC with provenance.
- Registry installation, Cloud OAuth and self-hosted key acceptance must be
  recorded for rc.2 before promotion to 1.0.0.

### Security hardening included in this repository candidate

- Isolate sessions and OAuth state by registering context.
- Serialize credential mutations and reads; prevent refresh, disconnect and concurrent-save races.
- Require the host authorization guard for browser bridge requests.
- Reject redirects, oversized responses and reflected credentials.
- Apply list filters and sorting on the server and preserve workspace-specific document URLs.
- These changes replace the original transfer tarball; rc.2 acceptance remains pending.


All notable changes to `@hiai-gg/dsh-docsmint` are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
the package follows [Semantic Versioning](https://semver.org/).

## [1.0.0-rc.1] — 2026-11-02

Release candidate, published to the `next` dist-tag. Stable `1.0.0` follows the
same gate once the live acceptance matrix — Cloud OAuth, self-hosted key,
isolation, restart, light/dark panel — passes on the installed registry artifact.
Verified against DSH `0.2.1-rc.5`, DocsMint MCP server `2.0.4` and DocsMint Cloud
OAuth metadata.

### Added

- Left-sidebar entry and a central **DocsMint** panel: connect a workspace, list
  and search documents, read one document, and open it in the DocsMint web app.
- Two deployments: **DocsMint Cloud** (default) and **self-hosted DocsMint OSS**,
  both switchable from the panel and persisted in the credential store.
- Two transports per deployment: **REST API** with an API key, and **MCP**.
  DocsMint Cloud MCP authorizes through the project OAuth flow (OAuth 2.1
  protected-resource and authorization-server discovery, dynamic client
  registration, PKCE S256, refresh). A self-hosted instance uses its API key as a
  Bearer credential against `POST /mcp`.
- Agent tools: `docsmint_search`, `docsmint_get_document`,
  `docsmint_create_document`, `docsmint_update_document` — the same operations the
  panel calls, so both callers behave identically.
- Document filters (workspace, category, folder) and sorting (updated, title,
  created), with an always-available reset.
- Inline creation of categories, folders and documents, and in-place editing of a
  document's title and Markdown body with save.
- Deep links to `/w/<workspace-slug>/documents/<id>`, with the slug resolved from
  the configured workspace or from the MCP workspace listing.
- English and Russian UI, theme-token styling, and display metadata
  (`meta.title`, `meta.description`).
- The real DocsMint brand mark: the sidebar entry draws "dm" plus the leaf from
  the brand asset's own outlines (letters in `currentColor` for both themes, leaf
  in the brand mint `#19B3A8`), and the package icon is the site's own app tile.
- `assets/` with the standalone mark variants (dark ink, light ink, monochrome)
  and a plugin-level test suite for registration, isolation, credential storage
  and unload.

### Notes

- Category filtering narrows the loaded page: the DocsMint document list exposes
  no category parameter, so rows already fetched are filtered locally.
- Self-hosted MCP requires an instance that serves `POST /mcp` over Streamable
  HTTP. DocsMint OSS currently ships MCP as the stdio binary `docsmint-mcp`, so
  API mode is the supported path there until that route lands.
- `engines.dsh` is bounded above (`<0.3.0`) until the suite runs against the next
  Harness minor.
