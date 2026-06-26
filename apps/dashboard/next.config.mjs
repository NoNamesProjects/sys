/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone', // host-agnostic: works on cPanel/Hetzner/Docker, not Vercel-only
  reactStrictMode: true,
};
export default nextConfig;
