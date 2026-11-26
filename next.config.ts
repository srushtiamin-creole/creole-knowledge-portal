import type {NextConfig} from 'next';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH ?? '';

const nextConfig: NextConfig = {
  basePath,
  assetPrefix: basePath || undefined,
  reactStrictMode: true,
  // Follow-up: 24 react-hooks errors in interview/Zoho UI. Do not rewrite those
  // modules here. `npm run lint` still fails honestly; turn this off after they are fixed.
  eslint: {
    ignoreDuringBuilds: true,
  },
  // Was silenced in 3c86dac to avoid Docker CI OOM. Typecheck is on again; if OOM
  // returns, run `tsc --noEmit` as a separate job with more memory instead of ignoring.
  typescript: {
    ignoreBuildErrors: false,
  },
  // Allow access to remote image placeholder.
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**', // This allows any path under the hostname
      },
    ],
  },
  output: 'standalone',
  transpilePackages: ['motion', 'lucide-react'],
  outputFileTracingRoot: process.cwd(),
  async redirects() {
    return [
      {
        source: '/dashboard/zoho',
        destination: '/dashboard/zoho-evaluation',
        permanent: false,
      },
      {
        source: '/admin/zoho',
        destination: '/admin/dashboard?tab=zoho',
        permanent: false,
      },
      {
        source: '/admin/zoho-evaluation',
        destination: '/admin/dashboard?tab=zoho',
        permanent: false,
      },
      {
        source: '/admin/ai-interview',
        destination: '/admin/dashboard?tab=ai-interviews',
        permanent: false,
      },
      {
        source: '/admin/ai-interviews',
        destination: '/admin/dashboard?tab=ai-interviews',
        permanent: false,
      },
      {
        source: '/admin/users',
        destination: '/admin/dashboard?tab=users',
        permanent: false,
      },
      {
        source: '/admin/submissions',
        destination: '/admin/dashboard?tab=submissions',
        permanent: false,
      },
      {
        source: '/admin/sources',
        destination: '/admin/dashboard?tab=sources',
        permanent: false,
      },
    ];
  },
  webpack: (config, {dev, isServer}) => {
    if (!isServer) {
      config.resolve = {
        ...config.resolve,
        fallback: {
          ...config.resolve?.fallback,
          fs: false,
          net: false,
          tls: false,
          child_process: false,
        },
      };
    }
    // HMR is disabled in AI Studio via DISABLE_HMR env var.
    // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
    if (dev && process.env.DISABLE_HMR === 'true') {
      config.watchOptions = {
        ignored: /.*/,
      };
    }
    return config;
  },
};

export default nextConfig;
