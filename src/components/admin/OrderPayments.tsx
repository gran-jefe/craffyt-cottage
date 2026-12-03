'use client'

import React, { useState } from 'react'
import { Loader2, Plus } from 'lucide-react'
import { OverpaymentError, addOrderPayment } from '@/lib/storeService'
import { formatNaira } from '@/lib/defaults'
import { amountPaid, balanceDue, sortedPayments } from '@/lib/payments'
import { useCart } from '@/context/CartContext'
import type { Order, PaymentMethod } from '@/types/store'

const METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  pos: 'POS / Card',
  bank_transfer: 'Bank transfer',
  other: 'Other',
}

function todayDateInput(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

interface Props {
  order: Order
  onRefresh: () => Promise<void>
}

/**
 * Paid-so-far, balance and payment history for an order paid in parts, plus a form to log the
 * next instalment. Renders nothing for orders settled in one go.
 */
export function OrderPayments({ order, onRefresh }: Props) {
  const { showToast } = useCart()
  const [formOpen, setFormOpen] = useState(false)
  const [amount, setAmount] = useState('')
  const [method, setMethod] = useState<PaymentMethod>(order.paymentMethod ?? 'cash')
  const [date, setDate] = useState(todayDateInput())
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  if (!Array.isArray(order.payments)) return null

  const paid = amountPaid(order)
  const balance = balanceDue(order)
  const history = sortedPayments(order)
  const settled = balance === 0
  const cancelled = order.status === 'cancelled'
  const pct = order.total > 0 ? Math.min(100, Math.round((paid / order.total) * 100)) : 100
  const ids = { amount: `pay-amount-${order.id}`, err: `pay-err-${order.id}`, method: `pay-method-${order.id}`, date: `pay-date-${order.id}`, note: `pay-note-${order.id}` }

  const value = Math.round(Number(amount) || 0)
  const problem =
    amount.trim() === ''
      ? ''
      : !(value > 0)
      ? 'Enter an amount greater than ₦0.'
      : value > balance
      ? `That is more than the ${formatNaira(balance)} balance left.`
      : ''

  function openForm() {
    setAmount('')
    setMethod(order.paymentMethod ?? 'cash')
    setDate(todayDateInput())
    setNote('')
    setError('')
    setFormOpen(true)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (saving) return
    if (!(value > 0) || problem) {
      setError(problem || 'Enter how much was paid.')
      document.getElementById(ids.amount)?.focus()
      return
    }
    setSaving(true)
    setError('')
    try {
      const today = todayDateInput()
      const paidAt = date && date !== today ? `${date}T12:00:00.000Z` : new Date().toISOString()
      await addOrderPayment(order, { amount: value, method, paidAt, note: note.trim() })
      await onRefresh()
      setFormOpen(false)
      const left = balance - value
      showToast(
        left === 0
          ? `${order.orderCode} is now fully paid.`
          : `${formatNaira(value)} recorded for ${order.orderCode}. ${formatNaira(left)} left to pay.`
      )
    } catch (err) {
      setError(
        err instanceof OverpaymentError
          ? `Someone already recorded a payment. Only ${formatNaira(err.balance)} is left to pay.`
          : 'Could not record the payment. Check your connection and try again.'
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <section
      aria-label={`Payments for ${order.orderCode}`}
      className="rounded-xl border border-[#E2DACA] p-3 space-y-3"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <dl className="flex flex-wrap gap-x-6 gap-y-1 text-xs">
          <div>
            <dt className="text-[#3F4F4C]">Paid so far</dt>
            <dd className="text-sm font-bold text-[#0F1F1D] tabular-nums">{formatNaira(paid)}</dd>
          </div>
          <div>
            <dt className="text-[#3F4F4C]">Balance left</dt>
            <dd className={`text-sm font-bold tabular-nums ${settled ? 'text-[#0B3D3A]' : 'text-[#9A3412]'}`}>
              {settled ? 'Fully paid' : formatNaira(balance)}
            </dd>
          </div>
        </dl>
        {!settled && !cancelled && !formOpen && (
          <button
            type="button"
            onClick={openForm}
            className="min-h-[44px] px-3.5 rounded-xl border border-[#0B3D3A]/40 bg-white hover:bg-[#E3F0EE] text-xs font-bold text-[#0B3D3A] inline-flex items-center gap-1.5 transition-colors focus-visible:ring-2 focus-visible:ring-[#0B3D3A] outline-none"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Record payment
          </button>
        )}
      </div>

      <div
        className="h-1.5 rounded-full bg-[#F4EFE6] overflow-hidden"
        role="progressbar"
        aria-label="Share of total paid"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className={`h-full ${settled ? 'bg-[#0B3D3A]' : 'bg-[#C2410C]'}`} style={{ width: `${pct}%` }} />
      </div>

      {history.length > 0 ? (
        <ul className="text-xs space-y-1">
          {history.map((p, i) => (
            <li key={`${p.paidAt}-${i}`} className="flex justify-between gap-3">
              <span className="text-[#3F4F4C]">
                {new Date(p.paidAt).toLocaleDateString()} · {METHOD_LABELS[p.method] ?? p.method}
                {p.note ? ` · ${p.note}` : ''}
              </span>
              <span className="font-semibold text-[#0F1F1D] tabular-nums">{formatNaira(p.amount)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[#3F4F4C]">No money received yet. Record a payment when the buyer pays.</p>
      )}

      {formOpen && (
        <form
          onSubmit={submit}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !saving) setFormOpen(false)
          }}
          className="pt-3 border-t border-[#F4EFE6] space-y-2.5"
          noValidate
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label htmlFor={ids.amount} className="block text-xs font-bold mb-1">
                Amount (₦) *
              </label>
              <div className="flex gap-1.5">
                <input
                  id={ids.amount}
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max={balance}
                  autoFocus
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  aria-invalid={Boolean(problem)}
                  aria-describedby={problem || error ? ids.err : undefined}
                  className={`flex-1 min-w-0 min-h-[44px] px-3 rounded-xl border bg-[#FAF8F4] text-sm tabular-nums ${
                    problem ? 'border-[#B42318]' : 'border-[#E2DACA]'
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setAmount(String(balance))}
                  className="min-h-[44px] px-2.5 rounded-xl border border-[#E2DACA] text-xs font-bold text-[#0B3D3A] hover:border-[#0B3D3A] whitespace-nowrap"
                >
                  Full balance
                </button>
              </div>
            </div>
            <div>
              <label htmlFor={ids.method} className="block text-xs font-bold mb-1">
                Method
              </label>
              <select
                id={ids.method}
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
              >
                {(Object.keys(METHOD_LABELS) as PaymentMethod[]).map((m) => (
                  <option key={m} value={m}>
                    {METHOD_LABELS[m]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={ids.date} className="block text-xs font-bold mb-1">
                Date paid
              </label>
              <input
                id={ids.date}
                type="date"
                value={date}
                max={todayDateInput()}
                onChange={(e) => setDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
              />
            </div>
          </div>
          <div>
            <label htmlFor={ids.note} className="block text-xs font-bold mb-1">
              Note (optional)
            </label>
            <input
              id={ids.note}
              type="text"
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Second instalment, sent by her sister"
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
            />
          </div>
          {(problem || error) && (
            <p id={ids.err} role="alert" className="text-xs text-[#B42318]">
              {problem || error}
            </p>
          )}
          {value > 0 && !problem && (
            <p className="text-xs text-[#3F4F4C]" aria-live="polite">
              Balance after this payment:{' '}
              <strong className="text-[#0F1F1D] tabular-nums">{formatNaira(balance - value)}</strong>
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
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
              {saving ? 'Saving...' : 'Save payment'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
