# Sentinel Development Progress

This document tracks the feature-level development progress for the team across all 4 spiral versions.

Status Keys: ⚪ Not Started | 🟡 In Progress | 🟢 Completed

---

## V1 — See Everything

| Feature | Assignee | Status | Notes |
|---|---|---|---|
| Phase 1 Infra (Docker/Neo4j/Redis) | Ganesh | 🟢 Completed | Compose file finalized. Schema created. |
| Webhook Ingest API | Chinmay | 🟢 Completed | |
| Deployment & Commit Graph Nodes | Chinmay | 🟢 Completed | |
| 60s Health Worker | Abdul | 🟢 Completed | |
| HealthCheck Graph Nodes + Redis Cache | Varsha | 🟢 Completed | |
| Next.js Dashboard Shell | Varsha | 🟢 Completed | |
| V1 Integration & E2E Testing | Ganesh | 🟢 Completed | |

---

## V2 — Fix Faster

Released as `v2.0.0` on 25/12/2026. Details: [v2.0.0](./v2.0.0/)

| Feature | Assignee | Status | Notes |
|---|---|---|---|
| Automated Rollback Engine (Re-run API) | Abdul | 🟢 Completed | `rerun` + `workflow_dispatch`. Fires on 3 failed checks, 5 degraded minutes, or many critical errors |
| Rollback Graph Relationships | Ganesh | 🟢 Completed | `Rollback` node, `TRIGGERED_ROLLBACK` rel, `getLastHealthyDeployment()` |
| LogFetchJob Pipeline (Zip Fetch & Parse) | Chinmay | 🟢 Completed | GitHub Actions log ZIP → extract → last 500 lines in Redis |
| RCA Engine (Regex Rules & Status) | Chinmay | 🟢 Completed | 8 error pattern types, confidence scoring, `ErrorPattern` nodes |
| RCA Panel UI | Varsha | 🟢 Completed | Deployment detail page — recommendation, error patterns, log viewer with filters, changed files |
| Rollback Console UI | Varsha | 🟢 Completed | Preview modal, confirm rollback, redeploy button |
| Deployment Comparison | Ganesh | 🟢 Completed | `/deployments/:id/compare` — git diff, health, new errors. Environment diff comes with V3 drift detection |
| Risk Scoring | Ganesh | 🟢 Completed | Heuristic score; adds service history from 10 deployments on |
| Notification Templates (Slack/Email/PR) | Abdul | 🟢 Completed | Rollbacks and manual-intervention alerts go to all three; plain failures to Slack + email |
| GitHub Login | Ganesh | 🟢 Completed | OAuth, limited to `ALLOWED_GITHUB_USERS`. |
| Add Services from GitHub | Ganesh | 🟢 Completed | Repository picker at `/services/discover` |
| V2 Integration & E2E Testing | Ganesh | 🟢 Completed | Automated tests pass, and the main flow works on real GitHub, Slack and email (24 Dec 2026). See the checks left below |

**Checks left to do by hand.** The code is finished and passes automated tests, but these have not run against real GitHub yet:
- Dashboard login with a real GitHub account
- The repository list at `/services/discover` with a real token
- Rollbacks with `workflow_dispatch`, in a repository with several services, and of a degraded service

---

## V3 — Prevent Failures

Phases and tasks: [v3_task_assignments.md](./v3.0.0/v3_task_assignments.md)

| Feature | Assignee | Status | Notes |
|---|---|---|---|
| Interactive Graph Visualization UI | Ganesh | 🟢 Completed | `/graph`: services, deployment chain with rollbacks, and failure chain from changed file to rollback |
| Service Dependency Blast Radius Queries | Ganesh | 🟢 Completed | Follows dependencies through other services. Dependencies can be edited on the service page |
| PR Rule Engine | Chinmay | ⚪ Not Started | From the archived `PRDv2.md` |
| PR Feedback Comment | Chinmay | ⚪ Not Started | |
| PR Risk Score | Chinmay | ⚪ Not Started | From the archived `PRDv2.md` |
| Layer 2 Risk Scoring (Graph-enhanced) | Ganesh | 🟢 Completed | Built in V2 |
| Environment Drift Detection | Abdul | ⚪ Not Started | |
| File Risk API | Abdul | ⚪ Not Started | |
| Pull Request Pages and Drift Panel | Varsha | ⚪ Not Started | |
| Rollback Impact Preview UI | Ganesh, Varsha | 🟢 Completed | Built in V2 |
| Risk Indicator UI Components | Ganesh | 🟢 Completed | Built in V2 |
| V3 Integration & E2E Testing | Ganesh | ⚪ Not Started | |

---

## V4 — Ship at Scale

| Feature | Assignee | Status | Notes |
|---|---|---|---|
| Helm Chart & Docker Production Config | [TBD] | ⚪ Not Started | |
| Meta-Demo Setup | [TBD] | ⚪ Not Started | |
| Enterprise License Validation Engine | [TBD] | ⚪ Not Started | |
| Performance Hardening (BullMQ Migration) | [TBD] | ⚪ Not Started | |
| Installation Wizard | [TBD] | ⚪ Not Started | |
| Production Readiness Checks | [TBD] | ⚪ Not Started | |
| Onboarding UI | [TBD] | ⚪ Not Started | |
| Documentation Site | [TBD] | ⚪ Not Started | |
| V4 Integration & Release | [TBD] | ⚪ Not Started | |
