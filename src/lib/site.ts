/** Canonical public origin. Set NEXT_PUBLIC_SITE_URL in production so canonical URLs, sitemap and social cards point at the live domain. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3000').replace(/\/$/, '')
export const SITE_NAME = 'Crafty Cottage'
export const SITE_DESCRIPTION =
  'Shop hand-beaded bags and accessories, made in Nigeria. Order online with bank transfer checkout or design a bespoke piece in your colours.'
