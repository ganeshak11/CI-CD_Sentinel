import { CookieOptions, NextFunction, Request, Response } from 'express';
import { dashboardUrl, readSession } from '../services/authService';

export const SESSION_COOKIE = 'sentinel_session';
export const LOGIN_COOKIE = 'sentinel_login';

export const cookieOptions = (maxAgeMs?: number): CookieOptions => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: dashboardUrl().startsWith('https://'),
  path: '/',
  ...(maxAgeMs ? { maxAge: maxAgeMs } : {}),
});

export function readCookie(req: Request, name: string): string | undefined {
  const pair = req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return pair?.slice(name.length + 1);
}

/** Let only logged-in users through; `res.locals.user` is who it is. */
export function requireLogin(req: Request, res: Response, next: NextFunction) {
  const user = readSession(readCookie(req, SESSION_COOKIE));
  if (!user) return res.status(401).json({ error: 'Log in first' });
  res.locals.user = user;
  return next();
}

/**
 * Refuse changes requested by a page that is not the dashboard. SameSite alone
 * lets through other ports and subdomains of the same site.
 */
export function requireSameOrigin(req: Request, res: Response, next: NextFunction) {
  const { origin } = req.headers;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || !origin) return next();
  if (origin === new URL(dashboardUrl()).origin) return next();
  return res.status(403).json({
    error: `Requests must come from ${dashboardUrl()}. If the dashboard has another address, set SENTINEL_BASE_URL.`,
  });
}
