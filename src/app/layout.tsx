import type { Metadata, Viewport } from 'next'
import { Playfair_Display, Plus_Jakarta_Sans } from 'next/font/google'
import { CartProvider } from '@/context/CartContext'
import { CartDrawer } from '@/components/CartDrawer'
import { ServiceWorkerRegistrar } from '@/components/ServiceWorkerRegistrar'
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from '@/lib/site'
import './globals.css'

const playfair = Playfair_Display({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-serif',
})

const jakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  // 300 is the light "CRAFTY" in the logo.
  weight: ['300', '400', '500', '600', '700', '800'],
  variable: '--font-sans',
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'Crafty Cottage | Hand-Beaded Bags & Accessories',
    template: '%s | Crafty Cottage',
  },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  keywords: [
    'hand-beaded bags',
    'beaded bags Nigeria',
    'handmade bags Lagos',
    'Prima collection',
    'bespoke beaded bag',
    'Nigerian accessories',
  ],
  authors: [{ name: SITE_NAME }],
  creator: SITE_NAME,
  category: 'shopping',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'en_NG',
    url: '/',
    title: 'Crafty Cottage | Hand-Beaded Bags & Accessories',
    description: SITE_DESCRIPTION,
    images: [{ url: '/images/hero-pearl-bag.jpg', width: 1600, height: 1333, alt: 'Hand-beaded pearl bag by Crafty Cottage' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Crafty Cottage | Hand-Beaded Bags & Accessories',
    description: SITE_DESCRIPTION,
    images: ['/images/hero-pearl-bag.jpg'],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 },
  },
  // iPhone "Add to Home Screen": opens full-screen with the brand name and icon.
  appleWebApp: { capable: true, title: SITE_NAME, statusBarStyle: 'default' },
  icons: { apple: '/icons/apple-touch-icon.png' },
  formatDetection: { telephone: false },
}

export const viewport: Viewport = {
  themeColor: '#0B3D3A',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className={`${playfair.variable} ${jakarta.variable}`}>
      <body className="antialiased min-h-screen flex flex-col">
        <CartProvider>
          <div className="flex-1 flex flex-col">{children}</div>
          <CartDrawer />
          <ServiceWorkerRegistrar />
        </CartProvider>
      </body>
    </html>
  )
}
