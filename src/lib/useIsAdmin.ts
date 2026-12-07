'use client'

import { useEffect, useState } from 'react'
import { onAuthStateChanged } from 'firebase/auth'
import { auth } from '@/lib/firebase'
import { checkAdminAccess } from '@/lib/storeService'

const CACHE_KEY = 'cc:isAdmin'
/** A remembered "yes" only shows the button early; the live check still decides. */
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000

function readCache(): boolean {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return false
    const { at } = JSON.parse(raw) as { at: number }
    return Date.now() - at < CACHE_TTL_MS
  } catch {
    return false
  }
}

function writeCache(isAdmin: boolean) {
  try {
    if (isAdmin) localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now() }))
    else localStorage.removeItem(CACHE_KEY)
  } catch {
    // Private mode or storage full: the button just appears after the auth check instead.
  }
}

/**
 * True when the visitor is signed in as a shop admin. Customers never sign in on the storefront,
 * so for them this stays false and nothing admin-related is shown.
 */
export function useIsAdmin(): boolean {
  const [isAdmin, setIsAdmin] = useState(false)

  useEffect(() => {
    if (!auth) return
    if (readCache()) setIsAdmin(true)
    let cancelled = false
    const unsub = onAuthStateChanged(auth, async (user) => {
      const allowed = user ? await checkAdminAccess(user) : false
      if (cancelled) return
      setIsAdmin(allowed)
      writeCache(allowed)
    })
    return () => {
      cancelled = true
      unsub()
    }
  }, [])

  return isAdmin
}
