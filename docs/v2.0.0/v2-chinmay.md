# V2 Sprint Documentation: Chinmay

Phase 2A, assigned to Chinmay. Merged to `dev` in PR #17.

### 1. Log fetcher (`backend/src/services/logFetchJob.ts`)
- Downloads the log ZIP of a failed workflow run from GitHub, with retries
- Caches the last 500 lines in Redis for one hour

### 2. Root cause analysis
- `backend/src/utils/errorPatterns.ts`: signals for 8 kinds of error
- `backend/src/services/rcaService.ts`: finds them in a log, with severity and confidence
- Unit tests in `rcaService.test.ts`

### 3. Pipeline and API
- Analysis starts from the webhook and never delays or fails its response
- `GET /api/deployments/:id/rca` and `GET /api/deployments/:id/logs`
