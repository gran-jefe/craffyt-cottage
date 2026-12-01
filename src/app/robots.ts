import type { MetadataRoute } from 'next'
import { SITE_URL } from '@/lib/site'

// /admin is deliberately not listed (it carries its own noindex) so the path is not advertised.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/checkout', '/track'] },
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
