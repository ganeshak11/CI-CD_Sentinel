# V2 Sprint Documentation: Abdul

Phase 2B. Merged to `dev` in PR #18.

### 1. Rollback engine (`backend/src/services/rollbackService.ts`)
- Automatic rollback after 3 failed health checks, started by the health worker
- Manual rollback, rollback preview and redeploy through the API
- Two strategies: `rerun` and `workflow_dispatch`

### 2. Notifications (`backend/src/services/notificationService.ts`)
- Slack messages and HTML emails for failed deployments and rollbacks
- Failures to send are logged and never stop a rollback or a webhook

### 3. Testing guide
- [v2_phase2b_testing.md](./v2_phase2b_testing.md): how to test all of this by hand
