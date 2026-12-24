import type { NextConfig } from "next";
import path from "node:path";

const singleHost =
  process.env.SERVINEXA_PRIVATE_DEMO === "true" ||
  process.env.SERVINEXA_SINGLE_HOST === "true";
const config: NextConfig = {
  basePath: singleHost ? "/admin" : "",
  env: {
    NEXT_PUBLIC_SERVINEXA_SINGLE_HOST: String(singleHost),
    NEXT_PUBLIC_SERVINEXA_OPERATOR_BASE_PATH: singleHost ? "/admin" : "",
  },
  ...(process.env.SERVINEXA_LOCAL_NEXT_DIST
    ? { distDir: process.env.SERVINEXA_LOCAL_NEXT_DIST }
    : {}),
  output: "standalone",
  experimental: { proxyTimeout: 150_000 },
  poweredByHeader: false,
  transpilePackages: ["@servinexa/api-client", "@servinexa/contracts"],
  turbopack: { root: path.resolve(__dirname, "..") },
  outputFileTracingRoot: path.resolve(__dirname, ".."),
  async rewrites() {
    if (
      process.env.SERVINEXA_LOCAL_NEXT_DIST &&
      !/^\.next-servinexa-[a-f0-9]{32}$/.test(
        process.env.SERVINEXA_LOCAL_NEXT_DIST,
      )
    )
      throw new Error("Invalid owned local build directory");
    const base = (
      process.env.API_INTERNAL_URL || "http://127.0.0.1:8084"
    ).replace(/\/$/, "");
    const local = process.env.SERVINEXA_LOCAL_API_URL;
    if (local && !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(local))
      throw new Error("Canonical API proxy is local-only");
    const demo = process.env.SERVINEXA_PRIVATE_DEMO === "true";
    if (demo && local) throw new Error("Choose one canonical API composition");
    if (singleHost && !demo && !local)
      throw new Error(
        "Single-host routing requires an explicit canonical API composition",
      );
    return [
      ...(!singleHost
        ? [{ source: "/backend/:path*", destination: `${base}/:path*` }]
        : []),
      ...(local
        ? [{ source: "/servinexa-api/:path*", destination: `${local}/:path*` }]
        : []),
      ...(demo
        ? [
            {
              source: "/servinexa-api/:path*",
              destination: "http://api:8080/:path*",
            },
          ]
        : []),
    ];
  },
};
export default config;
