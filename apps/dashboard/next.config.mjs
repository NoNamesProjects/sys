import path from 'node:path';

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone', // host-agnostic: works on cPanel/Hetzner/Docker, not Vercel-only
  // In a pnpm monorepo the standalone tracer must root at the repo so hoisted workspace deps
  // (e.g. @rigo/core) are bundled into .next/standalone (deploy/Dockerfile.dashboard).
  outputFileTracingRoot: path.join(import.meta.dirname, '../../'),
  reactStrictMode: true,
};
export default nextConfig;
