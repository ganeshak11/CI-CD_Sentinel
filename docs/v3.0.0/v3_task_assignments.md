# V3 Task Assignments — "Prevent Failures"

> **Sprint Goal:** By the end of V3, Sentinel warns about a risky change **before** it is merged, shows when the secrets of a service changed, and shows what a failure would affect.

**Start Date:** 25/12/2026
**End Date:** to be agreed by the team
**Integration Lead:** Ganesh (proposed)

---

## Overview

| Phase | Who | What | Status |
|---|---|---|---|
| **1. Graph** | 🔵 Ganesh | Graph page, service dependencies | ✅ Completed (PR #25) |
| **2A. Pull request checks** | 🟢 Chinmay | Rule engine, risk score, feedback comment | ⚪ Not started |
| **2B. Environment drift** | 🟠 Abdul | Secret names per deployment, drift API, file risk API | ⚪ Not started |
| **3. Screens** | 🟣 Varsha | Pull request pages, drift panel | ⚪ Not started |
| **4. Integration and release** | Everyone, led by 🔵 Ganesh | Test on real GitHub, release v3.0.0 | ⚪ Not started |

```
Phase 1 (done) ──► Phase 2A ──┐
               └─► Phase 2B ──┴──► Phase 3 ──► Phase 4
```

- 2A and 2B do not depend on each other and can run at the same time.
- Phase 3 can start with sample data, using the API responses below. It needs both 2A and 2B to finish.

**Already built during V2,** so nobody needs to pick these up: graph-enhanced risk scoring, the rollback preview and the risk indicators. Varsha's and part of Abdul's V3 work in the PRD was on that list, so the Phase 3 tasks and the file risk API are a **proposal** for the team to confirm.

---

## Ground Rules

- **Never push directly to `main` or `dev`.** Work on a `feature/` branch and open a Draft PR into `dev` early.
- Every PR needs one review by a teammate, and CI has to pass.
- Run `npm ci` after pulling. Package versions are pinned.
- **Never commit a real secret,** not even in a test script. Read it from `backend/.env`.
- Every new `/api` route is behind the login automatically. Do not add exceptions.
- All database queries go into `graphService.ts`, with a test in `graphQueries.neo4j.test.ts`.
- Stuck for more than **30 minutes**? Ask in the group chat.

---

## PHASE 1 — 🔵 Ganesh (Graph) ✅

**Merged in:** PR #25

- [x] `/graph` page: services, deployment chain with rollbacks, and the path from changed file to rollback
- [x] "What fails if this fails", also through other services
- [x] Edit the dependencies of a service on its page
- [x] `GET /api/graph/service-dependencies`, `/deployment-chain/:id`, `/failure-chain/:id`

---

## PHASE 2A — 🟢 Chinmay (Pull Request Checks)

**Branch:** `feature/v3-pr-checks`

### Tasks

- [ ] **Receive pull requests**
  - Accept `pull_request` events in `webhookController.ts`: `opened`, `reopened`, `synchronize`, `closed`
  - Reuse the signature check, and move the path filter matching out of `handleWorkflowRun()` so both events share it
- [ ] **Store them**
  - Schema: `:PullRequest`, unique on repository and number
  - `(:PullRequest)-[:TARGETS]->(:Service)`
  - Keep title, author, state, head commit, risk, warnings and the id of Sentinel's comment
- [ ] **Read the changed files** in `github.service.ts`: `GET /repos/{owner}/{repo}/pulls/{number}/files`, all pages
- [ ] **Rule engine** in `backend/src/utils/prRules.ts`. Each rule is a plain function from the list of files to a warning or nothing:

  | Rule | Warns when | Recommendation |
  |---|---|---|
  | `missing_tests` | Source files changed, but no test file | Add or update tests for the changed code |
  | `env_config_changed` | `.env*`, `config/` or Compose files changed | Check that every environment has the new settings |
  | `dockerfile_only` | A Dockerfile changed, but no build configuration (package file, workflow) | Check that the image still builds in CI |
  | `large_pull_request` | More than 30 files or 800 lines (starting values, adjust with experience) | Split it into smaller pull requests |
  | `critical_files` | Files under `auth/`, database schemas or migrations changed | Ask for a second reviewer |

- [ ] **Risk score** before merging: reuse `scoreRisk()` in `riskService.ts`, without the time of day, and add points for `missing_tests`
- [ ] **Feedback comment**
  - One comment per pull request with the risk, each warning and its recommendation
  - Update that comment on new commits instead of adding another. No warnings left? Say so in it
  - File names come from outside: put them in code formatting without backticks, like `sendRollbackComment()` does
- [ ] **API**
  - `GET /api/pull-requests?serviceId=&limit=&offset=`
  - `GET /api/pull-requests/:id`
  ```json
  {
    "data": {
      "id": "…", "repository": "org/repo", "number": 12, "title": "…", "author": "…", "state": "open",
      "riskScore": 0.45, "riskLevel": "medium", "riskFactors": ["…"],
      "warnings": [{ "rule": "missing_tests", "message": "…", "recommendation": "…", "files": ["…"] }],
      "services": [{ "id": "…", "name": "…" }], "updatedAt": "…"
    }
  }
  ```
- [ ] **Tests:** each rule with a case that warns and one that does not, and two events at once that still leave one comment

### Acceptance Criteria
- A pull request that changes code without tests gets one comment with a warning, a recommendation and a risk level
- A new commit that adds tests updates the same comment
- An event for an unregistered repository answers `200` and stores nothing
- GitHub being unreachable never fails the webhook

**Setup needed:** the GitHub webhook must also send **Pull requests** events. Update the setup page and the docs.

---

## PHASE 2B — 🟠 Abdul (Environment Drift)

**Branch:** `feature/v3-env-drift`

> GitHub only ever returns the **names** of secrets. Sentinel must never store, log or show a value.

### Tasks

- [ ] **Read the secret names** in `github.service.ts`: `GET /repos/{owner}/{repo}/actions/secrets`, all pages, plus those of the service's GitHub environment if it has one
- [ ] **Take a snapshot** after each finished deployment, next to `analyzeRun()` in `webhookService.ts`. A failure is logged and never fails the webhook
- [ ] **Store it**
  - `:EnvSnapshot` with the list of names and the time
  - `(:Deployment)-[:CAPTURED_ENV]->(:EnvSnapshot)-[:SNAPSHOT_FOR]->(:Service)`
  - `architecture.md` shows one node per name. One node with a list is simpler to compare, so update that section
- [ ] **Compare** with the previous snapshot of the service: names added and removed
- [ ] **API:** `GET /api/services/:id/env-drift`
  ```json
  {
    "data": {
      "status": "changed",
      "added": ["NEW_KEY"], "removed": ["OLD_KEY"],
      "current": { "deploymentId": "…", "takenAt": "…", "count": 12 },
      "previous": { "deploymentId": "…", "takenAt": "…", "count": 12 }
    }
  }
  ```
  `status` is `unchanged`, `changed`, `no_data` (fewer than two snapshots) or `unavailable` (the token may not read secrets)
- [ ] **File risk API:** `GET /api/analytics/risk`, the files that were part of the most failed deployments, with counts
- [ ] **Tests:** names added, removed and both, the first snapshot, and a token without access

**Optional, only if time is left:** detect changed values through an `/env-check` endpoint of the service, as described in the PRD. It must return keyed hashes (HMAC), because plain hashes of short values can be guessed.

### Acceptance Criteria
- Adding a secret on GitHub and deploying shows its name under `added`
- No secret value appears in the database, the logs or an API response
- A token without access gives `unavailable`, not an error

**Setup needed:** a fine-grained `GITHUB_TOKEN` needs read access to **Secrets**.

---

## PHASE 3 — 🟣 Varsha (Screens)

**Branch:** `feature/v3-frontend`
**Needs:** the APIs of 2A and 2B. Start with the sample responses above.

### Tasks

- [ ] **Types and API client:** add to `frontend/types/` and `frontend/services/api.ts`, using the shared `request()` helper
- [ ] **Pull requests page** `/pull-requests`: a table with title, service, risk and number of warnings, highest risk first among the open ones
- [ ] **Pull request detail** `/pull-requests/[id]`: risk with its factors, each warning with recommendation and files, link to GitHub
- [ ] **Drift panel** on the service page: names added and removed since the previous deployment, and a clear message for `no_data` and `unavailable`
- [ ] **Drift mark** in the services table on the dashboard when names changed
- [ ] **Compare page:** secret names that differ between the two deployments
- [ ] **Fragile files** on the service page, from `/api/analytics/risk`

### Acceptance Criteria
- Built from the existing parts: `Status`, `.panel`, `.rows`. No new colours, and never colour alone to show a state
- Every page handles loading, empty and error states, and works at phone width in light and dark
- No `any`, and no console errors

---

## PHASE 4 — Integration and Release

- [ ] 🔵 Ganesh: `docs/v3.0.0/v3_test_plan.md`
- [ ] 🟢 Chinmay: pull request checks on a real throwaway repository
- [ ] 🟠 Abdul: drift with a real secret added and removed
- [ ] 🟣 Varsha: every page with real data, on a phone too
- [ ] Everyone: the checks left over from V2, listed in [development_progress.md](../development_progress.md)
- [ ] 🔵 Ganesh: release `v3.0.0` to `main`, tag it, then link `main` back to `dev` with a merge commit

---

## V3 Definition of Done

1. A pull request that breaks a rule gets one comment with a warning, a recommendation and a risk score, kept up to date
2. The drift panel shows secret names that were added or removed, and never a value
3. The graph page shows the deployment chain and what a failure would affect ✅
4. The risk score says `graph-enhanced` after 10 deployments of a service, seen on real data
5. All of it is reviewed, on `dev`, and tested on real GitHub
