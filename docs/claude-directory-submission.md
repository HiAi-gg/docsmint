# DocsMint Claude directory submission

This is the release worksheet for the remote connector and the Claude plugin bundle. Submit both from the same Claude organization if they should be paired. The paid Claude account that owns the listing needs GitHub push access for the bundle.

## MCP connector application

| Portal field | Proposed value |
| --- | --- |
| Server name | DocsMint |
| One-liner | Search, read, and manage your team’s DocsMint knowledge from Claude. |
| Category | Productivity, if offered |
| Slug | docsmint, subject to availability |
| Connection | Single remote HTTPS endpoint at https://docsmint.com/mcp |
| Documentation | https://docsmint.com/mcp/connect |
| Privacy | https://docsmint.com/privacy |
| Support | https://docsmint.com/contact |
| Icon | https://raw.githubusercontent.com/HiAi-gg/docsmint/main/plugins/claude/docsmint/.claude-plugin/icon.png (8-bit 512×512 PNG derived from `docsmint-dark-512.png`) |
| Product website | https://docsmint.com/ |
| Authentication | Required, user-authorized OAuth. DocsMint Cloud 2.7.4 advertises OAuth CIMD support at `https://docsmint.com/.well-known/oauth-authorization-server`. Verify Claude's registration method against the live endpoint. |
| Data access | Reads and writes DocsMint workspace content within user-authorized grants. |
| API ownership | DocsMint Cloud tools operate on the DocsMint service. |

**Listing description**

DocsMint brings your team’s knowledge into Claude. Search project notes and decisions, read the original Markdown, and create or update documents in authorized folders. Browse workspace structure and tags, inspect document versions, and work with image attachments where those tools are available. Connect your DocsMint Cloud account and choose which workspace or categories Claude can access. Availability depends on your DocsMint plan, role, and granted permissions.

**Primary use cases**

- Find a project brief and summarize it with source references.
- Save approved meeting notes in the project folder.
- Add an entry to an existing journal or update one unique passage in a document when the corresponding tool is available.
- Inspect attachments or recover a previous revision when authorized.

**Publisher and claims to review**

Use the DocsMint publisher name and `hi@docsmint.com` as the review contact. Use the data handling questions to describe workspace content, including the possibility of user-provided personal data. The bundle stores no account data itself. DocsMint retains workspace content according to its service policies, and Claude handles conversation content under its own policies. Confirm retention wording with the service owner and complete the portal's policy acknowledgements at submission time.

## Plugin bundle application

- Repository: https://github.com/HiAi-gg/docsmint
- Plugin folder: `plugins/claude/docsmint`
- Marketplace catalog: `.claude-plugin/marketplace.json` at the repository root (Claude Code install: `/plugin install docsmint --marketplace HiAi-gg/docsmint`)
- Tracked ref: `main` (release tag: `docsmint--v1.0.2`).
- Listing description: the plugin README. Short description, version, and explicit `privacyPolicyUrl` come from `.claude-plugin/plugin.json`.
- Icon: bundled 512×512 PNG at `plugins/claude/docsmint/.claude-plugin/icon.png` kept byte-identical to `v1.0.0` so automated Directory policy updates pass. Anthropic captures the bundled icon only on the first submission; update the public listing icon through the portal's Listing → Icon → Replace control instead of changing the file in git.
- Components: one workspace skill and the same remote HTTPS MCP endpoint as the separate connector listing.
- No bundled binaries, scripts, dependency installers, static credentials, or local execution.
- Validate the intended commit in the portal. Review the listing preview, data handling declarations and update settings before sending. Pair the two listings in the same Claude organization.

## Test before submission

Use a seeded test workspace with sample documents, a separate denied category, sample image files, and disposable documents for destructive checks. Record the enabled tool list and results for each test identity. Keep test credentials out of GitHub and supply access only through Anthropic's requested review channel.

| Check | Expected evidence |
| --- | --- |
| OAuth through Claude custom connector and Claude Code | Consent identifies Claude, selected workspace/category and permissions are applied, and tokens can refresh and be revoked. |
| Tool metadata | Capture live tools/list. Each tool has a title and the applicable hint. Check mutation annotations against Claude's rules, especially mixed create/update and batch tools. |
| Search, reads, structure, graph | Query known sample data, read source Markdown, browse entities and scope, and verify denied-category access is refused. |
| Write workflows | Create and update a fixture, inspect index health, organize with folders/categories/tags, verify snapshots and version restore, and check actual write permissions. |
| Journal and fragment edits | On DocsMint Cloud 2.4.0 or later, append two independent entries to a fixture, retry an identical operation, and verify the saved order and receipt. Patch one unique passage, verify the rest of the document and its history, and check that a stale revision is rejected. |
| Attachments | Upload one and several sample images using available tools, then verify returned references and attachment access. |
| Trash, batches and other exposed tools | Exercise every discovered tool in MCP Inspector and Claude, including destructive actions on disposable fixtures only. Check whether template tools are exposed to the submission account and exercise them if present. |
| Bundle | Load the package in Claude Code, validate in the directory portal, and compare a representative workflow with and without the workspace skill. Check supported surfaces before claiming compatibility. |

Local package validation does not establish hosted OAuth compatibility, live tool behavior, portal validation, or Anthropic approval. If the live server exposes interactive MCP App resources, confirm eligibility and capture the required screenshots with paired prompts. Add only actual link destinations if the app uses the open-link capability.

## Anthropic references

- [Publish to the directory](https://claude.com/docs/directory/publish)
- [Submit a connector](https://claude.com/docs/connectors/building/submission)
- [Connector review criteria](https://claude.com/docs/connectors/building/review-criteria)
- [Plugin validation checklist](https://claude.com/docs/plugins/pre-submission-checklist)
- [Submit a plugin](https://claude.com/docs/plugins/submit)
