import type { Metadata } from 'next'

// Transactional page: useful to customers, not to search results.
export const metadata: Metadata = {
  title: 'Checkout',
  robots: { index: false, follow: true },
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
