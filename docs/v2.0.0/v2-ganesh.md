# V2 Sprint Documentation: Ganesh

What Ganesh completed during the V2 sprint.

### 1. Graph foundation (PRs #12, #14, #15)
- Schema constraints and indexes for errors, files and rollbacks
- The V2 queries in `backend/src/services/graphService.ts`, with tests against a real Neo4j

### 2. Completing V2 (PRs #20, #23)
- Risk scoring (`riskService.ts`) and the compare page (`compareService.ts`)
- RCA status, error counts, related files and recommendations
- Alerts on pull requests, and one alert when there is no safe rollback target
- Rollbacks for slow services and for many critical errors
- Adding services from GitHub, and an all-or-nothing bulk import

### 3. Reliability and security (PRs #21, #22)
- A lock that stops two overlapping checks from starting the same rollback twice
- Retries for Slack, email and GitHub calls after short network failures
- GitHub login limited to listed accounts, and Next.js 16 with updated packages

### 4. Dashboard redesign (PR #21)
- One plain design for every page, in light and dark, usable on a phone

### 5. Integration
- Review and fixes for PR #19, live test on real GitHub, Slack and email, and the v2.0.0 release
