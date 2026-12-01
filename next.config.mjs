/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    agentUpgrade: 'security',
  },
  // Opt these Node-only modules out of the server component bundler so
  // they load via require() at runtime instead of getting webpack'd.
  serverExternalPackages: ['langfuse', '@anthropic-ai/sdk', 'pdfmake', '@sentry/nextjs'],
};

export default nextConfig;
