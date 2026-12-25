// Tests must never use real credentials. dotenv does not override variables
// that are already set, so blanking them here beats a developer's .env file.
for (const name of ['SLACK_WEBHOOK_URL', 'SMTP_HOST', 'SMTP_USER', 'SMTP_PASS', 'SMTP_PASSWORD', 'ALERT_EMAIL', 'GITHUB_TOKEN']) {
  process.env[name] = '';
}
