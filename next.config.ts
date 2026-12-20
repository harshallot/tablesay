import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The stage A evaluation page (src/app/v4/eval/page.eval.tsx) is only built where NEXT_PUBLIC_TABLESAY_EVAL=1
  // (deploy previews), so production builds don't include it at all.
  pageExtensions: ["tsx", "ts", "jsx", "js", ...(process.env.NEXT_PUBLIC_TABLESAY_EVAL === "1" ? ["eval.tsx"] : [])],
};

export default nextConfig;
