# Sentinel API Reference (Contract)

This document serves as the strict API contract between the Frontend and Backend teams. 
**Do not deviate from these paths or payloads without team discussion.**

---

## 1. Webhooks (Ingestion)

### `POST /webhooks/github`
Receives webhook events from GitHub Actions.
- **Headers:** `X-Hub-Signature-256` required for validation.
- **Payload:** GitHub `workflow_job` or `workflow_run` JSON.
- **Response:** `202 Accepted` (processing is asynchronous).
- **Note:** Supports both per-repo and GitHub Organization-level webhooks. Sentinel matches `repository.full_name` from the payload against registered services. Unregistered repos are silently skipped with `200 OK`.

---

## Login

Every `/api` route except these needs the session cookie, and answers `401` without it. The dashboard forwards `/api` to the backend, so browsers use the dashboard's address. Changes requested by a page from any other address get `403`.

- `GET /api/auth/login?next=/path`: go to GitHub to log in
- `GET /api/auth/github/callback`: where GitHub sends the browser back
- `GET /api/auth/me`: `{ "data": { "login": "alice" } }`
- `POST /api/auth/logout`

Only accounts in `ALLOWED_GITHUB_USERS` can log in. Removing one ends its sessions once the backend has restarted. Webhooks use their signature instead of a login.

---

## 2. Deployments

### `GET /api/deployments`
List deployments across all services, newest first.
- **Query Params:** `?limit=50&offset=0&serviceId=abc&failed=true` (all optional; `failed=true` returns failed and timed out runs only)
- **Response:** `{ "data": [Deployment & { "commit": Commit | null }], "count": 1 }`
- A `Deployment` leaves out fields that have no value yet, such as `conclusion` and `duration` of a running one. Besides the run's own data it has:
  - `riskScore` (0.0–1.0), `riskLevel` (`low` | `medium` | `high`), `riskMethod` (`heuristic` | `graph-enhanced`) and `riskFactors`
  - `rcaStatus` (`pending` | `complete` | `unavailable`), for failed runs only
  - `rolledBackAt`, once a rollback was triggered for it

### `GET /api/deployments/:id`
Get full details of a specific deployment.

### `GET /api/deployments/:id/rca`
Get the Root Cause Analysis for a deployment.
- **Response:**
  ```json
  {
    "data": {
      "deployment": { "id": "…", "rcaStatus": "complete" },
      "summary": {
        "status": "complete",
        "confidence": 90,
        "recommendation": "rollback",
        "suggestedAction": "Raise the memory limit, or look for a leak in the changed files."
      },
      "errorPatterns": [
        {
          "type": "oom_kill", "severity": "critical", "confidence": 0.9, "count": 12,
          "message": "JavaScript heap out of memory", "relatedFiles": ["src/cache.ts"]
        }
      ],
      "commit": { "sha": "…", "message": "…", "author": "…", "timestamp": "…" },
      "changedFiles": [{ "path": "src/cache.ts", "changeType": "modified", "additions": 3, "deletions": 1 }]
    }
  }
  ```
- `recommendation` is `rollback` for critical errors, `fix` for others, and `null` without errors.

### `GET /api/deployments/:id/compare/:prevId`
Compare two deployments of one service. Use `last-working` as `prevId` for the last healthy deployment before this one.
- **Response:** `{ "data": { current, previous, diff, newErrorPatterns, suspectFiles } }`
  - `current` and `previous` hold the RCA data plus `health` (`checks`, `healthyRate`, `avgResponseMs`)
  - `diff` lists the changed files with their `patch`, or is `null` if GitHub could not provide it
  - `suspectFiles` are in the diff and also mentioned next to an error
- **Errors:** `404` unknown deployment or no working one, `400` different services

### `GET /api/deployments/:id/logs`
Get the last 500 GitHub Actions log lines of a failed deployment. They are cached for 1 hour.

---

## 3. Rollbacks & Actions

### `GET /api/deployments/:id/rollback-preview`
Preview what will happen if a rollback is triggered.
- **Response:** Returns the target fallback deployment ID and the affected services.

### `POST /api/deployments/:id/rollback`
Trigger a manual rollback.
- **Response:** `200 OK` with `{ "data": Rollback, "message": "…" }`
- **Errors:** `404` unknown deployment, `409` nothing to roll back to, `502` GitHub refused

### Automatic rollbacks
A service is rolled back to its last healthy deployment when:
- 3 health checks in a row fail, or
- it was healthy before the deployment and has been degraded (500 ms or slower) ever since, for 5 minutes, or
- the failed deployment logged more than 10 critical errors and the service is not healthy.

There are at least 15 minutes between attempts. If there is no safe target, the service gets an `interventionDeploymentId` and the team is alerted once.

Rollback alerts go to Slack, email and the pull request of the failing commit. For the last one, `GITHUB_TOKEN` needs write access to pull requests.

### `POST /api/deployments/:id/redeploy`
Trigger a manual redeploy of the exact same deployment.

---

## 4. Services Registry

### `GET /api/services`
List all tracked services.

### `GET /api/services/discover`
List the GitHub repositories that `GITHUB_TOKEN` can see, most recently pushed first, without archived ones (at most 500).
- **Response:** `{ "data": [{ "fullName": "org/repo", "description": "…", "private": true, "tracked": false }] }`
- **Errors:** `503` no token, `502` GitHub did not answer

### `POST /api/services`
Register a new service to track.
- **Payload:**
  ```json
  {
    "name": "payment-service",
    "github_repo": "org/payment-service",
    "health_url": "http://payment-svc.internal:8080/health",
    "environment": "production",
    "path_filter": "",
    "dependencies": ["auth-service", "postgres"],
    "rollback_strategy": "rerun"
  }
  ```
- **Fields:**
  - `name` (required): Internal service name
  - `github_repo` (required): GitHub `owner/repo` — used to match incoming webhooks via `repository.full_name`
  - `health_url` (required): Internal URL Sentinel will poll every 60s (can be VPC-internal since Sentinel is self-hosted)
  - `environment` (optional): `production` | `staging` | `development`
  - `path_filter` (optional): Glob pattern for monorepo support (e.g., `services/payment/**`). If empty, the service matches all webhooks from the repo (standard microservice behavior). Multiple services can share the same `github_repo` with different `path_filter` values.
  - `dependencies` (optional): Array of other registered service names — creates `DEPENDS_ON` relationships for blast radius analysis
  - `rollback_strategy` (optional): `rerun` (default — re-run previous successful workflow) | `workflow_dispatch` (start the same workflow with the commit to restore). For `workflow_dispatch`, the workflow must declare a `rollback_sha` input and check it out, otherwise GitHub rejects the rollback:
    ```yaml
    on:
      push:
        branches: [main]
      workflow_dispatch:
        inputs:
          rollback_sha:
            description: Commit to restore (set by Sentinel)
            required: false
    # ...
        - uses: actions/checkout@v4
          with:
            ref: ${{ inputs.rollback_sha || github.sha }}
    ```

### `POST /api/services/import`
Bulk import services from a YAML config file.
- **Content-Type:** `multipart/form-data`
- **Body:** `file` field containing a `sentinel-services.yml` file
- **Response:** `201 Created` with the number of services created, updated and dependencies linked. `errors` lists dependencies that are not registered. If the database reports an error, nothing is saved

### `PUT /api/services/:id/dependencies`
Replace what a service depends on.
- **Payload:** `{ "dependsOn": ["<service id>"] }`. Unknown ids and the service itself are ignored.
- **Response:** `{ "data": { "dependsOn": ["<service id>"] } }`

### `GET /api/services/:id/env-drift` (planned for V3)
Compare the GitHub Secrets key presence between the latest deployment and the previous one.

---

## 5. Health Status

### `GET /api/health-status`
Get the real-time health status of all tracked services.
- **Response:**
  ```json
  [
    {
      "service_name": "payment-service",
      "status": "degraded",
      "latency_ms": 1200,
      "last_checked": "2026-05-27T10:05:00Z"
    }
  ]
  ```

### `GET /api/health-status/:serviceId`
Get the historical health timeline for a specific service (used for charts).

---

## 6. Graph

### `GET /api/graph/service-dependencies`
- **Response:** `{ "data": { "services": [{ "id", "name", "environment", "health", "affects" }], "dependencies": [{ "serviceId", "dependsOn" }] } }`
- `affects` lists every service that depends on this one, directly or through others.

### `GET /api/graph/deployment-chain/:id?limit=15`
The latest deployments of a service (`:id` is the service, `limit` at most 50), oldest first, and all its rollbacks.
- **Response:** `{ "data": { "service", "deployments", "rollbacks" } }`

### `GET /api/graph/failure-chain/:id`
What led to a deployment's result (`:id` is the deployment).
- **Response:** `{ "data": { "deployment", "commit", "changedFiles", "errorPatterns", "rollbacks", "affectedServices" } }`. Each error lists its `relatedFiles`, each rollback its `target` deployment.
