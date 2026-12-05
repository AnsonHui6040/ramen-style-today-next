/* global process, URL */
// Static export of the analytics dashboard. Everything runs in the browser:
// uploaded CSV files never leave the user's machine.
const basePath = process.env.ANALYTICS_BASE_PATH ?? ''

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  basePath,
  assetPrefix: basePath || undefined,
  transpilePackages: ['@ramen-style/quiz-events', '@ramen-style/classification-core'],
  outputFileTracingRoot: new URL('../..', import.meta.url).pathname,
  // Workspace packages are TypeScript ES modules that import siblings as
  // './x.js' (NodeNext style). Turbopack cannot map those to .ts sources yet,
  // so the app builds with webpack and this alias.
  webpack(config) {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      '.js': ['.ts', '.tsx', '.js'],
    }
    return config
  },
}

export default nextConfig
