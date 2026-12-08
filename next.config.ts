import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  outputFileTracingIncludes: {
    "/api/**": ["./prompts/**/*"],
    "/resultado/**": ["./prompts/**/*"],
  },
};

export default nextConfig;
