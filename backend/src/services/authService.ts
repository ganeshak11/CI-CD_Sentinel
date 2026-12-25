/**
 * authService.ts — Dashboard login with GitHub
 *
 * The browser is sent to GitHub, comes back with a one-time code, and gets a
 * signed session cookie if the account is listed in ALLOWED_GITHUB_USERS.
 * Settings are read on use, so tests and the startup check see the same values.
 */

import crypto from 'crypto';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import { withRetry } from '../utils/retry';

export const SESSION_HOURS = 24 * 7;
const LOGIN_MINUTES = 10;

export interface SessionUser {
  login: string;
}

/** Address of the dashboard. The browser reaches the API through it as well. */
export const dashboardUrl = () =>
  (process.env.SENTINEL_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');

const callbackUrl = () => `${dashboardUrl()}/api/auth/github/callback`;

/** What is missing before anyone can log in. */
export function missingSettings(): string[] {
  const missing = ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'ALLOWED_GITHUB_USERS'].filter(
    (name) => !process.env[name]?.trim()
  );
  if ((process.env.JWT_SECRET ?? '').length < 32) missing.push('JWT_SECRET (at least 32 characters)');
  return missing;
}

function secret(): string {
  const value = process.env.JWT_SECRET ?? '';
  if (value.length < 32) throw new Error('JWT_SECRET must have at least 32 characters');
  return value;
}

export function isAllowed(login: string): boolean {
  return (process.env.ALLOWED_GITHUB_USERS ?? '')
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean)
    .includes(login.toLowerCase());
}

// The audience keeps the two kinds of token from being used in place of each other
const sign = (data: object, audience: string, seconds: number) =>
  jwt.sign(data, secret(), { algorithm: 'HS256', audience, expiresIn: seconds });

function verify<T>(token: string | undefined, audience: string): T | null {
  if (!token) return null;
  try {
    return jwt.verify(token, secret(), { algorithms: ['HS256'], audience }) as T;
  } catch {
    return null;
  }
}

/** Only paths on the dashboard itself, so a login link cannot lead elsewhere. */
export const safePath = (path: unknown): string =>
  typeof path === 'string' && /^\/(?![/\\])[^\\\s]*$/.test(path) ? path : '/';

/** Start a login: where to send the browser, and a token to keep in its cookie. */
export function startLogin(next: unknown): { url: string; token: string } {
  const state = crypto.randomBytes(24).toString('hex');
  const query = new URLSearchParams({
    client_id: process.env.GITHUB_CLIENT_ID ?? '',
    redirect_uri: callbackUrl(),
    state,
    allow_signup: 'false',
  });
  return {
    url: `https://github.com/login/oauth/authorize?${query}`,
    token: sign({ state, next: safePath(next) }, 'login', LOGIN_MINUTES * 60),
  };
}

/** Check that this browser started the login. Returns where to go afterwards. */
export function checkLogin(token: string | undefined, state: unknown): string | null {
  const login = verify<{ state: string; next: string }>(token, 'login');
  return login && typeof state === 'string' && login.state === state ? login.next : null;
}

/** Trade GitHub's one-time code for the name of the account. */
export async function fetchGitHubLogin(code: string): Promise<string> {
  const { data } = await withRetry(() =>
    axios.post(
      'https://github.com/login/oauth/access_token',
      {
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: callbackUrl(),
      },
      { headers: { Accept: 'application/json' }, timeout: 10000 }
    )
  );
  if (!data.access_token) throw new Error(`GitHub refused the login: ${data.error ?? 'no token'}`);

  const { data: user } = await withRetry(() =>
    axios.get('https://api.github.com/user', {
      headers: { Authorization: `Bearer ${data.access_token}`, 'User-Agent': 'CI-CD-Sentinel-Backend' },
      timeout: 10000,
    })
  );
  return user.login;
}

export const createSession = (login: string) => sign({ login }, 'session', SESSION_HOURS * 3600);

/** The user of a session. Taking someone off the list ends their session at once. */
export function readSession(token: string | undefined): SessionUser | null {
  const session = verify<SessionUser>(token, 'session');
  return session && isAllowed(session.login) ? { login: session.login } : null;
}
