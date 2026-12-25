/** Alert contents, pull request lookup, log extraction and health states. */
const slackSend = jest.fn();
const sendMail = jest.fn();
jest.mock('@slack/webhook', () => ({ IncomingWebhook: jest.fn(() => ({ send: slackSend })) }));
jest.mock('nodemailer', () => ({ __esModule: true, default: { createTransport: () => ({ sendMail }) } }));
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('./graphService');
jest.mock('./redisClient', () => ({ redis: {}, setHealthCache: jest.fn() }));
jest.mock('./rollbackService');
process.env.SLACK_WEBHOOK_URL = 'https://slack.invalid/hook';

import axios from 'axios';
import AdmZip from 'adm-zip';
import * as graphService from './graphService';
import * as rollbackService from './rollbackService';
import { runHealthCheckCycle } from './healthWorker';
import { extractLogsFromZip } from './logFetchJob';
import { sendInterventionAlert, sendRollbackAlert, sendRollbackComment, sendRollbackEmail } from './notificationService';

const get = axios.get as jest.Mock;
const post = axios.post as jest.Mock;
const service = { id: 's', name: 'api', repoUrl: 'acme/api', environment: 'production' } as any;
const target = { id: 'good-deployment', branch: 'main', startedAt: '2026-01-01T00:00:00Z' } as any;
const rollback = {
  id: 'r', deploymentId: 'bad', targetDeploymentId: 'good', triggeredAt: '', trigger: 'automatic',
  strategy: 'rerun', status: 'triggered', reason: '3 consecutive health check failures',
} as any;
const rca = {
  deployment: { id: 'bad' }, commit: { sha: 'abcdef1234' }, changedFiles: [],
  errorPatterns: [{
    type: 'network_error', severity: 'info', confidence: 0.9, count: 15,
    message: 'ECONNREFUSED <script>`@team`', relatedFiles: ['src/db.ts'],
  }],
} as any;

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation();
  jest.spyOn(console, 'warn').mockImplementation();
  jest.spyOn(console, 'error').mockImplementation();
  process.env.GITHUB_TOKEN = 'token';
  get.mockResolvedValue({ data: [{ number: 1, merged_at: null }, { number: 7, merged_at: '2026-01-01' }] });
});

it('comments on the merged pull request, with log text safely quoted', async () => {
  await sendRollbackComment(rollback, service, target, rca);
  expect(get.mock.calls[0][0]).toBe('https://api.github.com/repos/acme/api/commits/abcdef1234/pulls');
  const [url, { body }] = post.mock.calls[0];
  expect(url).toBe('https://api.github.com/repos/acme/api/issues/7/comments');
  expect(body).toContain('**Reason:** 3 consecutive health check failures');
  expect(body).toContain('`ECONNREFUSED <script> @team (15x)`');
  expect(body).toContain('src/db.ts');
});

it('names the most serious error as the root cause', async () => {
  const oom = { type: 'oom_kill', severity: 'critical', confidence: 0.6, message: 'heap out of memory' };
  await sendRollbackComment(rollback, service, target, { ...rca, errorPatterns: [...rca.errorPatterns, oom] });
  expect(post.mock.calls[0][1].body).toContain('**Root cause:** `heap out of memory (1x)`');
});

it('does not comment without a pull request, and survives GitHub errors', async () => {
  get.mockResolvedValue({ data: [] });
  await sendRollbackComment(rollback, service, target, rca);
  expect(post).not.toHaveBeenCalled();
  get.mockRejectedValue(new Error('403'));
  await expect(sendRollbackComment(rollback, service, target, rca)).resolves.toBeUndefined();
});

it('puts the reason and root cause in Slack and escapes them in email', async () => {
  await sendRollbackAlert(rollback, service, target, rca);
  expect(JSON.stringify(slackSend.mock.calls)).toContain('3 consecutive health check failures');
  await sendRollbackEmail(rollback, service, target, 'a@example.com', rca);
  const { html } = sendMail.mock.calls[0][0];
  expect(html).toContain('ECONNREFUSED');
  expect(html).not.toContain('<script>');
});

it('sends the intervention alert to all three channels', async () => {
  process.env.ALERT_EMAIL = 'a@example.com';
  await sendInterventionAlert(service, { id: 'bad' } as any, 'reason', rca);
  process.env.ALERT_EMAIL = '';
  expect(slackSend).toHaveBeenCalledTimes(1);
  expect(sendMail).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
});

it('reads each job log once and skips huge ones', () => {
  const zip = new AdmZip();
  zip.addFile('0_build.txt', Buffer.from('\u001b[31merror\u001b[0m one'));
  zip.addFile('build/1_step.txt', Buffer.from('error one'));
  zip.addFile('1_huge.txt', Buffer.alloc(5 * 1024 * 1024 + 1, 'x'));
  expect(extractLogsFromZip(zip.toBuffer())).toBe('error one');
});

describe('health worker', () => {
  const graph = jest.mocked(graphService);
  const check = async (delayMs: number, over = {}) => {
    graph.getAllServices.mockResolvedValue([{ ...service, healthEndpoint: 'http://x', ...over }]);
    get.mockImplementation(() => new Promise((r) => setTimeout(() => r({ status: 200 }), delayMs)));
    await runHealthCheckCycle();
    return graph.createHealthCheck.mock.calls[0][1];
  };

  it('marks a slow service degraded and checks whether to roll back', async () => {
    expect(await check(520)).toBe('degraded');
    expect(rollbackService.rollbackIfDegraded).toHaveBeenCalledWith('s');
  });

  it('clears the intervention flag once healthy', async () => {
    expect(await check(0, { interventionDeploymentId: 'bad' })).toBe('healthy');
    expect(graph.setIntervention).toHaveBeenCalledWith('s', null);
    expect(rollbackService.rollbackIfDegraded).not.toHaveBeenCalled();
  });
});
