'use client'

import React, { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertCircle, Loader2, Pencil, Plus, Tag, Trash2, X } from 'lucide-react'
import { deleteCoupon, fetchCoupons, saveCoupon } from '@/lib/storeService'
import { formatNaira } from '@/lib/defaults'
import { COUPON_CODE_PATTERN, discountLabel, isOnSale, normalizeCouponCode, salePriceRange } from '@/lib/discounts'
import { useCart } from '@/context/CartContext'
import { useDialogFocus } from '@/lib/useDialogFocus'
import { sectionHref } from '@/components/admin/AdminSidebar'
import type { Coupon, Discount, Order, Product } from '@/types/store'

interface Props {
  products: Product[]
  orders: Order[]
}

interface CouponForm {
  /** Set when editing: the code can't change, since it's the record's id. */
  existing?: Coupon
  code: string
  type: Discount['type']
  value: string
  minSubtotal: string
  /** yyyy-mm-dd, last day the code works (Nigeria time). Blank = no end date. */
  endsOn: string
  active: boolean
}

const EMPTY_FORM: CouponForm = { code: '', type: 'percent', value: '', minSubtotal: '', endsOn: '', active: true }

/** End of that day in Lagos (UTC+1), so a code "until 31 Dec" still works all of 31 Dec. */
function endOfDayLagos(ymd: string): number {
  return new Date(`${ymd}T23:59:59.999+01:00`).getTime()
}

function toYmdLagos(ms: number): string {
  return new Date(ms + 60 * 60 * 1000).toISOString().slice(0, 10)
}

function couponStatus(c: Coupon, now: number): { label: string; tone: string } {
  if (!c.active) return { label: 'Off', tone: 'bg-neutral-200 text-neutral-800' }
  if (c.endsAt && now > c.endsAt) return { label: 'Expired', tone: 'bg-amber-100 text-amber-900' }
  return { label: 'Live', tone: 'bg-[#E3F0EE] text-[#0B3D3A]' }
}

export function AdminDiscounts({ products, orders }: Props) {
  const { showToast } = useCart()
  const [coupons, setCoupons] = useState<Coupon[]>([])
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [form, setForm] = useState<CouponForm | null>(null)
  const [errors, setErrors] = useState<Partial<Record<'code' | 'value' | 'minSubtotal' | 'submit', string>>>({})
  const [saving, setSaving] = useState(false)
  const [busyCode, setBusyCode] = useState<string | null>(null)
  const panelRef = useDialogFocus<HTMLDivElement>(Boolean(form))
  const [now] = useState(() => Date.now())

  const load = useCallback(async () => {
    setLoading(true)
    setLoadFailed(false)
    try {
      setCoupons(await fetchCoupons())
    } catch (err) {
      console.error(err)
      setLoadFailed(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!form) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) setForm(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [form, saving])

  // How often each code has been used on orders that weren't cancelled.
  const uses = new Map<string, number>()
  for (const o of orders) {
    if (o.couponCode && o.status !== 'cancelled') uses.set(o.couponCode, (uses.get(o.couponCode) ?? 0) + 1)
  }
  const onSale = products.filter((p) => isOnSale(p))

  function openNew() {
    setErrors({})
    setForm({ ...EMPTY_FORM })
  }

  function openEdit(c: Coupon) {
    setErrors({})
    setForm({
      existing: c,
      code: c.code,
      type: c.type,
      value: String(c.value),
      minSubtotal: c.minSubtotal > 0 ? String(c.minSubtotal) : '',
      endsOn: c.endsAt ? toYmdLagos(c.endsAt) : '',
      active: c.active,
    })
  }

  function validate(f: CouponForm) {
    const next: typeof errors = {}
    const code = normalizeCouponCode(f.code)
    if (!COUPON_CODE_PATTERN.test(code)) {
      next.code = 'Use 3 to 24 letters or numbers (dashes and underscores are fine), e.g. OWAMBE10.'
    } else if (!f.existing && coupons.some((c) => c.code === code)) {
      next.code = `${code} already exists. Edit it instead, or choose another code.`
    }
    const value = Number(f.value)
    if (!(value > 0)) next.value = f.type === 'percent' ? 'Enter a percentage above 0.' : 'Enter an amount above ₦0.'
    else if (f.type === 'percent' && value >= 100) next.value = 'A percentage must be below 100.'
    if (f.minSubtotal.trim() && !(Number(f.minSubtotal) >= 0)) next.minSubtotal = 'Enter ₦0 or more, or leave blank.'
    return next
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (!form) return
    const problems = validate(form)
    setErrors(problems)
    const first = (['code', 'value', 'minSubtotal'] as const).find((k) => problems[k])
    if (first) {
      document.getElementById(`coupon-${first}`)?.focus()
      return
    }
    setSaving(true)
    try {
      const saved = await saveCoupon({
        code: form.code,
        type: form.type,
        value: Number(form.value),
        minSubtotal: Number(form.minSubtotal) || 0,
        endsAt: form.endsOn ? endOfDayLagos(form.endsOn) : undefined,
        active: form.active,
        createdAt: form.existing?.createdAt,
      })
      await load()
      setForm(null)
      showToast(`Code ${saved.code} saved.`)
    } catch (err) {
      console.error(err)
      setErrors({ submit: 'Could not save this code. Check your connection and admin access, then try again.' })
    } finally {
      setSaving(false)
    }
  }

  async function toggleActive(c: Coupon) {
    setBusyCode(c.code)
    try {
      await saveCoupon({ ...c, active: !c.active })
      await load()
      showToast(`${c.code} is now ${c.active ? 'off' : 'live'}.`)
    } catch {
      showToast('Could not update this code. Try again.', 'error')
    } finally {
      setBusyCode(null)
    }
  }

  async function handleDelete(c: Coupon) {
    if (!window.confirm(`Delete ${c.code}? Customers won't be able to use it. Past orders keep their discount.`)) return
    setBusyCode(c.code)
    try {
      await deleteCoupon(c.code)
      await load()
      showToast(`${c.code} deleted.`)
    } catch {
      showToast('Could not delete this code. Try again.', 'error')
    } finally {
      setBusyCode(null)
    }
  }

  const inputCls = (bad?: string) =>
    `w-full min-h-[44px] px-3 rounded-xl border bg-[#FAF8F4] text-sm ${bad ? 'border-[#B42318]' : 'border-[#E2DACA]'}`
  const fieldError = (id: string, msg?: string) =>
    msg ? (
      <p id={`${id}-error`} className="mt-1 flex items-start gap-1.5 text-xs text-[#B42318]">
        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden="true" />
        {msg}
      </p>
    ) : null

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-serif-display text-2xl font-bold text-[#0F1F1D]">Discounts</h2>
          <p className="text-xs text-[#3F4F4C] leading-relaxed">
            Discount codes customers type at checkout. To put a single piece on sale, edit it in Inventory.
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="min-h-[44px] px-4 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-xs font-bold inline-flex items-center gap-1.5 focus-visible:ring-2 focus-visible:ring-[#0B3D3A] focus-visible:ring-offset-2 outline-none"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          New discount code
        </button>
      </div>

      <section aria-labelledby="codes-heading" className="space-y-3">
        <h3 id="codes-heading" className="text-sm font-bold text-[#0F1F1D]">
          Discount codes
        </h3>
        {loading ? (
          <div className="py-10 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-[#0B3D3A]" aria-label="Loading discount codes" />
          </div>
        ) : loadFailed ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-red-50 border border-red-200 text-sm text-[#7A1B14]">
            <span>Couldn&apos;t load your discount codes. Check your connection.</span>
            <button type="button" onClick={load} className="min-h-[44px] px-4 rounded-xl bg-[#B42318] text-white text-xs font-bold">
              Try again
            </button>
          </div>
        ) : coupons.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#E2DACA] p-10 text-center space-y-2">
            <Tag className="w-8 h-8 text-[#3F4F4C] mx-auto opacity-60" aria-hidden="true" />
            <p className="font-serif-display text-lg font-bold text-[#0F1F1D]">No discount codes yet</p>
            <p className="text-sm text-[#3F4F4C] leading-relaxed max-w-md mx-auto">
              Create a code like OWAMBE10 to share on Instagram or WhatsApp. Customers enter it at checkout.
            </p>
            <button
              type="button"
              onClick={openNew}
              className="mt-2 min-h-[44px] px-4 rounded-xl border border-[#0B3D3A] text-[#0B3D3A] hover:bg-[#E3F0EE] text-xs font-bold"
            >
              Create your first code
            </button>
          </div>
        ) : (
          <ul className="bg-white rounded-2xl border border-[#E2DACA] divide-y divide-[#F4EFE6]">
            {coupons.map((c) => {
              const st = couponStatus(c, now)
              const used = uses.get(c.code) ?? 0
              return (
                <li key={c.code} className="p-4 flex flex-wrap items-center gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-bold text-[#0F1F1D]">{c.code}</span>
                      <span className={`text-xs font-bold px-2 py-0.5 rounded-md ${st.tone}`}>{st.label}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-[#3F4F4C]">
                      {discountLabel(c, formatNaira)}
                      {c.minSubtotal > 0 ? ` · on items over ${formatNaira(c.minSubtotal)}` : ''}
                      {c.endsAt ? ` · until ${new Date(c.endsAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' })}` : ''}
                      {` · used ${used} ${used === 1 ? 'time' : 'times'}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleActive(c)}
                      disabled={busyCode === c.code}
                      className="min-h-[44px] px-3 rounded-xl border border-[#E2DACA] text-xs font-semibold hover:bg-[#FAF8F4] disabled:opacity-60 inline-flex items-center gap-1.5"
                    >
                      {busyCode === c.code && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                      {c.active ? 'Turn off' : 'Turn on'}
                    </button>
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      aria-label={`Edit ${c.code}`}
                      className="min-w-[44px] min-h-[44px] rounded-xl border border-[#E2DACA] hover:bg-[#FAF8F4] grid place-items-center"
                    >
                      <Pencil className="w-4 h-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(c)}
                      disabled={busyCode === c.code}
                      aria-label={`Delete ${c.code}`}
                      className="min-w-[44px] min-h-[44px] rounded-xl border border-[#E2DACA] hover:bg-red-50 text-[#B42318] grid place-items-center disabled:opacity-60"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="sale-heading" className="space-y-3">
        <h3 id="sale-heading" className="text-sm font-bold text-[#0F1F1D]">
          Pieces on sale
        </h3>
        {onSale.length === 0 ? (
          <p className="text-sm text-[#3F4F4C] leading-relaxed">
            Nothing is on sale right now. Open a piece in{' '}
            <Link href={sectionHref('inventory')} scroll={false} className="font-semibold text-[#0B3D3A] underline underline-offset-2">
              Inventory
            </Link>{' '}
            and set a sale price to show it crossed out in the shop.
          </p>
        ) : (
          <ul className="bg-white rounded-2xl border border-[#E2DACA] divide-y divide-[#F4EFE6]">
            {onSale.map((p) => {
              const r = salePriceRange(p)
              return (
                <li key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-[#0F1F1D]">{p.name}</span>
                  <span className="text-xs text-[#3F4F4C] tabular-nums">
                    {p.discount && discountLabel(p.discount, formatNaira)} · <s>{formatNaira(r.listMin)}</s>{' '}
                    <strong className="text-[#B42318]">{formatNaira(r.min)}</strong>
                    {r.min !== r.max ? ' and up' : ''}
                    {!p.active ? ' · hidden from shop' : ''}
                  </span>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {form && (
        <div
          className="fixed inset-0 z-50 bg-[#04201F]/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="coupon-dialog-title"
          onClick={() => !saving && setForm(null)}
        >
          <div
            ref={panelRef}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl border border-[#E2DACA] max-w-md w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#E2DACA] pb-3 mb-4">
              <h3 id="coupon-dialog-title" className="font-serif-display text-xl font-bold text-[#0F1F1D]">
                {form.existing ? `Edit ${form.existing.code}` : 'New discount code'}
              </h3>
              <button
                type="button"
                onClick={() => setForm(null)}
                disabled={saving}
                aria-label="Close"
                className="min-w-[44px] min-h-[44px] rounded-xl border border-[#E2DACA] grid place-items-center"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSave} noValidate className="space-y-4">
              <div>
                <label htmlFor="coupon-code" className="block text-xs font-bold mb-1">
                  Code *
                </label>
                <input
                  id="coupon-code"
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={24}
                  disabled={Boolean(form.existing)}
                  value={form.code}
                  onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                  aria-invalid={Boolean(errors.code)}
                  aria-describedby={errors.code ? 'coupon-code-error' : 'coupon-code-hint'}
                  placeholder="OWAMBE10"
                  className={`${inputCls(errors.code)} font-mono uppercase disabled:opacity-60`}
                />
                {errors.code ? (
                  fieldError('coupon-code', errors.code)
                ) : (
                  <p id="coupon-code-hint" className="mt-1 text-xs text-[#3F4F4C]">
                    {form.existing ? 'A code can’t be renamed. Create a new one instead.' : 'What customers type at checkout.'}
                  </p>
                )}
              </div>

              <fieldset>
                <legend className="block text-xs font-bold mb-1">Discount type *</legend>
                <div className="grid grid-cols-2 gap-2">
                  {(['percent', 'amount'] as const).map((t) => (
                    <label
                      key={t}
                      className={`min-h-[44px] px-3 rounded-xl border text-sm font-semibold flex items-center gap-2 cursor-pointer ${
                        form.type === t ? 'border-[#0B3D3A] bg-[#E3F0EE] text-[#0B3D3A]' : 'border-[#E2DACA] bg-[#FAF8F4]'
                      }`}
                    >
                      <input
                        type="radio"
                        name="coupon-type"
                        value={t}
                        checked={form.type === t}
                        onChange={() => setForm({ ...form, type: t })}
                        className="accent-[#0B3D3A]"
                      />
                      {t === 'percent' ? 'Percentage (%)' : 'Amount (₦)'}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="coupon-value" className="block text-xs font-bold mb-1">
                    {form.type === 'percent' ? 'Percent off *' : 'Naira off *'}
                  </label>
                  <input
                    id="coupon-value"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={form.type === 'percent' ? 99 : undefined}
                    value={form.value}
                    onChange={(e) => setForm({ ...form, value: e.target.value })}
                    aria-invalid={Boolean(errors.value)}
                    aria-describedby={errors.value ? 'coupon-value-error' : undefined}
                    placeholder={form.type === 'percent' ? '10' : '5000'}
                    className={`${inputCls(errors.value)} tabular-nums`}
                  />
                  {fieldError('coupon-value', errors.value)}
                </div>
                <div>
                  <label htmlFor="coupon-minSubtotal" className="block text-xs font-bold mb-1">
                    Minimum spend (₦)
                  </label>
                  <input
                    id="coupon-minSubtotal"
                    type="number"
                    inputMode="numeric"
                    min="0"
                    value={form.minSubtotal}
                    onChange={(e) => setForm({ ...form, minSubtotal: e.target.value })}
                    aria-invalid={Boolean(errors.minSubtotal)}
                    aria-describedby={errors.minSubtotal ? 'coupon-minSubtotal-error' : undefined}
                    placeholder="None"
                    className={`${inputCls(errors.minSubtotal)} tabular-nums`}
                  />
                  {fieldError('coupon-minSubtotal', errors.minSubtotal)}
                </div>
              </div>

              <div>
                <label htmlFor="coupon-ends" className="block text-xs font-bold mb-1">
                  Last day it works
                </label>
                <input
                  id="coupon-ends"
                  type="date"
                  value={form.endsOn}
                  onChange={(e) => setForm({ ...form, endsOn: e.target.value })}
                  aria-describedby="coupon-ends-hint"
                  className={inputCls()}
                />
                <p id="coupon-ends-hint" className="mt-1 text-xs text-[#3F4F4C]">
                  Leave blank to keep the code running until you turn it off.
                </p>
              </div>

              <label className="flex items-center gap-2.5 text-sm font-semibold text-[#0F1F1D] cursor-pointer min-h-[44px]">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="w-4 h-4 accent-[#0B3D3A]"
                />
                Live: customers can use this code
              </label>

              {errors.submit && (
                <p role="alert" className="text-xs text-[#B42318] bg-red-50 border border-red-200 p-3 rounded-xl">
                  {errors.submit}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setForm(null)}
                  disabled={saving}
                  className="min-h-[44px] px-4 rounded-xl border border-[#E2DACA] text-xs font-bold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[44px] px-5 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-xs font-bold inline-flex items-center gap-2 disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />}
                  {saving ? 'Saving...' : form.existing ? 'Save changes' : 'Create code'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
