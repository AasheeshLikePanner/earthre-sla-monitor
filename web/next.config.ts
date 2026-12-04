import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // This app is intentionally request-dynamic (SPEC §12): every page reads
  // fresh data from PostgREST. Classic dynamic rendering is a better fit than
  // the opt-in Cache Components model, so keep it off.
  cacheComponents: false,
  allowedDevOrigins: ["127.0.0.1"],
  reactCompiler: true,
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
