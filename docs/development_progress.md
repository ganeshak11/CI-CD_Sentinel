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
| GitHub Login | Ganesh | 🟢 Completed | OAuth, limited to `ALLOWED_GITHUB_USERS`. Real login pending |
| Add Services from GitHub | Ganesh | 🟢 Completed | Repository picker at `/services/discover` |
| V2 Integration & E2E Testing | Ganesh | 🟡 In Progress | Automated tests pass. Verified on real GitHub (24 Dec 2026): webhooks, RCA, automatic and manual rollback, redeploy, diff, Slack, email and PR comment. Not yet on real GitHub: `workflow_dispatch`, monorepo routing, degraded rollback |

---

## V3 — Prevent Failures

| Feature | Assignee | Status | Notes |
|---|---|---|---|
| Interactive Graph Visualization UI | [TBD] | ⚪ Not Started | |
| Service Dependency Blast Radius Queries | [TBD] | ⚪ Not Started | |
| PR Governance Checks (GitHub PR Comments) | [TBD] | ⚪ Not Started | |
| Layer 2 Risk Scoring (Graph-enhanced) | [TBD] | ⚪ Not Started | |
| Environment Drift Detection | [TBD] | ⚪ Not Started | |
| Rollback Impact Preview UI | [TBD] | ⚪ Not Started | |
| Risk Indicator UI Components | [TBD] | ⚪ Not Started | |
| V3 Integration & E2E Testing | [TBD] | ⚪ Not Started | |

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
