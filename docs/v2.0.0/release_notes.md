# v2.0.0: Fix Faster

Know what broke, and recover in 60 seconds.

## New
- **Root cause analysis:** reads the GitHub Actions logs of a failed deployment, names the error and the changed files it mentions, and suggests what to do
- **Automatic rollback** to the last working deployment, when:
  - three health checks in a row fail,
  - a service has been slow ever since a deployment, for 5 minutes, or
  - a failed deployment logged many critical errors and the service is not healthy
- **Manual rollback and redeploy**, with a preview of the target, risk and affected services
- **Alerts** for rollbacks in Slack, by email and on the pull request
- **Compare page:** the code changes, health and new errors since the last working deployment
- **Risk score** for each new deployment
- **Login with GitHub**, limited to the accounts you list
- **Add services from GitHub:** pick repositories from a list
- **New dashboard:** light and dark, and usable on a phone

## Fixed
- Services that were never deployed always showed "Unknown" health
- Bulk import counted dependencies as linked even if they did not exist
- npm's advisory database listed no known vulnerabilities in either package on 25 December 2026

## Upgrading from v1
1. Add these to `backend/.env`. **Without them, nobody can log in:**
   - `ALLOWED_GITHUB_USERS`: GitHub names, separated by commas
   - `JWT_SECRET`: at least 32 characters, for example from `openssl rand -hex 32`
   - `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` of a GitHub OAuth App with the callback URL `<dashboard address>/api/auth/github/callback`
   - `SENTINEL_BASE_URL`, if the dashboard is not at `http://localhost:3000`
2. Give `GITHUB_TOKEN` write access to Actions and pull requests, for rollbacks and pull request comments.
3. Run `docker compose up -d --build`.

**Check before upgrading:**
- Automatic rollback is active for every registered service. It re-runs real GitHub workflows.
- Every `/api` route except the login needs a session, so scripts that call the API stop working. Webhooks are not affected.
- Neo4j and Redis now only accept connections from the machine they run on.
- Local development needs Node 20.9 or newer. `NEXT_PUBLIC_API_URL` is no longer used.

## Not yet tried on real GitHub
These pass automated tests only:
- Logging in with a real GitHub account
- The repository list with a real token
- Rollbacks with `workflow_dispatch`, in a repository with several services, and of a slow service
