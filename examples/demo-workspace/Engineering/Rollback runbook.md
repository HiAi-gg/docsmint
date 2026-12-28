---
tags: release, on-call
---
Use this when a release makes things worse. Rolling back is always an acceptable first move; the investigation can wait.

## Steps

1. Pause the staged rollout in both app stores.
2. Redeploy the previous API image:

```bash
deploy api --image fernway-api:previous --wait
```

3. Confirm that the error rate returns to its baseline within ten minutes.
4. Post the status in the incident channel.

## When not to roll back

If the release included a destructive migration, call the database owner first. See the backup and restore guide.
