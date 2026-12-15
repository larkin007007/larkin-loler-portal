import type { MetadataRoute } from 'next';

/**
 * Spec Ch.8: "No indexing. noindex, nofollow plus a robots.txt exclusion.
 * Public does not mean discoverable by search engines."
 *
 * The /a/ prefix is the public asset page. It is deliberately unlinkable —
 * nothing on the site links to it, and it must never appear in an index. The
 * per-page `noindex, nofollow` meta tag is the belt; this is the braces.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/a/', '/app/', '/portal/', '/sql/'],
    },
  };
}
