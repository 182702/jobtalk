import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Settings form uploads a logo of up to 1 MB alongside the other fields.
    serverActions: { bodySizeLimit: "2mb" },
  },
  async headers() {
    return [
      {
        // The service worker must always be re-checked so updates reach phones quickly.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
