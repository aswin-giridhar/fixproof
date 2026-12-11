import type { NextConfig } from "next";

const config: NextConfig = {
  // The shared config package ships TypeScript source.
  transpilePackages: ["@aevum-kit/aevum"],
  // Verifier runs axe-core inside jsdom on the server: keep them unbundled and ship axe's source file.
  serverExternalPackages: ["jsdom", "axe-core"],
  outputFileTracingIncludes: {
    "/api/**": ["./node_modules/axe-core/axe.min.js", "./public/fixtures/**"],
  },
  async redirects() {
    return [
      { source: "/deck", destination: "/deck/index.html", permanent: false },
      { source: "/deck/", destination: "/deck/index.html", permanent: false },
    ];
  },
};

export default config;
