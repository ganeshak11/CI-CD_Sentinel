# V2 Test Plan

This document covers all of V2: the graph layer (sections 1–2), automated checks (3), RCA (4), rollback and notifications (5), the frontend (6), and the full flow (7).

## 1. Schema Validation

**Goal:** Ensure the Neo4j schema includes all constraints and indexes required by V2.

**Steps:**
1. Run `docker compose up -d` to start Neo4j.
2. The `backend` service should run the startup script (`applySchema.ts`).
3. Connect to the Neo4j browser at `http://localhost:7474`.
4. Run the query: `SHOW CONSTRAINTS;`
   - Verify that `errorpattern_id` and `file_path` are present.
5. Run the query: `SHOW INDEXES;`
   - Verify that `errorpattern_type`, `errorpattern_severity`, and `rollback_triggered_at` are present.

## 2. Testing `graphService` Functions

**Goal:** Ensure new V2 models can be persisted correctly and relationships are formed.

### 2.1. `createErrorPattern`
- Create a test Deployment.
- Call `createErrorPattern(deploymentId, patternData)`.
- Query `MATCH (d:Deployment)-[r:CAUSED_ERROR]->(e:ErrorPattern) RETURN d, r, e`.
- **Expected:** The relationship exists and node `e` contains all properties (`type`, `severity`, `confidence`, `message`).

### 2.2. `createFileChange`
- Create a test Commit.
- Call `createFileChange(commitSha, 'src/index.ts', 'modified')`.
- Query `MATCH (c:Commit)-[r:CHANGED_FILE]->(f:File) RETURN c, r, f`.
- **Expected:** The relationship exists, node `f` has `path = 'src/index.ts'`, and the relationship `r` has `changeType = 'modified'`.

### 2.3. `getLastHealthyDeployment`
- Create 3 deployments for `serviceId = 'service-1'`. Set the latest one's conclusion to `failure` and the middle one to `success`.
- Call `getLastHealthyDeployment('service-1')`.
- **Expected:** It returns the middle deployment (the most recent one with `success` conclusion).

### 2.4. `createRollback`
- Choose a failing deployment ID and a healthy target deployment ID.
- Call `createRollback({ deploymentId, targetDeploymentId, trigger: 'automatic', strategy: 'rerun', status: 'triggered' })`.
- Query `MATCH (d:Deployment)-[r:TRIGGERED_ROLLBACK]->(rb:Rollback) RETURN d, r, rb`.
- **Expected:** The relationship exists, linking the failing deployment to the rollback record.

### 2.5. `getDeploymentWithRCA`
- Use the mock data created in 2.1 and 2.2.
- Call `getDeploymentWithRCA(deploymentId)`.
- **Expected:** It returns an object containing:
  - `deployment` (the base deployment)
  - `errorPatterns` (array with the created pattern)
  - `commit` (the associated commit)
  - `changedFiles` (array with the changed file)
- **Note:** Ensure this returns a complete object in a single DB call without multiple sequential queries.

### 2.6. `getDeploymentChain`
- Call `getDeploymentChain(serviceId, 5)`.
- **Expected:** It returns an array of up to 5 deployments, ordered by `startedAt DESC`.

## 3. Automated Checks

```bash
cd backend
npm run build && npm run lint
npx jest --testPathIgnorePatterns schema neo4j dist   # no database needed

# With Neo4j running. Use a throwaway database; the tests clean up after themselves.
RUN_NEO4J_TESTS=1 npx jest -i "schema|neo4j"
```

## 4. RCA (Phase 2A)

Setup: `docker compose up -d`, a service registered for a repo you control, `GITHUB_TOKEN` set, and the repo's webhook pointing at `/webhooks/github`.

| # | Do | Expect |
|---|---|---|
| 4.1 | Push a commit that breaks the build (e.g. import a missing module) | `GET /api/deployments/:id/rca` returns a `build_failure` pattern within about 10 s of the run finishing |
| 4.2 | `GET /api/deployments/:id/logs` for that deployment | Up to 500 log lines; an empty list with a message after 1 hour |
| 4.3 | In one failing commit, add, edit and delete a file | `changedFiles` shows `added`, `modified` and `deleted` correctly |
| 4.4 | Re-run the failed workflow on GitHub and let it fail again | The same errors, not duplicated |
| 4.5 | Re-run it and let it pass | `errorPatterns` is empty |
| 4.6 | Set an invalid `GITHUB_TOKEN`, then trigger a failure | The webhook still returns 200 and the deployment is stored, without error patterns |
| 4.7 | Monorepo: two services on one repo, fail a commit touching both | Each service has its own deployment, both with the errors |

## 5. Rollback and Notifications (Phase 2B)

Follow [v2_phase2b_testing.md](./v2_phase2b_testing.md). In addition:

| # | Do | Expect |
|---|---|---|
| 5.1 | Set a service to `workflow_dispatch`, with the `rollback_sha` input set up (see [api_reference.md](../api_reference.md)), then roll back | A new run starts and checks out the target's commit |
| 5.2 | The same, without the input in the workflow | HTTP 502, a `failed` Rollback node, and a "Rollback Failed" alert |
| 5.3 | Keep the service unhealthy after 5.1 | The run started by the rollback is not itself rolled back |

## 6. Frontend (Phase 3)

| # | Do | Expect |
|---|---|---|
| 6.1 | Open `/deployments` and click a failed deployment | Correct status in the list; the detail page shows summary, error patterns, changed files and commit |
| 6.2 | Open the log viewer | Lines render, errors are highlighted, "Copy Logs" works |
| 6.3 | Click "Preview Rollback" | A modal with target, dependent services and risk level; nothing is triggered yet |
| 6.4 | Confirm the rollback | Success toast; an error toast if the API returns 404, 409 or 502 |
| 6.5 | Click "Redeploy Same Commit" | The same run restarts on GitHub |
| 6.6 | Open the dashboard | Time since last deploy, conclusion badge, and up to 5 recent failures linking to their detail pages |

## 6b. Risk, Comparison and Pull Request Alerts

| # | Do | Expect |
|---|---|---|
| 6.7 | Push any commit | The deployment shows a risk score labelled `heuristic`; `graph-enhanced` from 10 earlier deployments on |
| 6.8 | Open "Compare with the last working deployment" on a failed one | Git diff, health of both, new errors, and files mentioned in the errors marked |
| 6.9 | Roll back a deployment whose commit came from a pull request | A comment with reason and root cause on that pull request |
| 6.10 | Let a service with no earlier successful deployment fail 3 checks | One "Manual intervention required" alert per channel and a warning on the dashboard, both gone once healthy |
| 6.11 | Make `/health` take 600 ms right after a deployment | 🟡 Degraded, then a rollback after about 5 minutes |

## 6c. Login and Adding Services

| # | Do | Expect |
|---|---|---|
| 6.12 | Open the dashboard without a session, then log in with GitHub | The login page, then the page you first asked for |
| 6.13 | Log in with an account that is not in `ALLOWED_GITHUB_USERS` | "This GitHub account does not have access" |
| 6.14 | Open "Add services", choose two repositories, fill in health URLs, add them | Both appear on the dashboard and are checked within a minute |

## 7. Full Flow

1. On a clean clone, copy `backend/.env.example` to `backend/.env`, fill it in, and run `docker compose up -d`. All four containers start.
2. Deploy a good version, then one that passes CI but fails its health check.
3. After 3 failed checks (about 3 minutes): one `Rollback` node, the good run restarts, and Slack and email alerts arrive.
4. The service recovers, and no second rollback fires.

V2 is done when sections 4–7 pass.
