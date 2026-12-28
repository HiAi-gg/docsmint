---
tags: roadmap, mobile
---
Hikers lose signal exactly when they need the map most. Offline maps let people download a region before they leave and navigate it with no connection.

## Goals

- Download a region of up to 2,500 km² in under three minutes on Wi-Fi.
- Show the hiker's position, saved routes, and water sources with no signal.
- Keep storage under 400 MB for a typical weekend region.

## Scope for the spring release

| Area | In scope | Later |
| --- | --- | --- |
| Map tiles | Vector tiles, zoom 8–15 | Satellite imagery |
| Routes | Saved and shared routes | Live rerouting |
| Updates | Manual refresh | Background refresh |

## Open questions

- [x] Which storage engine holds tiles on the device?
- [x] Do shared routes include their map region?
- [ ] How do we warn people before a region expires?
