import React, { Suspense } from 'react'
import { SiteHeader } from '@/components/SiteHeader'
import { SiteFooter } from '@/components/SiteFooter'
import { StorefrontClient } from '@/components/StorefrontClient'
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from '@/lib/site'

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'OnlineStore',
  name: SITE_NAME,
  url: SITE_URL,
  description: SITE_DESCRIPTION,
  logo: `${SITE_URL}/icons/icon-512.png`,
  image: `${SITE_URL}/images/hero-pearl-bag.jpg`,
  address: { '@type': 'PostalAddress', addressCountry: 'NG' },
  currenciesAccepted: 'NGN',
  paymentAccepted: 'Bank transfer',
}

export default function HomePage() {
  return (
    <>
      <script
        type="application/ld+json"
        // Static, server-built object; escape '<' so the payload can't close the script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <SiteHeader />
      {/* The shop reads its filters from the URL (?category=…), which needs a Suspense boundary
          for static rendering. The fallback keeps the page height steady while it resolves. */}
      <Suspense fallback={<main className="min-h-screen" />}>
        <StorefrontClient />
      </Suspense>
      <SiteFooter />
    </>
  )
}
