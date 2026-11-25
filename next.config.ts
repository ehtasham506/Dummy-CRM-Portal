import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" }, // no clickjacking of the login / CRM pages
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  // Pin the workspace root to this project (a parent folder also has a lockfile).
  outputFileTracingRoot: process.cwd(),
  poweredByHeader: false,
  experimental: {
    // Admin backup imports (Settings) send up to 4 MB of JSON to a server action.
    // The import action re-validates size and content; this only raises the transport cap.
    serverActions: { bodySizeLimit: "4mb" },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
