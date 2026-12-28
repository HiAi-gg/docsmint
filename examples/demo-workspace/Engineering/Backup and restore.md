---
tags: on-call
---
Postgres is backed up every night at 02:00 UTC and kept for 35 days. A backup only counts once we have restored it.

## Restore a backup

1. Create an empty database.
2. Restore the most recent dump:

```bash
pg_restore --clean --if-exists --dbname "$RESTORE_URL" latest.dump
```

3. Compare row counts for routes, regions, and accounts.

## Monthly drill

On the first Tuesday of each month, the on-call engineer restores the latest backup to a scratch server and records how long it took. Our target is 45 minutes.
