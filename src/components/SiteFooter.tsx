import React from 'react'
import Link from 'next/link'
import { BrandLogo } from '@/components/BrandLogo'
import { InstallAppButton } from '@/components/InstallAppButton'

export function SiteFooter() {
  return (
    <footer className="bg-[#04201F] text-[#CFC6B2] py-12 sm:py-14">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-end justify-between gap-8">
        <div className="flex flex-col items-start gap-4">
          <BrandLogo className="text-2xl text-white" />
          <p className="text-sm leading-relaxed">Hand-beaded bags and accessories, made in Nigeria.</p>
        </div>

        <nav aria-label="Footer navigation" className="flex flex-wrap gap-x-6 text-sm font-medium">
          <Link href="/#shop" className="min-h-[44px] flex items-center hover:text-white transition-colors duration-150">
            Shop
          </Link>
          <Link href="/#custom" className="min-h-[44px] flex items-center hover:text-white transition-colors duration-150">
            Custom order
          </Link>
          <Link href="/track" className="min-h-[44px] flex items-center hover:text-white transition-colors duration-150">
            Track order
          </Link>
        </nav>
      </div>
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="mt-8 pt-6 border-t border-[#1F5550] flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <p className="text-xs text-[#CFC6B2]/80">© 2026 Crafty Cottage. All rights reserved.</p>
          <div className="flex flex-wrap items-center gap-x-5">
            <InstallAppButton />
            {/* Owners sign in here; in the installed app there's no address bar to type /admin. */}
            <Link href="/admin" className="min-h-[44px] flex items-center text-xs text-[#CFC6B2] hover:text-white underline-offset-4 hover:underline transition-colors duration-150">
              Shop admin
            </Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
