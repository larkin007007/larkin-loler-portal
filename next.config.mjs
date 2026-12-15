/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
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
