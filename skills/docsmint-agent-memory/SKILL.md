---
name: docsmint-agent-memory
description: Use DocsMint as long-term memory shared by agents and people. Look up earlier decisions before starting work, and record decisions, results, and open questions afterwards. Use when the user wants an agent to remember things between sessions, hand work to another agent, or keep a decision log.
license: Apache-2.0
---

# DocsMint as agent memory

Notes in DocsMint outlive one chat, work across Claude, ChatGPT, Gemini, and other clients, and stay readable and editable for people. This skill needs a connected DocsMint MCP server.

## Before you start work

1. Call `find_documents` with `mode=search` and the subject of the task. Try the project name as well.
2. Read the most relevant results with `read_document`.
3. Tell the user in one or two sentences what you found and how it affects the task. If you found nothing, say so and continue.

Old notes can be wrong. Check a remembered fact against the code or its source before relying on it, and trust the user over a note.

## What to record

Record what the next person or agent could not easily work out alone:

- a decision, with the reason and the options you rejected
- the result of finished work, and how it was checked
- a problem that took effort to solve, with its cause
- an open question or a next step, with its owner if known

Do not record passwords, keys, personal data the user has not asked you to keep, whole chat transcripts, or facts the code already shows.

## Where to record it

1. Agree on the place with the user the first time. A folder named after the project is a good default.
2. Look for an existing document on the subject and update it. Create a new one only when none fits.
3. Use a title that names the subject, such as "Decision: SQLite for map tiles", not "Notes 3".

## Format

```markdown
**Status:** accepted · **Date:** 2026-01-14

One or two sentences with the conclusion.

## Why
The reason, and what was rejected.

## Evidence
Links, commands, or measurements that support it.

## Next
Open questions and next steps.
```

## Save safely

1. Read the document immediately before you change it. Another agent may have edited it.
2. Call `save_document`. With `action=update`, the `content` you send replaces the whole text, so keep the existing entries.
3. For a journal with several writers, use `append_document_entry` if the server has it (DocsMint Cloud does). Otherwise give each writer a separate document.
4. When a decision changes, mark the old one as replaced and link to the new one. Do not erase the history.
5. Tell the user what you saved and where.
