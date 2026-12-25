jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

import { AddressInfo } from 'net';
import { Server } from 'http';
import axios from 'axios';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createSession, safePath } from '../services/authService';
import { requireLogin, requireSameOrigin } from '../middleware/auth';
import authRoutes from './auth.routes';

const SECRET = 'x'.repeat(40);
const app = express();
app.use('/api', requireSameOrigin);
app.use('/api/auth', authRoutes);
app.use('/api', requireLogin);
app.all('/api/secret', (_req, res) => res.json({ user: res.locals.user.login }));

let server: Server;
let base: string;
const call = (path: string, init: RequestInit = {}) => fetch(base + path, { redirect: 'manual', ...init });
const withSession = (token: string) => ({ headers: { cookie: `sentinel_session=${token}` } });
const cookieOf = (res: Response, name: string) =>
  res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? '';

beforeAll((done) => {
  server = app.listen(0, '127.0.0.1', () => {
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    done();
  });
});
afterAll((done) => { server.close(done); });
beforeEach(() => {
  jest.spyOn(console, 'error').mockImplementation();
  jest.spyOn(console, 'warn').mockImplementation();
  Object.assign(process.env, {
    JWT_SECRET: SECRET, GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'cs',
    ALLOWED_GITHUB_USERS: 'Alice, bob', SENTINEL_BASE_URL: 'https://sentinel.example.com/',
  });
  (axios.post as jest.Mock).mockResolvedValue({ data: { access_token: 'gh' } });
  (axios.get as jest.Mock).mockResolvedValue({ data: { login: 'alice' } });
});

async function login(next = '/deployments', tamper = (state: string) => state) {
  const start = await call(`/api/auth/login?next=${encodeURIComponent(next)}`);
  const github = new URL(start.headers.get('location')!);
  const cookie = cookieOf(start, 'sentinel_login').split(';')[0];
  const state = tamper(github.searchParams.get('state')!);
  return { github, back: await call(`/api/auth/github/callback?code=c&state=${state}`, { headers: { cookie } }) };
}

it('logs an allowed user in and returns to the page they wanted', async () => {
  const { github, back } = await login();
  expect(github.origin + github.pathname).toBe('https://github.com/login/oauth/authorize');
  expect(github.searchParams.get('redirect_uri')).toBe('https://sentinel.example.com/api/auth/github/callback');
  expect(back.headers.get('location')).toBe('https://sentinel.example.com/deployments');

  const cookie = cookieOf(back, 'sentinel_session');
  expect(cookie).toMatch(/HttpOnly/);
  expect(cookie).toMatch(/Secure/);
  expect(cookie).toMatch(/SameSite=Lax/);
  const res = await call('/api/secret', { headers: { cookie: cookie.split(';')[0] } });
  expect(await res.json()).toEqual({ user: 'alice' });
});

it('refuses users who are not on the list, a forged state and a failed exchange', async () => {
  const ends = async (attempt: ReturnType<typeof login>, error: string) => {
    const { back } = await attempt;
    expect(back.headers.get('location')).toBe(`https://sentinel.example.com/login?error=${error}`);
    expect(cookieOf(back, 'sentinel_session')).toBe('');
  };
  await ends(login('/', () => 'forged'), 'expired');
  (axios.get as jest.Mock).mockResolvedValue({ data: { login: 'mallory' } });
  await ends(login(), 'denied');
  (axios.post as jest.Mock).mockResolvedValue({ data: { error: 'bad_verification_code' } });
  await ends(login(), 'failed');
});

it.each([
  ['no session', () => ''],
  ['a forged one', () => jwt.sign({ login: 'alice' }, 'y'.repeat(40), { audience: 'session' })],
  ['an unsigned one', () => jwt.sign({ login: 'alice' }, '', { algorithm: 'none', audience: 'session' })],
  ['an expired one', () => jwt.sign({ login: 'alice' }, SECRET, { audience: 'session', expiresIn: -1 })],
  ['a login token instead', () => jwt.sign({ login: 'alice' }, SECRET, { audience: 'login' })],
])('rejects %s', async (_name, token) => {
  expect((await call('/api/secret', withSession(token()))).status).toBe(401);
});

it('ends the session of a user taken off the list', async () => {
  const session = withSession(createSession('bob'));
  expect((await call('/api/secret', session)).status).toBe(200);
  process.env.ALLOWED_GITHUB_USERS = 'alice';
  expect((await call('/api/secret', session)).status).toBe(401);
});

it('lets nobody in when it is not set up', async () => {
  process.env.ALLOWED_GITHUB_USERS = '';
  expect((await call('/api/auth/login')).headers.get('location')).toMatch(/error=setup$/);
  expect((await call('/api/secret', withSession(createSession('alice')))).status).toBe(401);
});

it('refuses changes requested by other sites', async () => {
  const { headers } = withSession(createSession('alice'));
  const post = (origin: string) => call('/api/secret', { method: 'POST', headers: { ...headers, origin } });
  expect((await post('https://evil.example.com')).status).toBe(403);
  expect((await post('https://sentinel.example.com')).status).toBe(200);
});

it('only returns to its own pages', () => {
  expect(safePath('/deployments/1?x=2')).toBe('/deployments/1?x=2');
  for (const bad of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:x', '/\t/evil.com', undefined]) {
    expect(safePath(bad)).toBe('/');
  }
});
