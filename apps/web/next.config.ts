import type { NextConfig } from "next";

const config: NextConfig = {
  // packages/ui ships TypeScript source, not a build step. Next compiles it.
  transpilePackages: ["@orbit/ui", "@orbit/backend"],
  // Next lists shiki in serverExternalPackages by default, which assumes it can
  // be resolved from the app directory. pnpm's isolated store means it cannot,
  // and every route importing @orbit/ui then fails to compile. Bundling it is
  // correct anyway: CodeBlock is client-only.
  serverExternalPackages: [],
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
