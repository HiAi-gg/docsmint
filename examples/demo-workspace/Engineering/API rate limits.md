---
tags: api
---
Partners can request routes and trail conditions through the public API.

- 60 requests per minute for each key
- 5 region exports per hour
- A `429` response includes `Retry-After` in seconds

Clients should wait for that time and add a small random delay before retrying.
