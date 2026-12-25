"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { getUser, logout } from "@/services/api";

const links = [
  ["/", "Services"],
  ["/deployments", "Deployments"],
  ["/services/new", "Add a service"],
];

export default function Navbar() {
  const path = usePathname();
  const router = useRouter();
  const onLogin = path === "/login";
  const [user, setUser] = useState<string | null>(null);

  useEffect(() => {
    if (!onLogin) getUser().then(({ login }) => setUser(login)).catch(() => undefined); // only a label
  }, [onLogin]);

  if (onLogin) return null;

  async function handleLogout() {
    await logout().catch(() => undefined);
    setUser(null);
    router.push("/login");
  }

  const isCurrent = (href: string) =>
    href === "/deployments"
      ? path.startsWith(href)
      : href === "/services/new"
        ? path === href || path === "/services/setup-webhook"
        : path === "/" || (path.startsWith("/services/") && !["new", "setup-webhook"].includes(path.split("/")[2]));

  return (
    <header className="topbar">
      <div>
        <Link href="/" className="brand">CI-CD Sentinel</Link>
        <nav aria-label="Main">
          {links.map(([href, label]) => (
            <Link key={href} href={href} aria-current={isCurrent(href) ? "page" : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        {user && (
          <div className="account">
            <span className="muted">{user}</span>
            <button type="button" onClick={handleLogout}>Log out</button>
          </div>
        )}
      </div>
    </header>
  );
}
