import type { NextConfig } from "next";

const config: NextConfig = {
  // packages/ui ships TypeScript source, not a build step. Next compiles it.
  transpilePackages: ["@orbit/ui", "@orbit/backend"],
  eslint: { ignoreDuringBuilds: true },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default config;
