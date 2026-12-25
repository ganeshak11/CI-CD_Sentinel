/**
 * notificationService.ts
 *
 * Handles sending deployment failure and rollback alerts via Slack and Email.
 * All functions are non-blocking — errors are caught and logged, not propagated.
 *
 * Slack: Uses @slack/webhook for channel messages
 * Email: Uses nodemailer with SMTP configuration from environment variables
 */

import { IncomingWebhook, IncomingWebhookSendArguments } from '@slack/webhook';
import nodemailer, { Transporter } from 'nodemailer';
import { Deployment, DeploymentWithRCA, Rollback, Service } from '../types/deployment.types';
import { commentOnPullRequest } from './github.service';
import { mainError, summarizeRCA } from './rcaService';
import { withRetry } from '../utils/retry';

// ─── Slack Configuration ──────────────────────────────────────────────────────

const slackWebhookUrl = process.env.SLACK_WEBHOOK_URL;
let slackClient: IncomingWebhook | null = null;

if (slackWebhookUrl) {
  slackClient = new IncomingWebhook(slackWebhookUrl);
}

const sendToSlack = (message: IncomingWebhookSendArguments) =>
  withRetry(async () => slackClient?.send(message));

// ─── Email Configuration ──────────────────────────────────────────────────────

const smtpPassword = process.env.SMTP_PASS || process.env.SMTP_PASSWORD;

const emailConfig = {
  host: process.env.SMTP_HOST || 'localhost',
  port: parseInt(process.env.SMTP_PORT || '587'),
  secure: process.env.SMTP_SECURE === 'true',
  auth: process.env.SMTP_USER && smtpPassword ? {
    user: process.env.SMTP_USER,
    pass: smtpPassword,
  } : undefined,
};

let emailTransporter: Transporter | null = null;

try {
  emailTransporter = nodemailer.createTransport(emailConfig);
} catch (err) {
  console.error('[notificationService] Failed to initialize email transporter:', err);
}

// ─── Slack Functions ──────────────────────────────────────────────────────────

/**
 * Send a deployment failure alert to Slack.
 * Non-blocking — errors are logged but not thrown.
 *
 * @param deployment The failed deployment
 * @param service The service that deployed
 */
export async function sendDeploymentAlert(
  deployment: Deployment,
  service: Service
): Promise<void> {
  if (!slackClient) {
    console.log('[notificationService] Slack webhook URL not configured. Skipping deployment alert.');
    return;
  }

  try {
    const runUrl = `https://github.com/${service.repoUrl}/actions/runs/${deployment.workflowRunId}`;
    const message = {
      text: `🚨 Deployment Failure Detected`,
      blocks: [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: '🚨 Deployment Failure',
            emoji: true,
          },
        },
        {
          type: 'section',
          fields: [
            {
              type: 'mrkdwn',
              text: `*Service:*\n${service.name}`,
            },
            {
              type: 'mrkdwn',
              text: `*Branch:*\n${deployment.branch}`,
            },
            {
              type: 'mrkdwn',
              text: `*Status:*\n${deployment.conclusion}`,
            },
            {
              type: 'mrkdwn',
              text: `*Triggered by:*\n${deployment.triggeredBy}`,
            },
          ],
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Workflow:* ${deployment.workflowName}\n*Repository:* ${service.repoUrl}`,
          },
        },
        {
          type: 'actions',
          elements: [
            {
              type: 'button',
              text: {
                type: 'plain_text',
                text: 'View Logs',
                emoji: true,
              },
              url: runUrl,
            },
          ],
        },
      ],
    };

    await sendToSlack(message);
    console.log(`[notificationService] Sent deployment alert for ${service.name} to Slack`);
  } catch (err: any) {
    console.error('[notificationService] Failed to send Slack deployment alert:', err.message);
  }
}

const dashboardUrl = (deploymentId: string) =>
  `${process.env.SENTINEL_BASE_URL || 'http://localhost:3000'}/deployments/${deploymentId}`;

const shortSha = (rca: DeploymentWithRCA | null) => rca?.commit?.sha.slice(0, 7) ?? 'unknown';

const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** The main error on one line, without backticks so it fits in code formatting. */
function rootCause(rca: DeploymentWithRCA | null): string | null {
  const top = rca && mainError(rca.errorPatterns);
  if (!top) return null;
  return `${top.message.replace(/[`\r\n]+/g, ' ').trim()} (${top.count ?? 1}x)`;
}

const relatedFiles = (rca: DeploymentWithRCA | null): string[] =>
  [...new Set(rca?.errorPatterns.flatMap((e) => e.relatedFiles ?? []) ?? [])].slice(0, 5);

/** Reason, root cause and suggested action, for Slack and pull requests. */
function rootCauseLines(reason: string | undefined, rca: DeploymentWithRCA | null, bold: string): string[] {
  const cause = rootCause(rca);
  const files = relatedFiles(rca);
  const action = rca && summarizeRCA(rca).suggestedAction;
  return [
    reason && `${bold}Reason:${bold} ${reason}`,
    cause && `${bold}Root cause:${bold} \`${cause}\``,
    files.length > 0 && `${bold}Related files:${bold} ${files.map((f) => `\`${f}\``).join(', ')}`,
    action && `${bold}Suggested action:${bold} ${action}`,
  ].filter((line): line is string => Boolean(line));
}

/** Title shared by the Slack and email rollback alerts, e.g. "🔄 Manual Rollback Triggered". */
function rollbackTitle(rollback: Rollback): string {
  const kind = rollback.trigger === 'manual' ? 'Manual' : 'Automatic';
  return rollback.status === 'failed'
    ? `❌ ${kind} Rollback Failed`
    : `🔄 ${kind} Rollback Triggered`;
}

/**
 * Send a rollback alert to Slack.
 * Non-blocking — errors are logged but not thrown.
 *
 * @param rollback The rollback data
 * @param service The service that was rolled back
 * @param targetDeployment The deployment being rolled back to
 */
export async function sendRollbackAlert(
  rollback: Rollback,
  service: Service,
  targetDeployment: Deployment,
  rca: DeploymentWithRCA | null = null
): Promise<void> {
  if (!slackClient) {
    console.log('[notificationService] Slack webhook URL not configured. Skipping rollback alert.');
    return;
  }

  try {
    const message = {
      text: `${rollbackTitle(rollback)}: ${service.name}`,
      blocks: [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: rollbackTitle(rollback),
            emoji: true,
          },
        },
        {
          type: 'section',
          fields: [
            {
              type: 'mrkdwn',
              text: `*Service:*\n${service.name}`,
            },
            {
              type: 'mrkdwn',
              text: `*Environment:*\n${service.environment}`,
            },
            {
              type: 'mrkdwn',
              text: `*Trigger:*\n${rollback.trigger}`,
            },
            {
              type: 'mrkdwn',
              text: `*Status:*\n${rollback.status}`,
            },
          ],
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Rollback target:* Deployment ${targetDeployment.id.substring(0, 8)}\n*Branch:* ${targetDeployment.branch}\n*Time:* ${rollback.triggeredAt}`,
          },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: [
              ...rootCauseLines(rollback.reason, rca, '*'),
              `<${dashboardUrl(rollback.deploymentId)}|Open in Sentinel>`,
            ].join('\n'),
          },
        },
        {
          type: 'divider',
        },
      ],
    };

    await sendToSlack(message);
    console.log(`[notificationService] Sent rollback alert for ${service.name} to Slack`);
  } catch (err: any) {
    console.error('[notificationService] Failed to send Slack rollback alert:', err.message);
  }
}

/**
 * Report a rollback on the pull request that the failing commit came from.
 * Non-blocking — errors are logged but not thrown.
 */
export async function sendRollbackComment(
  rollback: Rollback,
  service: Service,
  targetDeployment: Deployment,
  rca: DeploymentWithRCA | null
): Promise<void> {
  if (!rca?.commit) return;
  const body = [
    `### ${rollbackTitle(rollback)}: ${service.name}`,
    '',
    `**Failing commit:** ${shortSha(rca)}`,
    `**Rollback target:** deployment from ${targetDeployment.startedAt} on \`${targetDeployment.branch}\``,
    ...rootCauseLines(rollback.reason, rca, '**'),
    '',
    `[Open in Sentinel](${dashboardUrl(rollback.deploymentId)})`,
  ].join('  \n');
  await sendComment(service, rca.commit.sha, body);
}

async function sendComment(service: Service, sha: string, body: string): Promise<void> {
  if (!process.env.GITHUB_TOKEN) {
    console.log('[notificationService] GITHUB_TOKEN not configured. Skipping pull request comment.');
    return;
  }
  try {
    const posted = await commentOnPullRequest(service.repoUrl, sha, body);
    console.log(`[notificationService] ${posted ? 'Commented on the pull request' : 'No pull request'} for ${sha}`);
  } catch (err: any) {
    console.error('[notificationService] Failed to comment on the pull request:', err.message);
  }
}

/**
 * Tell every channel that a service is failing and cannot be rolled back.
 * Non-blocking — errors are logged but not thrown.
 */
export async function sendInterventionAlert(
  service: Service,
  failing: Deployment,
  reason: string,
  rca: DeploymentWithRCA | null
): Promise<void> {
  const title = `⚠️ Manual intervention required: ${service.name}`;
  const explanation = 'There is no safe earlier deployment to roll back to.';
  const url = dashboardUrl(failing.id);

  const slack = async () => {
    if (!slackClient) return;
    try {
      const text = [`*${title}*`, explanation, ...rootCauseLines(reason, rca, '*'), `<${url}|Open in Sentinel>`];
      await sendToSlack({
        text: title,
        blocks: [{ type: 'section', text: { type: 'mrkdwn', text: text.join('\n') } }],
      });
    } catch (err: any) {
      console.error('[notificationService] Failed to send Slack intervention alert:', err.message);
    }
  };

  await Promise.all([
    slack(),
    process.env.ALERT_EMAIL
      ? sendEmailAlert(
          title,
          `<h1>${escapeHtml(title)}</h1><p>${explanation}</p>${rootCauseHtml(reason, rca)}<p><a href="${url}">Open in Sentinel</a></p>`,
          process.env.ALERT_EMAIL
        )
      : undefined,
    rca?.commit
      ? sendComment(service, rca.commit.sha, [
          `### ${title}`, '', explanation, ...rootCauseLines(reason, rca, '**'), '', `[Open in Sentinel](${url})`,
        ].join('  \n'))
      : undefined,
  ]);
}

// ─── Email Functions ──────────────────────────────────────────────────────────

/**
 * Send an email alert.
 * Non-blocking — errors are logged but not thrown.
 *
 * @param subject Email subject line
 * @param htmlBody HTML email body
 * @param to Recipient email address (can be comma-separated)
 */
export async function sendEmailAlert(
  subject: string,
  htmlBody: string,
  to: string
): Promise<void> {
  if (!emailTransporter) {
    console.log('[notificationService] Email transporter not configured. Skipping email alert.');
    return;
  }

  if (!to) {
    console.log('[notificationService] No recipient email address provided. Skipping email alert.');
    return;
  }

  try {
    const from = process.env.ALERT_EMAIL_FROM || 'noreply@sentinel.local';
    
    const transporter = emailTransporter;
    await withRetry(() => transporter.sendMail({ from, to, subject, html: htmlBody }));

    console.log(`[notificationService] Sent email alert to ${to}`);
  } catch (err: any) {
    console.error('[notificationService] Failed to send email alert:', err.message);
  }
}

/**
 * Send a deployment failure email with action buttons.
 * Convenience wrapper around sendEmailAlert.
 *
 * @param deployment The failed deployment
 * @param service The service that deployed
 * @param to Recipient email (from ALERT_EMAIL env var)
 */
export async function sendDeploymentFailureEmail(
  deployment: Deployment,
  service: Service,
  to: string
): Promise<void> {
  const runUrl = `https://github.com/${service.repoUrl}/actions/runs/${deployment.workflowRunId}`;
  const logsUrl = `${process.env.SENTINEL_BASE_URL || 'http://localhost:3000'}/deployments/${deployment.id}`;
  const rollbackUrl = `${process.env.SENTINEL_BASE_URL || 'http://localhost:3000'}/deployments/${deployment.id}`;

  const htmlBody = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: #dc3545; color: white; padding: 20px; border-radius: 8px; margin-bottom: 20px; }
          .summary { background: #f8f9fa; padding: 15px; border-left: 4px solid #dc3545; margin-bottom: 20px; }
          .actions { margin: 20px 0; }
          .btn { display: inline-block; padding: 10px 20px; margin-right: 10px; border-radius: 4px; text-decoration: none; color: white; }
          .btn-primary { background: #dc3545; }
          .btn-secondary { background: #6c757d; }
          .footer { font-size: 12px; color: #999; margin-top: 30px; text-align: center; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1 style="margin: 0; font-size: 24px;">🚨 Deployment Failure Detected</h1>
          </div>
          
          <div class="summary">
            <h2>Failure Summary</h2>
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 8px; font-weight: bold;">Service:</td>
                <td style="padding: 8px;">${service.name}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Branch:</td>
                <td style="padding: 8px;">${deployment.branch}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Workflow:</td>
                <td style="padding: 8px;">${deployment.workflowName}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Status:</td>
                <td style="padding: 8px;">${deployment.conclusion}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Triggered by:</td>
                <td style="padding: 8px;">${deployment.triggeredBy}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Time:</td>
                <td style="padding: 8px;">${new Date(deployment.completedAt || deployment.startedAt).toLocaleString()}</td>
              </tr>
            </table>
          </div>

          <div class="actions">
            <a href="${runUrl}" class="btn btn-primary">View Logs on GitHub</a>
            <a href="${logsUrl}" class="btn btn-secondary">View Logs in Sentinel</a>
            <a href="${rollbackUrl}" class="btn btn-primary">Trigger Rollback</a>
          </div>

          <div class="footer">
            <p>This is an automated alert from CI-CD Sentinel.</p>
            <p>Do not reply to this email.</p>
          </div>
        </div>
      </body>
    </html>
  `;

  await sendEmailAlert(
    `🚨 Deployment Failure: ${service.name} - ${deployment.branch}`,
    htmlBody,
    to
  );
}

/** Reason and root cause as HTML. Log messages are untrusted, so escape everything. */
function rootCauseHtml(reason: string | undefined, rca: DeploymentWithRCA | null): string {
  const cause = rootCause(rca);
  const files = relatedFiles(rca);
  const action = rca && summarizeRCA(rca).suggestedAction;
  return [
    reason && `<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>`,
    cause && `<p><strong>Root cause:</strong> <code>${escapeHtml(cause)}</code></p>`,
    files.length > 0 && `<p><strong>Related files:</strong> ${files.map(escapeHtml).join(', ')}</p>`,
    action && `<p><strong>Suggested action:</strong> ${escapeHtml(action)}</p>`,
  ].filter(Boolean).join('');
}

/**
 * Send a rollback email reporting whether GitHub accepted it.
 * Convenience wrapper around sendEmailAlert.
 *
 * @param rollback The recorded rollback attempt
 * @param service The service that was rolled back
 * @param targetDeployment The deployment being rolled back to
 * @param to Recipient email (from ALERT_EMAIL env var)
 */
export async function sendRollbackEmail(
  rollback: Rollback,
  service: Service,
  targetDeployment: Deployment,
  to: string,
  rca: DeploymentWithRCA | null = null
): Promise<void> {
  const statusUrl = `${process.env.SENTINEL_BASE_URL || 'http://localhost:3000'}/deployments/${targetDeployment.id}`;

  const color = rollback.status === 'failed' ? '#dc3545' : '#28a745';

  const htmlBody = `
    <!DOCTYPE html>
    <html>
      <head>
        <style>
          body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
          .container { max-width: 600px; margin: 0 auto; padding: 20px; }
          .header { background: ${color}; color: white; padding: 20px; border-radius: 8px; margin-bottom: 20px; }
          .summary { background: #f8f9fa; padding: 15px; border-left: 4px solid ${color}; margin-bottom: 20px; }
          .actions { margin: 20px 0; }
          .btn { display: inline-block; padding: 10px 20px; margin-right: 10px; border-radius: 4px; text-decoration: none; color: white; background: ${color}; }
          .footer { font-size: 12px; color: #999; margin-top: 30px; text-align: center; }
        </style>
      </head>
      <body>
        <div class="container">
          <div class="header">
            <h1 style="margin: 0; font-size: 24px;">${rollbackTitle(rollback)}</h1>
          </div>
          
          <div class="summary">
            <h2>Rollback Summary</h2>
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 8px; font-weight: bold;">Service:</td>
                <td style="padding: 8px;">${service.name}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Environment:</td>
                <td style="padding: 8px;">${service.environment}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Target Branch:</td>
                <td style="padding: 8px;">${targetDeployment.branch}</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Target Deployment ID:</td>
                <td style="padding: 8px;">${targetDeployment.id.substring(0, 12)}...</td>
              </tr>
              <tr>
                <td style="padding: 8px; font-weight: bold;">Requested at:</td>
                <td style="padding: 8px;">${new Date(rollback.triggeredAt).toLocaleString()}</td>
              </tr>
            </table>
          </div>

          ${rootCauseHtml(rollback.reason, rca)}

          <div class="actions">
            <a href="${statusUrl}" class="btn">View Deployment Status</a>
          </div>

          <div class="footer">
            <p>This is an automated alert from CI-CD Sentinel.</p>
            <p>Do not reply to this email.</p>
          </div>
        </div>
      </body>
    </html>
  `;

  await sendEmailAlert(
    `${rollbackTitle(rollback)}: ${service.name}`,
    htmlBody,
    to
  );
}
