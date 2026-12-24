"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  ["/", "Services"],
  ["/deployments", "Deployments"],
  ["/services/new", "Add a service"],
];

export default function Navbar() {
  const path = usePathname();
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
      </div>
    </header>
  );
}
