import { Metadata } from "next";

export const metadata: Metadata = { title: "Log in – CI-CD Sentinel" };

const ERRORS: Record<string, string> = {
  denied: "This GitHub account does not have access. Ask your Sentinel administrator to add it.",
  cancelled: "The login was cancelled.",
  expired: "The login took too long or was started in another browser. Try again.",
  failed: "GitHub could not confirm the login. Try again.",
  setup: "Login is not set up yet. The backend log lists the settings that are missing.",
};

type Search = Promise<Record<string, string | string[] | undefined>>;

export default async function Login({ searchParams }: { searchParams: Search }) {
  const { error, next } = await searchParams;
  const message = typeof error === "string" ? ERRORS[error] : undefined;
  const target = typeof next === "string" ? `?next=${encodeURIComponent(next)}` : "";

  return (
    <section className="panel body login">
      <h1>CI-CD Sentinel</h1>
      <p className="muted">See what broke, and roll it back.</p>
      {message && <p className="notice bad" role="alert">{message}</p>}
      {/* A plain link: this leaves the app for GitHub */}
      <a className="button primary" href={`/api/auth/login${target}`}>Log in with GitHub</a>
    </section>
  );
}
