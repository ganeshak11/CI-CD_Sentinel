import Link from "next/link";

export default function SetupWebhook() {
  return (
    <>
      <div className="head">
        <div>
          <h1>Connect GitHub</h1>
          <p>Health checks have started. Deployments appear once GitHub can reach Sentinel.</p>
        </div>
        <Link className="button" href="/">Done</Link>
      </div>

      <section className="panel body">
        <ol className="steps">
          <li>In the repository on GitHub, open <strong>Settings, Webhooks, Add webhook</strong>.</li>
          <li>
            Payload URL: <code>http://your-sentinel-host:3001/webhooks/github</code>
            <p className="muted small">This is the backend, on port 3001. GitHub must be able to reach it, so localhost only works through a tunnel.</p>
          </li>
          <li>Content type: <code>application/json</code></li>
          <li>
            Secret: the value of <code>GITHUB_WEBHOOK_SECRET</code> in <code>backend/.env</code>
            <p className="muted small">It is not shown here, because anyone who can open this page could then fake deployments.</p>
          </li>
          <li>Choose individual events, then select only <strong>Workflow runs</strong>.</li>
        </ol>
      </section>
    </>
  );
}
