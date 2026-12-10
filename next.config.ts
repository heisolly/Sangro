import type { NextConfig } from "next";

const supabaseUrl =
  process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const productImagePattern = supabaseUrl
  ? new URL(
      `${supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/public/product-images/**`,
    )
  : null;

const nextConfig: NextConfig = {
  /* config options here */
  images: {
    remotePatterns: productImagePattern ? [productImagePattern] : [],
  },
  experimental: {
    agentFeedback: true,
  },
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
