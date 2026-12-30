import type {NextConfig} from 'next';

const isExport = process.env.NEXT_OUTPUT === 'export';
const staticBaseUrl = process.env.NEXT_PUBLIC_STATIC_BASE_URL?.replace(/\/$/, '');
const serveChunksLocally = process.env.NEXT_ORIGIN_CHUNKS === '1';
const buildWorkers = Number(process.env.NEXT_BUILD_CPUS);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Keep exception source and stack details when scripts come from our CDN.
  crossOrigin: 'anonymous',
  ...(isExport && staticBaseUrl && !serveChunksLocally ? { assetPrefix: staticBaseUrl } : {}),
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  images: {
    ...(isExport ? { unoptimized: true } : {}),
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 31536000,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'appstatic.app.nz',
        port: '',
        pathname: '/cutedsl/**',
      },
    ],
  },
  output: isExport ? 'export' : 'standalone',
  compress: true,
  experimental: {
    optimizePackageImports: ['lucide-react', 'motion'],
    cpus: Number.isInteger(buildWorkers) && buildWorkers > 0 ? Math.min(buildWorkers, 4) : 2,
  },
  ...(isExport ? {} : {
    async rewrites() {
      return [
        // Deep links to a gallery image modal (/gallery/<slug>) render the gallery page;
        // the client then opens the matching lightbox. Production's Go server does the same.
        {
          source: '/gallery/:slug',
          destination: '/gallery',
        },
        {
          source: '/api/:path*',
          destination: 'http://localhost:8095/api/:path*',
        },
        {
          source: '/images/:path*',
          destination: 'http://localhost:8095/images/:path*',
        },
        {
          source: '/prompt/:path*',
          destination: 'http://localhost:8095/prompt/:path*',
        },
        {
          source: '/image/:path*',
          destination: 'http://localhost:8095/image/:path*',
        },
      ];
    },
    async headers() {
      return [
        {
          source: '/:all*(svg|jpg|jpeg|png|webp|avif|ico|woff2)',
          headers: [
            {
              key: 'Cache-Control',
              value: 'public, max-age=31536000, immutable',
            },
          ],
        },
        {
          source: '/_next/static/:path*',
          headers: [
            {
              key: 'Cache-Control',
              value: 'public, max-age=31536000, immutable',
            },
          ],
        },
      ];
    },
  }),
  transpilePackages: ['motion'],
  webpack: (config, {dev}) => {
    if (dev && process.env.DISABLE_HMR === 'true') {
      config.watchOptions = {
        ignored: /.*/,
      };
    }
    return config;
  },
};

export default nextConfig;
