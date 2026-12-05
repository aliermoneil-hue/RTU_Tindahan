/**
 * ORDERS API - student-to-student requests.
 *
 * The Official Store uses tickets (api/store.ts). Every other seller uses these
 * orders, which live on the server so the seller actually receives the request:
 * before this existed the request was written into the buyer's own browser and
 * never left it.
 */

import { apiFetch, apiUpload } from '@/common/api/client'

import type { OrderLine, OrderRecord } from '../types'
import { API_ID_PREFIX } from './listings'

export interface ApiOrderLine {
  id: number
  listing: number
  listing_slug: string
  product_id: number
  title: string
  category_name: string
  listing_type: string
  variant: number | null
  variant_name: string | null
  sku: string | null
  quantity: number
  unit_price: string
  line_total: string
}

export type ApiOrderStatus =
  | 'requested'
  | 'accepted'
  | 'declined'
  | 'completed'
  | 'cancelled'

export interface ApiOrder {
  id: number
  reference: string
  buyer: number
  buyer_name: string
  buyer_email: string
  /** OT-07: present only while the order is Accepted or Ready for Meet-up, and only for the other party. */
  buyer_contact: string | null
  seller: number
  seller_name: string
  seller_email: string
  seller_contact: string | null
  status: ApiOrderStatus
  status_display: string
  /** OT-06: cash at the meet-up, or a transfer between the two students. */
  payment_method: 'direct' | 'cash' | 'p2p'
  payment_method_display: string
  /** OT-12: when an unanswered request cancels itself; null when the clock is off. */
  expires_at: string | null
  fulfillment: 'pickup' | 'delivery' | 'both'
  meetup_place: string
  meetup_date: string | null
  meetup_time: string
  note: string
  lines: ApiOrderLine[]
  total_amount: string
  is_open: boolean
  /** OT-10: each side's half of the handover, and whose turn is missing. */
  buyer_confirmed_at: string | null
  seller_confirmed_at: string | null
  awaiting_confirmation: 'buyer' | 'seller' | null
  /** OT-10: the handover photo, if either side took one. Served to the two
   *  parties only, so the <img> carries the token like any other media URL. */
  proof_photo_url: string | null
  proof_uploaded_by_name: string | null
  proof_at: string | null
  decided_at: string | null
  created_at: string
  updated_at: string
}

interface ApiPage<T> {
  count: number
  next: string | null
  previous: string | null
  results: T[]
}

/** Mine, both as buyer and as seller (or narrowed with `role`). */
export async function fetchOrders(role?: 'buyer' | 'seller'): Promise<ApiOrder[]> {
  const collected: ApiOrder[] = []
  let path: string | null = role ? `/orders/?role=${role}` : '/orders/'
  for (let page = 0; page < 10 && path; page += 1) {
    const data: ApiPage<ApiOrder> = await apiFetch<ApiPage<ApiOrder>>(path)
    collected.push(...(data.results ?? []))
    path = data.next
      ? data.next.slice(data.next.indexOf('/api/v1') + '/api/v1'.length)
      : null
  }
  return collected
}

/**
 * `meetup_date` is a Django DateField: it accepts only strict `YYYY-MM-DD`.
 * A Date is converted in the VIEWER'S LOCAL timezone — never with
 * `toISOString()`, whose UTC day lands one day early between 00:00 and 08:00
 * PHT. Anything that is not an ISO day (a display label like "Fri, Dec 11")
 * is rejected to null rather than handed to the serializer as garbage.
 */
export function toIsoDay(value: Date | string | null | undefined): string | null {
  if (!value) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    const y = value.getFullYear()
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const d = String(value.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  const s = String(value).trim()
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null
}

export async function createOrder(input: {
  lines: Array<{ listing: number; quantity: number }>
  fulfillment?: 'pickup' | 'delivery' | 'both'
  meetupPlace?: string
  meetupDate?: Date | string | null
  meetupTime?: string
  note?: string
  /** Off-platform settlement: `direct` unless someone deliberately set cash/p2p. */
  paymentMethod?: 'direct' | 'cash' | 'p2p'
}): Promise<ApiOrder> {
  return apiFetch<ApiOrder>('/orders/', {
    method: 'POST',
    body: {
      lines: input.lines,
      fulfillment: input.fulfillment ?? 'pickup',
      meetup_place: input.meetupPlace ?? '',
      meetup_date: toIsoDay(input.meetupDate),
      meetup_time: input.meetupTime ?? '',
      note: input.note ?? '',
      // Left to the server's default (`direct`): the buyer no longer picks a
      // method, the two sides agree when they meet.
      ...(input.paymentMethod ? { payment_method: input.paymentMethod } : {}),
    },
  })
}

/** OT-06: either party may agree how to pay, while the order is open. */
/**
 * OT-10: this side confirms the meet-up. Both sides complete the order.
 *
 * The photo is optional and travels as multipart; without one the confirmation
 * still stands, it simply leaves no picture on the record.
 */
export async function confirmOrder(reference: string, proof?: File | null): Promise<ApiOrder> {
  const path = `/orders/${encodeURIComponent(reference)}/confirm/`
  if (!proof) return apiFetch<ApiOrder>(path, { method: 'POST' })
  const form = new FormData()
  form.append('proof_photo', proof)
  return apiUpload<ApiOrder>(path, form)
}

export async function setOrderPayment(
  reference: string,
  method: 'cash' | 'p2p',
): Promise<ApiOrder> {
  return apiFetch<ApiOrder>(`/orders/${reference}/payment/`, {
    method: 'POST',
    body: { method },
  })
}

/** Seller: accepted / declined / completed. Buyer: cancelled. */
export async function transitionOrder(
  reference: string,
  status: ApiOrderStatus,
): Promise<ApiOrder> {
  return apiFetch<ApiOrder>(`/orders/${encodeURIComponent(reference)}/transition/`, {
    method: 'POST',
    body: { status },
  })
}

/** Either party proposes a new meetup place, day and window. */
export async function rescheduleOrder(
  reference: string,
  plan: { place: string; date: string | null; time: string; note?: string },
): Promise<ApiOrder> {
  return apiFetch<ApiOrder>(
    `/orders/${encodeURIComponent(reference)}/reschedule/`,
    {
      method: 'PATCH',
      body: {
        pickup_place: plan.place,
        pickup_date: plan.date,
        pickup_time: plan.time,
        ...(plan.note ? { note: plan.note } : {}),
      },
    },
  )
}

/** The server's status, in the two vocabularies the order screens render. */
export function orderStatusFromApi(row: ApiOrder): {
  status: OrderRecord['status']
  tab: OrderRecord['tab']
} {
  // "Meetup set" is the internal name the screens have always used for an
  // accepted order; it is displayed as "For pickup". There is no ready step.
  const status: OrderRecord['status'] =
    row.status === 'accepted'
      ? 'Meetup set'
      : row.status === 'completed'
        ? 'Completed'
        : row.status === 'requested'
          ? 'Awaiting seller'
          : 'Cancelled'
  const tab: OrderRecord['tab'] =
    row.status === 'completed'
      ? 'Completed'
      : row.status === 'cancelled' || row.status === 'declined'
        ? 'Cancelled'
        : 'Active'
  return { status, tab }
}

/**
 * Server order -> the record My Orders renders.
 *
 * The buyer's snapshot used to receive this object only from the checkout that
 * created it in the same browser; a request placed on another device, or an
 * order the server knew about first, left the Completed tab empty even though
 * the request line above it showed the same order. Merging this shape fixes
 * that, and it is what makes the rating panel reachable.
 */
export function orderRecordFromApi(row: ApiOrder): OrderRecord {
  const lines: OrderLine[] = row.lines.map((line) => ({
    pid: API_ID_PREFIX + line.listing_slug,
    qty: line.quantity,
    price: Number(line.unit_price),
    name: line.title,
    kind: 'product',
    apiListingId: line.listing,
    categoryName: line.category_name,
    listingType: line.listing_type,
    sku: line.sku,
    vlabel: line.variant_name ?? undefined,
    lineTotal: Number(line.line_total),
  }))
  const method = row.fulfillment === 'delivery' ? 'Delivery' : 'Pickup'
  const place = row.meetup_place || 'Campus meetup'
  const day = row.meetup_date
    ? new Date(row.meetup_date + 'T00:00:00').toLocaleDateString('en-PH', {
        month: 'short',
        day: 'numeric',
      })
    : ''
  // Older rows stored the place in meetup_time too ("BAU Office BAU Office");
  // printing it twice reads like two different spots.
  const window =
    row.meetup_time && row.meetup_time !== row.meetup_place ? row.meetup_time : ''
  const when = `${method} · ${place}${day ? `, ${day}` : ''}${
    window ? ` ${window}` : ''
  }`
  const first = lines[0]?.name ?? 'Order'
  const title = lines.length > 1 ? `${first} + ${lines.length - 1} more` : first

  return {
    id: row.reference,
    title,
    total: Number(row.total_amount),
    ...orderStatusFromApi(row),
    seller: row.seller_name,
    when,
    // 1 Requested, 2 Accepted (for pickup), 3 Completed.
    stage: row.status === 'completed' ? 3 : row.status === 'accepted' ? 2 : 1,
    tone: 'yellow',
    icon: 'bag',
    buyerEmail: row.buyer_email,
    sellerEmail: row.seller_email,
    buyerContact: row.buyer_contact,
    sellerContact: row.seller_contact,
    // The order's own photo, so the proof card shows what the server has rather
    // than whatever the last browser left in localStorage.
    proofPhoto: row.proof_photo_url,
    proofBy: row.proof_uploaded_by_name,
    proofAt: row.proof_at,
    lines,
    fulfillment: row.fulfillment === 'both' ? 'pickup' : row.fulfillment,
  }
}
