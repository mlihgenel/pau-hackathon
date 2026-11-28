import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sunucu dağıtımı için tek başına çalışan paket (deploy/dagit.sh NEXT_OUTPUT=standalone ile build alır).
  // Lokal geliştirmede ve `next start`ta etkisizdir.
  output: process.env.NEXT_OUTPUT === "standalone" ? "standalone" : undefined,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
