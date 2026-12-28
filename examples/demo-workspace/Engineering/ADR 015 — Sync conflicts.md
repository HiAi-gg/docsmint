---
tags: decision
---
**Status:** accepted
**Date:** 3 February

Two people can edit a shared route while both are offline. When their phones reconnect, one of the edits could be lost.

## Decision

Merge edits to different waypoints automatically. When both people moved the same waypoint, keep both versions and ask the route owner to choose.

## Rejected

Last write wins. It is simple, but it silently discards someone's planning.
