/**
 * auth.routes.ts — the only API routes that work without being logged in
 *
 * GET  /api/auth/login            — go to GitHub (?next=/path to return to)
 * GET  /api/auth/github/callback  — GitHub sends the browser back here
 * GET  /api/auth/me               — who is logged in
 * POST /api/auth/logout
 */

import { Router } from 'express';
import * as auth from '../services/authService';
import { cookieOptions, LOGIN_COOKIE, readCookie, requireLogin, SESSION_COOKIE } from '../middleware/auth';

const router = Router();

const loginPage = (error: string) => `${auth.dashboardUrl()}/login?error=${error}`;

router.get('/login', (req, res) => {
  const missing = auth.missingSettings();
  if (missing.length) {
    console.error(`[auth] Login is not set up. Missing: ${missing.join(', ')}`);
    return res.redirect(loginPage('setup'));
  }
  const { url, token } = auth.startLogin(req.query.next);
  res.cookie(LOGIN_COOKIE, token, cookieOptions(10 * 60 * 1000));
  return res.redirect(url);
});

router.get('/github/callback', async (req, res) => {
  const next = auth.checkLogin(readCookie(req, LOGIN_COOKIE), req.query.state);
  res.clearCookie(LOGIN_COOKIE, cookieOptions());
  if (!next) return res.redirect(loginPage('expired'));
  // For example when the user pressed Cancel on GitHub
  if (typeof req.query.code !== 'string') return res.redirect(loginPage('cancelled'));

  try {
    const login = await auth.fetchGitHubLogin(req.query.code);
    if (!auth.isAllowed(login)) {
      console.warn(`[auth] ${login} is not in ALLOWED_GITHUB_USERS`);
      return res.redirect(loginPage('denied'));
    }
    res.cookie(SESSION_COOKIE, auth.createSession(login), cookieOptions(auth.SESSION_HOURS * 3600 * 1000));
    return res.redirect(auth.dashboardUrl() + next);
  } catch (err) {
    console.error('[auth] Login failed:', err instanceof Error ? err.message : err);
    return res.redirect(loginPage('failed'));
  }
});

router.get('/me', requireLogin, (_req, res) => res.json({ data: res.locals.user }));

router.post('/logout', (_req, res) => {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
  res.json({ message: 'Logged out' });
});

export default router;
