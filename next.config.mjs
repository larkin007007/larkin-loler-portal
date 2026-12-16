/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  experimental: {
    // A photograph rides along in the same server action as the asset, and the
    // default 1 MB body limit is smaller than a phone photo before the browser
    // pipeline has resized it. photo.client.ts downscales to 2000px (roughly
    // 300 KB), and src/lib/photo-store.ts refuses anything over 8 MB, so this
    // ceiling is the outer gate rather than the control.
    serverActions: { bodySizeLimit: '12mb' },
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(self), geolocation=(self)' },
        ],
      },
      {
        // The deployment SQL is served from public/sql/ so it can be pasted into
        // Supabase's SQL Editor without a git clone. text/plain makes the browser
        // display it inline (Ctrl+A, Ctrl+C) instead of treating it as an opaque
        // download. charset matters: the files contain em-dashes and arrows in
        // their comments.
        source: '/sql/:file*.sql',
        headers: [
          { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
          { key: 'Content-Disposition', value: 'inline' },
        ],
      },
    ];
  },
};
export default nextConfig;
