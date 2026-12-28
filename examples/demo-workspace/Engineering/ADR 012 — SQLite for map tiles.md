---
tags: decision, mobile
---
**Status:** accepted
**Date:** 14 January

## Context

A downloaded region contains 20,000 to 60,000 small tiles. Writing them as separate files was slow, and deleting a region took over a minute on older phones.

## Decision

Store each region in its own SQLite file. Deleting a region means deleting one file.

## Consequences

- Reads are fast enough to pan at 60 frames per second.
- Regions can be copied between devices as a single file.
- We need a migration path if the tile schema changes.
