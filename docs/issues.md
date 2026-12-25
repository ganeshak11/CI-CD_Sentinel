# Known Technical Issues

## Resolved

| Issue | Resolution |
|---|---|
| Manual transaction in `bulkCreateServices` | Uses `session.executeWrite()`: retried after short failures, and saves everything or nothing. Missing dependencies are now reported instead of counted as linked |
| Numbers stored as floats | Counts, durations, status codes and response times are stored as integers. The driver returns plain numbers, so the API no longer sends `{ low, high }` objects |
| Query text built from strings in `getDeployments` | One fixed query, filtered by parameters |
| `PRDv2.md` described a different product | Archived in `docs/archive/`. Its pull request features are now part of V3 in [PRD.md](./PRD.md) |

## Open

None known.
