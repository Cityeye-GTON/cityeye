/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  experimental: {
    // Opt these Node-only modules out of the server component bundler so
    // they load via require() at runtime instead of getting webpack'd.
    serverComponentsExternalPackages: [
      'langfuse',
      '@anthropic-ai/sdk',
      'pdfmake',
      '@sentry/nextjs',
    ],
    // Enables the instrumentation.js hook for Sentry / OTel bootstrap.
    instrumentationHook: true,
  },
};

export default nextConfig;
