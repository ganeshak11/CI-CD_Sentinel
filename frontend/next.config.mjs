// Read at build time. The browser only ever talks to the dashboard's own
// address, so the login cookie never has to cross sites.
const backend = process.env.BACKEND_URL ?? "http://localhost:3001";

/** @type {import("next").NextConfig} */
const config = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backend}/api/:path*` }];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Nobody may frame the page and trick someone into pressing "Roll back"
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default config;
