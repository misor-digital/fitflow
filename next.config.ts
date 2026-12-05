import type { NextConfig } from "next";
import { networkInterfaces } from "node:os";

// Auto-detect this machine's LAN IPv4 addresses so dev access over the
// network keeps working when DHCP changes the IP. Falls back to nothing.
function localNetworkOrigins(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((net) => net && !net.internal && net.family === 'IPv4')
    .map((net) => net!.address);
}

const nextConfig: NextConfig = {
  // The end-to-end tests run their own dev server next to a normal one, so
  // it needs its own build folder (see playwright.config.ts).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  reactCompiler: true,
  allowedDevOrigins: [...localNetworkOrigins(), '*.localhost'],
  experimental: {
    authInterrupts: true,
  },
  images: {
    // The end-to-end tests serve images as plain files. In dev mode, an image
    // request that is cancelled just after it starts (a test navigating away)
    // makes the optimizer stop answering for that image until the server
    // restarts, and every later page that shows it never finishes loading.
    unoptimized: process.env.E2E_UNOPTIMIZED_IMAGES === '1',
    qualities: [75, 100],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**.supabase.co',
        pathname: '/storage/v1/object/public/**',
      },
    ],
  },
  env: {
    npm_package_version: process.env.npm_package_version ?? '0.0.0',
  },
};

export default nextConfig;
