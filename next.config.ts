import type { NextConfig } from "next";

const v4 = process.env.NEXT_PUBLIC_TABLESAY_V4 === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Compile the same Stage B deadline into the browser and the route.
  env: { TABLESAY_STAGE_B_MS: process.env.TABLESAY_STAGE_B_MS },
  // The stage A evaluation page (src/app/v4/eval/page.eval.tsx) is only built where NEXT_PUBLIC_TABLESAY_EVAL=1
  // (deploy previews), so production builds don't include it at all.
  // The V4 shell (src/app/v4/page.v4.tsx) is built only where NEXT_PUBLIC_TABLESAY_V4=1, and then serves "/".
  // With the flag off, neither the page nor the rewrite exists, so the app is unchanged.
  pageExtensions: ["tsx", "ts", "jsx", "js", ...(process.env.NEXT_PUBLIC_TABLESAY_EVAL === "1" ? ["eval.tsx"] : []), ...(v4 ? ["v4.tsx"] : [])],
  ...(v4 ? { rewrites: async () => ({ beforeFiles: [{ source: "/", destination: "/v4" }], afterFiles: [], fallback: [] }) } : {}),
};

export default nextConfig;
