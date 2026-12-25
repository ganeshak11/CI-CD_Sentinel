# Known Technical Issues

## Resolved

| Issue | Resolution |
|---|---|
| Manual transaction in `bulkCreateServices` | Uses `session.executeWrite()`: retried after short failures, and saves everything or nothing. Missing dependencies are now reported instead of counted as linked |
| Numbers stored as floats | Counts, durations, status codes and response times are stored as integers. The driver returns plain numbers, so the API no longer sends `{ low, high }` objects |
| Query text built from strings in `getDeployments` | One fixed query, filtered by parameters |

## Open

### `PRDv2.md` describes a different product
It covers pull request linting and governance policies. What the team builds is the "Fix Faster" version in [PRD.md](./PRD.md) and [v2_task_assignments.md](./v2_task_assignments.md). Follow those two. The team still has to decide whether to archive `PRDv2.md` or use it as input for V3.
