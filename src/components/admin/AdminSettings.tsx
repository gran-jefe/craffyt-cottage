'use client'

import React, { useState } from 'react'
import { Save, Loader2, Plus, Trash2, AlertCircle, ChevronUp, ChevronDown, Truck } from 'lucide-react'
import { saveStoreSettings } from '@/lib/storeService'
import { NUBAN_PATTERN } from '@/lib/defaults'
import { useCart } from '@/context/CartContext'
import type { DeliveryZone, StoreSettings } from '@/types/store'
import { formatNaira } from '@/lib/defaults'

interface Props {
  initialSettings: StoreSettings
  /** True when the current settings failed to load: saving would overwrite real data with blanks. */
  locked?: boolean
  onRefresh: () => Promise<void>
}

type FieldKey = 'bankName' | 'accountName' | 'accountNumber' | 'whatsappNumber'

function validateSettings(s: StoreSettings): Partial<Record<FieldKey, string>> {
  const errors: Partial<Record<FieldKey, string>> = {}
  if (s.bankName.trim().length < 2) errors.bankName = 'Enter the bank customers should pay into.'
  if (s.accountName.trim().length < 2) errors.accountName = 'Enter the account name exactly as the bank shows it.'
  if (!NUBAN_PATTERN.test(s.accountNumber.trim()))
    errors.accountNumber = 'Account numbers are exactly 10 digits, with no spaces.'
  if (!/^234\d{10}$/.test(s.whatsappNumber.trim()))
    errors.whatsappNumber = 'Use the international format without +, e.g. 2348031234567.'
  return errors
}

/** Problems with one delivery option, by zone id. */
type ZoneErrors = Record<string, string>

function validateZones(zones: DeliveryZone[]): ZoneErrors {
  const errors: ZoneErrors = {}
  const seen = new Set<string>()
  for (const z of zones) {
    const name = z.label.trim()
    if (name.length < 2) errors[z.id] = 'Give this option a name customers will recognise.'
    else if (seen.has(name.toLowerCase())) errors[z.id] = 'Two options share this name. Make each one distinct.'
    else if (!Number.isFinite(z.fee) || z.fee < 0) errors[z.id] = 'The fee must be ₦0 or more.'
    else if (z.freeOver !== undefined && (!Number.isFinite(z.freeOver) || z.freeOver < 0))
      errors[z.id] = 'The free-delivery amount must be ₦0 or more.'
    seen.add(name.toLowerCase())
  }
  return errors
}

/** Whole naira from a text box; blank → undefined. */
function nairaOrUndefined(text: string): number | undefined {
  const t = text.trim()
  if (!t) return undefined
  return Math.max(0, Math.round(Number(t)))
}

const FIELD_ORDER: FieldKey[] = ['bankName', 'accountName', 'accountNumber', 'whatsappNumber']
const FIELD_IDS: Record<FieldKey, string> = {
  bankName: 'set-bank',
  accountName: 'set-acc-name',
  accountNumber: 'set-acc-num',
  whatsappNumber: 'set-wa',
}

function FieldError({ field, message }: { field: FieldKey; message?: string }) {
  if (!message) return null
  return (
    <p id={`${FIELD_IDS[field]}-error`} className="mt-1 flex items-center gap-1.5 text-xs text-[#B42318]">
      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
      {message}
    </p>
  )
}

export function AdminSettings({ initialSettings, locked = false, onRefresh }: Props) {
  const { showToast } = useCart()
  const [form, setForm] = useState<StoreSettings>(initialSettings)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({})
  const [confirmingBank, setConfirmingBank] = useState(false)
  const [zoneErrors, setZoneErrors] = useState<ZoneErrors>({})

  function updateZone(id: string, patch: Partial<DeliveryZone>) {
    setForm((f) => ({ ...f, deliveryZones: f.deliveryZones.map((z) => (z.id === id ? { ...z, ...patch } : z)) }))
    setConfirmingBank(false)
    if (zoneErrors[id]) setZoneErrors((prev) => ({ ...prev, [id]: '' }))
  }

  function moveZone(index: number, delta: number) {
    setForm((f) => {
      const to = index + delta
      if (to < 0 || to >= f.deliveryZones.length) return f
      const next = [...f.deliveryZones]
      const [z] = next.splice(index, 1)
      next.splice(to, 0, z)
      return { ...f, deliveryZones: next }
    })
  }

  function addZone() {
    const id = `zone-${Date.now()}`
    setForm((f) => ({ ...f, deliveryZones: [...f.deliveryZones, { id, label: '', fee: 0, eta: '', active: true }] }))
    requestAnimationFrame(() => document.getElementById(`zone-name-${id}`)?.focus())
  }

  function a11y(field: FieldKey) {
    const message = errors[field]
    return {
      'aria-invalid': Boolean(message),
      'aria-describedby': message ? `${FIELD_IDS[field]}-error` : undefined,
      className: `w-full min-h-[44px] px-3 rounded-xl border bg-[#FAF8F4] text-sm ${
        message ? 'border-[#B42318] ring-1 ring-[#B42318]' : 'border-[#E2DACA]'
      }`,
    }
  }

  function update<K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) {
    setForm((f) => ({ ...f, [key]: value }))
    // Any edit invalidates a pending read-back: the admin must confirm what will actually be saved.
    setConfirmingBank(false)
    if (key in errors) setErrors((prev) => ({ ...prev, [key]: undefined }))
  }

  const bankChanged =
    form.bankName.trim() !== initialSettings.bankName.trim() ||
    form.accountName.trim() !== initialSettings.accountName.trim() ||
    form.accountNumber.trim() !== initialSettings.accountNumber.trim()

  async function handleSave(e: React.FormEvent) {
    e.preventDefault()
    if (locked || saving) return
    const nextErrors = validateSettings(form)
    setErrors(nextErrors)
    const first = FIELD_ORDER.find((k) => nextErrors[k])
    if (first) {
      setConfirmingBank(false)
      document.getElementById(FIELD_IDS[first])?.focus()
      return
    }
    const nextZoneErrors = validateZones(form.deliveryZones)
    setZoneErrors(nextZoneErrors)
    const badZone = form.deliveryZones.find((z) => nextZoneErrors[z.id])
    if (badZone) {
      setConfirmingBank(false)
      document.getElementById(`zone-name-${badZone.id}`)?.focus()
      return
    }
    // Changing where customers send money gets an explicit read-back before it goes live.
    if (bankChanged && !confirmingBank) {
      setConfirmingBank(true)
      requestAnimationFrame(() => document.getElementById('bank-confirm-title')?.focus())
      return
    }
    await persist()
  }

  async function persist() {
    setSaving(true)
    try {
      await saveStoreSettings({
        ...form,
        bankName: form.bankName.trim(),
        accountName: form.accountName.trim(),
        accountNumber: form.accountNumber.trim(),
        whatsappNumber: form.whatsappNumber.trim(),
        // Firestore rejects undefined, so optional fields are left off rather than blank.
        deliveryZones: form.deliveryZones.map((z) => {
          const clean: DeliveryZone = {
            id: z.id,
            label: z.label.trim(),
            fee: Math.round(z.fee),
            eta: z.eta.trim(),
            active: z.active !== false,
          }
          if (z.freeOver && z.freeOver > 0) clean.freeOver = Math.round(z.freeOver)
          if (z.note?.trim()) clean.note = z.note.trim()
          return clean
        }),
      })
      setConfirmingBank(false)
      await onRefresh()
      showToast(
        bankChanged
          ? 'Saved. Checkout now shows the new bank account.'
          : 'Store and delivery settings saved.'
      )
    } catch {
      showToast('Could not save settings. Check your connection and try again.', 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-6 max-w-3xl">
      <div>
        <h2 className="font-serif-display text-2xl font-bold text-[#0F1F1D]">
          Bank account and delivery settings
        </h2>
        <p className="text-xs text-[#3F4F4C]">
          Update the bank transfer account details and delivery zone fees displayed to customers at checkout.
        </p>
      </div>

      {locked && (
        <p role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-[#7A1B14]">
          <strong>Saving is disabled.</strong> Your current settings didn&apos;t load, so saving now could
          overwrite them. Use &quot;Retry loading&quot; above first.
        </p>
      )}

      {/* Bank Details */}
      <section className="bg-white rounded-2xl border border-[#E2DACA] p-5 sm:p-6 space-y-4">
        <h3 className="font-serif-display text-lg font-bold text-[#0F1F1D]">
          Bank transfer details
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label htmlFor="set-bank" className="block text-xs font-bold mb-1">
              Bank name *
            </label>
            <input
              id="set-bank"
              type="text"
              value={form.bankName}
              onChange={(e) => update('bankName', e.target.value)}
              placeholder="e.g. GTBank"
              {...a11y('bankName')}
            />
            <FieldError field="bankName" message={errors.bankName} />
          </div>
          <div>
            <label htmlFor="set-acc-name" className="block text-xs font-bold mb-1">
              Account name *
            </label>
            <input
              id="set-acc-name"
              type="text"
              value={form.accountName}
              onChange={(e) => update('accountName', e.target.value)}
              {...a11y('accountName')}
            />
            <FieldError field="accountName" message={errors.accountName} />
          </div>
          <div>
            <label htmlFor="set-acc-num" className="block text-xs font-bold mb-1">
              Account number *
            </label>
            <input
              id="set-acc-num"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              value={form.accountNumber}
              onChange={(e) => update('accountNumber', e.target.value.replace(/\D/g, ''))}
              placeholder="10 digits"
              {...a11y('accountNumber')}
              className={`${a11y('accountNumber').className} font-bold tracking-wider tabular-nums`}
            />
            <FieldError field="accountNumber" message={errors.accountNumber} />
          </div>
        </div>
      </section>

      {/* Contact */}
      <section className="bg-white rounded-2xl border border-[#E2DACA] p-5 sm:p-6 space-y-4">
        <h3 className="font-serif-display text-lg font-bold text-[#0F1F1D]">
          Contact details
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="set-wa" className="block text-xs font-bold mb-1">
              WhatsApp number (234...) *
            </label>
            <input
              id="set-wa"
              type="text"
              inputMode="numeric"
              value={form.whatsappNumber}
              onChange={(e) => update('whatsappNumber', e.target.value.replace(/\D/g, ''))}
              {...a11y('whatsappNumber')}
            />
            <FieldError field="whatsappNumber" message={errors.whatsappNumber} />
          </div>
          <div>
            <label htmlFor="set-ig" className="block text-xs font-bold mb-1">
              Instagram handle
            </label>
            <input
              id="set-ig"
              type="text"
              value={form.instagramHandle}
              onChange={(e) => setForm({ ...form, instagramHandle: e.target.value })}
              className="w-full min-h-[44px] px-3 rounded-xl border border-[#E2DACA] bg-[#FAF8F4] text-sm"
            />
          </div>
        </div>
      </section>

      {/* Delivery options */}
      <section className="bg-white rounded-2xl border border-[#E2DACA] p-5 sm:p-6 space-y-4" aria-labelledby="delivery-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 id="delivery-title" className="font-serif-display text-lg font-bold text-[#0F1F1D]">
              Delivery options and fees
            </h3>
            <p className="text-xs text-[#3F4F4C] leading-relaxed">
              Customers pick one of these at checkout, in this order. Turn an option off to hide it without losing it.
            </p>
          </div>
          <button
            type="button"
            onClick={addZone}
            className="min-h-[44px] px-3 rounded-lg border border-[#0B3D3A] text-[#0B3D3A] hover:bg-[#E3F0EE] text-xs font-bold flex items-center gap-1 focus-visible:ring-2 focus-visible:ring-[#0B3D3A]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add delivery option</span>
          </button>
        </div>

        {form.deliveryZones.length === 0 ? (
          <div className="flex flex-col items-center text-center gap-2 py-8 px-4 rounded-xl border border-dashed border-[#8C8270] bg-[#FAF8F4]">
            <Truck className="w-6 h-6 text-[#3F4F4C]" aria-hidden="true" />
            <p className="text-sm font-bold text-[#0F1F1D]">No delivery options yet</p>
            <p className="text-xs text-[#3F4F4C] max-w-sm">
              Customers can&apos;t choose how to get their order until you add at least one, such as pickup or a dispatch rider.
            </p>
            <button
              type="button"
              onClick={addZone}
              className="mt-1 min-h-[44px] px-4 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-xs font-bold"
            >
              Add your first delivery option
            </button>
          </div>
        ) : (
          <ol className="space-y-3">
            {form.deliveryZones.map((zone, idx) => {
              const off = zone.active === false
              const err = zoneErrors[zone.id]
              const base = 'w-full min-h-[44px] px-3 rounded-lg border bg-[#FAF8F4] text-sm'
              return (
                <li
                  key={zone.id}
                  className={`rounded-xl border p-3.5 space-y-3 ${err ? 'border-[#B42318]' : 'border-[#E2DACA]'} ${off ? 'bg-[#F4EFE6]' : 'bg-white'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <label className="inline-flex items-center gap-2 min-h-[44px] text-xs font-bold text-[#0F1F1D] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!off}
                        onChange={(e) => updateZone(zone.id, { active: e.target.checked })}
                        className="w-4 h-4 accent-[#0B3D3A]"
                      />
                      {off ? 'Hidden at checkout' : 'Offered at checkout'}
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveZone(idx, -1)}
                        disabled={idx === 0}
                        aria-label={`Move ${zone.label || 'this option'} up`}
                        className="min-w-[44px] min-h-[44px] rounded-lg border border-[#E2DACA] grid place-items-center hover:bg-[#F4EFE6] disabled:opacity-30"
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveZone(idx, 1)}
                        disabled={idx === form.deliveryZones.length - 1}
                        aria-label={`Move ${zone.label || 'this option'} down`}
                        className="min-w-[44px] min-h-[44px] rounded-lg border border-[#E2DACA] grid place-items-center hover:bg-[#F4EFE6] disabled:opacity-30"
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${zone.label || 'this delivery option'}`}
                        onClick={() =>
                          setForm((f) => ({ ...f, deliveryZones: f.deliveryZones.filter((z) => z.id !== zone.id) }))
                        }
                        className="min-w-[44px] min-h-[44px] rounded-lg border border-[#E2DACA] text-[#B42318] grid place-items-center hover:bg-red-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
                    <div className="sm:col-span-4">
                      <label htmlFor={`zone-name-${zone.id}`} className="block text-xs font-bold mb-1">Name *</label>
                      <input
                        id={`zone-name-${zone.id}`}
                        type="text"
                        value={zone.label}
                        maxLength={80}
                        placeholder="e.g. Lagos doorstep delivery"
                        onChange={(e) => updateZone(zone.id, { label: e.target.value })}
                        aria-invalid={Boolean(err)}
                        aria-describedby={err ? `zone-err-${zone.id}` : undefined}
                        className={`${base} font-semibold ${err ? 'border-[#B42318]' : 'border-[#E2DACA]'}`}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor={`zone-fee-${zone.id}`} className="block text-xs font-bold mb-1">Fee (₦) *</label>
                      <input
                        id={`zone-fee-${zone.id}`}
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="50"
                        value={Number.isFinite(zone.fee) ? zone.fee : ''}
                        onChange={(e) => updateZone(zone.id, { fee: e.target.value === '' ? NaN : Number(e.target.value) })}
                        className={`${base} tabular-nums border-[#E2DACA]`}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label htmlFor={`zone-eta-${zone.id}`} className="block text-xs font-bold mb-1">Delivery time</label>
                      <input
                        id={`zone-eta-${zone.id}`}
                        type="text"
                        value={zone.eta}
                        maxLength={60}
                        placeholder="e.g. 2–3 business days"
                        onChange={(e) => updateZone(zone.id, { eta: e.target.value })}
                        className={`${base} border-[#E2DACA]`}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label htmlFor={`zone-free-${zone.id}`} className="block text-xs font-bold mb-1">
                        Free when items total (₦) reaches
                      </label>
                      <input
                        id={`zone-free-${zone.id}`}
                        type="number"
                        inputMode="numeric"
                        min="0"
                        step="1000"
                        value={zone.freeOver ?? ''}
                        placeholder="Blank = never free"
                        onChange={(e) => updateZone(zone.id, { freeOver: nairaOrUndefined(e.target.value) })}
                        className={`${base} tabular-nums border-[#E2DACA]`}
                      />
                    </div>
                    <div className="sm:col-span-6">
                      <label htmlFor={`zone-note-${zone.id}`} className="block text-xs font-bold mb-1">
                        Note for customers <span className="font-normal text-[#3F4F4C]">(optional)</span>
                      </label>
                      <input
                        id={`zone-note-${zone.id}`}
                        type="text"
                        value={zone.note ?? ''}
                        maxLength={140}
                        placeholder="e.g. Waybill via GIG, collect at their office"
                        onChange={(e) => updateZone(zone.id, { note: e.target.value })}
                        className={`${base} border-[#E2DACA]`}
                      />
                    </div>
                  </div>

                  {err ? (
                    <p id={`zone-err-${zone.id}`} className="flex items-center gap-1.5 text-xs text-[#B42318]">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      {err}
                    </p>
                  ) : (
                    <p className="text-xs text-[#3F4F4C]">
                      Customers see:{' '}
                      <strong className="text-[#0F1F1D]">
                        {zone.label.trim() || 'Untitled'} ·{' '}
                        {!Number.isFinite(zone.fee) || zone.fee <= 0 ? 'Free' : formatNaira(zone.fee)}
                      </strong>
                      {zone.freeOver ? ` (free on orders of ${formatNaira(zone.freeOver)} or more)` : ''}
                    </p>
                  )}
                </li>
              )
            })}
          </ol>
        )}
      </section>

      {confirmingBank ? (
        <section
          role="alertdialog"
          aria-labelledby="bank-confirm-title"
          aria-describedby="bank-confirm-desc"
          className="p-5 rounded-2xl bg-amber-50 border border-amber-300 space-y-4"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !saving) setConfirmingBank(false)
          }}
        >
          <div className="space-y-1">
            <h3
              id="bank-confirm-title"
              tabIndex={-1}
              className="font-serif-display text-lg font-bold text-[#0F1F1D] rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B3D3A]"
            >
              Confirm the new bank account
            </h3>
            <p id="bank-confirm-desc" className="text-sm text-amber-950">
              Every customer who checks out after you save will transfer money to this account. Check each digit
              against your bank app.
            </p>
          </div>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl bg-white border border-amber-200 text-sm">
            {initialSettings.accountNumber && (
              <div className="sm:col-span-3 text-xs text-[#3F4F4C]">
                Replacing {initialSettings.bankName} · {initialSettings.accountName} ·{' '}
                <span className="tabular-nums">{initialSettings.accountNumber}</span>
              </div>
            )}
            <div>
              <dt className="text-xs text-[#3F4F4C]">Bank</dt>
              <dd className="font-bold text-[#0F1F1D]">{form.bankName.trim()}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#3F4F4C]">Account name</dt>
              <dd className="font-bold text-[#0F1F1D]">{form.accountName.trim()}</dd>
            </div>
            <div>
              <dt className="text-xs text-[#3F4F4C]">Account number</dt>
              <dd className="text-xl font-extrabold tracking-wider tabular-nums text-[#0B3D3A]">
                {form.accountNumber.trim()}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={saving || locked}
              className="min-h-[48px] px-6 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-[#E6C975]" />}
              <span>{saving ? 'Saving…' : 'Yes, use this account'}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setConfirmingBank(false)
                document.getElementById('set-acc-num')?.focus()
              }}
              className="min-h-[48px] px-5 rounded-xl border border-[#8C8270] bg-white text-sm font-bold text-[#0F1F1D] hover:bg-[#F4EFE6] disabled:opacity-60"
            >
              Go back and edit
            </button>
          </div>
        </section>
      ) : (
        <button
          type="submit"
          disabled={saving || locked}
          className="min-h-[48px] px-7 rounded-xl bg-[#0B3D3A] hover:bg-[#04201F] text-white text-sm font-bold inline-flex items-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4 text-[#E6C975]" />}
          <span>{saving ? 'Saving settings...' : bankChanged ? 'Review and save' : 'Save settings'}</span>
        </button>
      )}
    </form>
  )
}
