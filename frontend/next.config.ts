import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: 'export',
  trailingSlash: true,
  // Hide the dev-only route badge: on phones it covers the Home tab.
  devIndicators: false,
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
