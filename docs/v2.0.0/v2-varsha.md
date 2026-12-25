# V2 Sprint Documentation: Varsha

Phase 3. Merged to `dev` in PR #19.

### 1. Deployment detail page (`frontend/app/deployments/[id]/page.tsx`)
- Summary, error patterns with confidence, changed files and commit

### 2. Log viewer (`frontend/components/LogViewer.tsx`)
- Scrollable log with highlighted errors and warnings, and a copy button

### 3. Rollback console (`frontend/components/RollbackConsole.tsx`)
- Preview with target, risk and affected services, then confirm or redeploy

### 4. Dashboard and lists
- Last deployment and recent failures on the dashboard, a first service page, and correct status and commit columns in the deployments list

### 5. API client and types
- `frontend/services/api.ts` and `frontend/types/rca.ts`, matching the backend responses
