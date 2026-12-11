import type { NextConfig } from 'next';

// Next.js configuration: output: 'standalone' on Linux/Docker (Windows lacks unprivileged symlinks for standalone trace)
const nextConfig: NextConfig = {
  transpilePackages: ['@repo/shared'],
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias ?? {}),
      '.js': ['.ts', '.tsx', '.js'],
    };
    return config;
  },
  ...(process.platform !== 'win32' ? { output: 'standalone' as const } : {}),
};

export default nextConfig;
