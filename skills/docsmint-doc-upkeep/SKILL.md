---
name: docsmint-doc-upkeep
description: Keep documentation in DocsMint in step with reality. Find runbooks, guides, and policies that a code or process change made outdated, propose the edits, and apply them with a snapshot to fall back on. Use after a release, a refactor, or a process change, or when the user asks which documents are stale.
license: Apache-2.0
---

# Keep DocsMint documents up to date

This skill needs a connected DocsMint MCP server with read access, and edit access to apply changes.

## 1. Learn what changed

Use the source the user names: a diff, a release note, a pull request, or their description. List the concrete facts that changed, such as commands, settings, limits, names, addresses, owners, and steps.

If the user has no specific change in mind, list documents with `find_documents`, `mode=list`, and `sortBy=updatedAt`. Start with the oldest instructions that people still use.

## 2. Find affected documents

For each changed fact, call `find_documents` with `mode=search`. Search for the old name or value, then for the task it belongs to. Use `explore_graph` with `mode=neighbors` on an affected document to find related ones.

Age alone does not make a document wrong. Read it with `read_document` before you judge it.

## 3. Report before editing

Show the user a short table:

| Document | Outdated text | Evidence | Proposed change |
|---|---|---|---|

- Quote the outdated sentence.
- Name the evidence. If you have none, write "needs confirmation" and do not guess.
- List conflicts between documents, and ask which one is right.

Wait for approval, unless the user already asked you to apply the changes.

## 4. Apply

For each approved document:

1. Read it again, because it may have changed.
2. Call `create_snapshot` with a label such as "Before 2.4 update".
3. Change only the approved passages. Call `save_document` with `action=update` and the complete new text.
4. Read it once more and compare.

Do not delete outdated documents. Suggest moving them to an archive folder and let the user decide.

## 5. Finish

List what you changed, what still needs confirmation, and which documents you checked and left alone. To undo an edit, find the snapshot with `read_document` and `view=versions`, then call `restore_document_version`.
