// M22-03 / M22-04: orders, refunds and abandoned checkouts from online stores (Shopify,
// WooCommerce, Magento) and payments and refunds from payment providers (Razorpay, Stripe).
// Each provider's record is read into one shape here; then the shared rules apply:
// - an order or payment is counted once per provider id (a webhook and a sync of the same order
//   are one purchase; an order that is cancelled and comes back, or a payment captured, failed and
//   captured again, is still one: the record's claim is sticky), and goes on the person's timeline as `purchase` with its amount, so
//   segments, scoring, loyalty points, goals and journeys see it;
// - a payment for a store order already brought in is `payment_received` (no second purchase);
//   any other successful payment is the purchase; a failed one is `payment_failed` (a short code);
// - a refund is `purchase_refunded` for the order or payment it belongs to (loyalty takes back);
// - an unfinished checkout is `checkout_abandoned` once (never for one that became an order);
// - amounts in minor units (paise, cents) are turned into decimals by the currency's digits.
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { RemoteRecord } from './connector-client.js';
import { type ApplyContext, type Counts, currencyOf, decimal, HubRecordsService, minorToDecimal, pathValue, timeOf } from './hub-records.service.js';

/** Currencies without minor units, and with three (ISO 4217). */
const ZERO_DIGITS = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XAF', 'XOF']);
const THREE_DIGITS = new Set(['BHD', 'KWD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD']);
const digitsOf = (currency: string) => (ZERO_DIGITS.has(currency) ? 0 : THREE_DIGITS.has(currency) ? 3 : 2);
const minor = (value: unknown, currency: string) => {
  const digits = digitsOf(currency);
  if (digits === 0) return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? `${value}.00` : null;
  return minorToDecimal(value, digits);
};
const asObject = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const unix = (value: unknown, fallback: Date) => (typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1000) : timeOf(value, fallback));
const short = (value: string | null, max = 80) => (value ? value.slice(0, max) : null);
/** A decimal above zero, or null (M24-02: an order's discount). */
const positive = (value: unknown) => {
  const amount = decimal(value);
  return amount !== null && Number(amount) > 0 ? amount : null;
};

type Buyer = { personId: string | null; email: string | null; phone: string | null; first: string | null; last: string | null };
/** M24-02: `discount` (decimal, > 0) and `coupon` when the store recorded them (discount sensitivity). */
export type Order = { id: string; number: string; buyer: Buyer; total: string | null; currency: string; at: Date; items: number; item: string | null; cancelled: boolean; discount?: string | null; coupon?: string | null };
export type Refund = { id: string; parent: 'orders' | 'payments'; parentId: string; amount: string | null; currency: string; at: Date };
export type Checkout = { id: string; buyer: Buyer; total: string | null; currency: string; at: Date; items: number; completed: boolean };
export type Payment = { id: string; buyer: Buyer; amount: string | null; currency: string; at: Date; status: 'succeeded' | 'failed' | 'pending'; orderRef: string | null; reason: string | null; method: string | null };

type Reader<T> = (data: Record<string, unknown>, id: string, context: ApplyContext) => T | null;

// ------------------------------------------------------------------ store readers

const ORDER_READERS: Record<string, Reader<Order>> = {
  shopify: (data, id, context) => {
    const currency = currencyOf(data.currency, context.currency);
    const items = Array.isArray(data.line_items) ? data.line_items : [];
    const customer = asObject(data.customer);
    return {
      id,
      number: pathValue(data, 'name') ?? pathValue(data, 'order_number') ?? id,
      buyer: { personId: pathValue(customer, 'id'), email: pathValue(data, 'email'), phone: pathValue(data, 'phone'), first: pathValue(customer, 'first_name'), last: pathValue(customer, 'last_name') },
      total: decimal(data.total_price),
      currency,
      at: timeOf(data.created_at, context.now),
      items: items.length,
      item: pathValue(asObject(items[0]), 'title'),
      cancelled: Boolean(data.cancelled_at),
      discount: positive(data.total_discounts),
      coupon: short(pathValue(asObject(Array.isArray(data.discount_codes) ? data.discount_codes[0] : null), 'code'), 40),
    };
  },
  woocommerce: (data, id, context) => {
    const billing = asObject(data.billing);
    const items = Array.isArray(data.line_items) ? data.line_items : [];
    return {
      id,
      number: pathValue(data, 'number') ?? id,
      buyer: { personId: data.customer_id && data.customer_id !== 0 ? String(data.customer_id) : null, email: pathValue(billing, 'email'), phone: pathValue(billing, 'phone'), first: pathValue(billing, 'first_name'), last: pathValue(billing, 'last_name') },
      total: decimal(data.total),
      currency: currencyOf(data.currency, context.currency),
      at: timeOf(data.date_created_gmt ?? data.date_created, context.now),
      items: items.length,
      item: pathValue(asObject(items[0]), 'name'),
      cancelled: ['cancelled', 'failed', 'refunded'].includes(String(data.status)),
      discount: positive(data.discount_total),
      coupon: short(pathValue(asObject(Array.isArray(data.coupon_lines) ? data.coupon_lines[0] : null), 'code'), 40),
    };
  },
  magento: (data, id, context) => {
    const items = Array.isArray(data.items) ? data.items : [];
    return {
      id,
      number: pathValue(data, 'increment_id') ?? id,
      buyer: { personId: data.customer_id ? String(data.customer_id) : null, email: pathValue(data, 'customer_email'), phone: pathValue(asObject(data.billing_address), 'telephone'), first: pathValue(data, 'customer_firstname'), last: pathValue(data, 'customer_lastname') },
      total: decimal(data.grand_total),
      currency: currencyOf(data.order_currency_code, context.currency),
      at: timeOf(data.created_at, context.now),
      items: items.length,
      item: pathValue(asObject(items[0]), 'name'),
      cancelled: ['canceled', 'closed'].includes(String(data.status)),
      // Magento writes the discount as a negative amount.
      discount: positive(typeof data.discount_amount === 'string' || typeof data.discount_amount === 'number' ? String(data.discount_amount).replace(/^-/, '') : null),
      coupon: short(pathValue(data, 'coupon_code'), 40),
    };
  },
};

const REFUND_READERS: Record<string, Reader<Refund>> = {
  shopify: (data, id, context) => {
    const transactions = Array.isArray(data.transactions) ? data.transactions.map(asObject) : [];
    const currency = currencyOf(transactions[0]?.currency ?? data.currency, context.currency);
    const sum = transactions.reduce((total, one) => total + Math.round(Number(decimal(one.amount) ?? 0) * 100), 0);
    const parentId = pathValue(data, 'order_id');
    return parentId ? { id, parent: 'orders', parentId, amount: sum > 0 ? minorToDecimal(sum, 2) : null, currency, at: timeOf(data.created_at, context.now) } : null;
  },
  woocommerce: (data, id, context) => {
    const parentId = pathValue(data, 'order_id') ?? pathValue(data, 'parent_id');
    const amount = decimal(String(data.amount ?? '').replace(/^-/, ''));
    return parentId ? { id, parent: 'orders', parentId, amount, currency: currencyOf(data.currency, context.currency), at: timeOf(data.date_created_gmt ?? data.date_created, context.now) } : null;
  },
  magento: (data, id, context) => {
    const parentId = pathValue(data, 'order_id');
    return parentId ? { id, parent: 'orders', parentId, amount: decimal(data.grand_total), currency: currencyOf(data.order_currency_code, context.currency), at: timeOf(data.created_at, context.now) } : null;
  },
  razorpay: (data, id, context) => {
    const currency = currencyOf(data.currency, context.currency);
    const parentId = pathValue(data, 'payment_id');
    return parentId ? { id, parent: 'payments', parentId, amount: minor(data.amount, currency), currency, at: unix(data.created_at, context.now) } : null;
  },
  stripe: (data, id, context) => {
    const currency = currencyOf(String(data.currency ?? '').toUpperCase(), context.currency);
    const parentId = pathValue(data, 'payment_intent') ?? pathValue(data, 'charge');
    return parentId ? { id, parent: 'payments', parentId, amount: minor(data.amount, currency), currency, at: unix(data.created, context.now) } : null;
  },
};

const CHECKOUT_READERS: Record<string, Reader<Checkout>> = {
  shopify: (data, id, context) => {
    const customer = asObject(data.customer);
    const items = Array.isArray(data.line_items) ? data.line_items : [];
    return {
      id,
      buyer: { personId: pathValue(customer, 'id'), email: pathValue(data, 'email'), phone: pathValue(data, 'phone'), first: pathValue(customer, 'first_name'), last: pathValue(customer, 'last_name') },
      total: decimal(data.total_price),
      currency: currencyOf(data.currency, context.currency),
      at: timeOf(data.updated_at ?? data.created_at, context.now),
      items: items.length,
      completed: Boolean(data.completed_at),
    };
  },
  // WooCommerce has no checkouts of its own: the cart-abandonment plugin's carts, in this shape.
  woocommerce: (data, id, context) => ({
    id,
    buyer: { personId: null, email: pathValue(data, 'email'), phone: pathValue(data, 'phone'), first: pathValue(data, 'first_name'), last: pathValue(data, 'last_name') },
    total: decimal(data.cart_total),
    currency: currencyOf(data.currency, context.currency),
    at: timeOf(data.time, context.now),
    items: Array.isArray(data.cart_contents) ? data.cart_contents.length : 0,
    completed: data.order_status === 'completed',
  }),
  // Magento: active quotes with a customer email that were left.
  magento: (data, id, context) => ({
    id,
    buyer: { personId: data.customer_id ? String(data.customer_id) : null, email: pathValue(data, 'customer_email'), phone: null, first: pathValue(data, 'customer_firstname'), last: pathValue(data, 'customer_lastname') },
    total: decimal(data.grand_total),
    currency: currencyOf(data.quote_currency_code, context.currency),
    at: timeOf(data.updated_at, context.now),
    items: Number(data.items_count) || 0,
    completed: data.is_active === false || data.is_active === 0,
  }),
};

// ------------------------------------------------------------------ payment readers

const PAYMENT_READERS: Record<string, Reader<Payment>> = {
  razorpay: (data, id, context) => {
    const currency = currencyOf(data.currency, context.currency);
    const notes = asObject(data.notes);
    const status = data.status === 'captured' ? 'succeeded' : data.status === 'failed' ? 'failed' : 'pending';
    return {
      id,
      buyer: { personId: null, email: pathValue(data, 'email'), phone: pathValue(data, 'contact'), first: null, last: null },
      amount: minor(data.amount, currency),
      currency,
      at: unix(data.created_at, context.now),
      status,
      orderRef: pathValue(notes, 'store_order_id') ?? pathValue(notes, 'order_id'),
      reason: status === 'failed' ? short(pathValue(data, 'error_reason') ?? pathValue(data, 'error_code'), 60) : null,
      method: short(pathValue(data, 'method'), 20),
    };
  },
  stripe: (data, id, context) => {
    const currency = currencyOf(String(data.currency ?? '').toUpperCase(), context.currency);
    const billing = asObject(asObject(data.latest_charge).billing_details ?? data.billing_details);
    const metadata = asObject(data.metadata);
    const status = data.status === 'succeeded' ? 'succeeded' : data.status === 'requires_payment_method' || data.status === 'canceled' || data.status === 'failed' ? 'failed' : 'pending';
    const error = asObject(data.last_payment_error);
    return {
      id,
      buyer: { personId: pathValue(data, 'customer'), email: pathValue(data, 'receipt_email') ?? pathValue(billing, 'email'), phone: pathValue(billing, 'phone'), first: null, last: null },
      amount: minor(data.amount_received && Number(data.amount_received) > 0 ? data.amount_received : data.amount, currency),
      currency,
      at: unix(data.created, context.now),
      status,
      orderRef: pathValue(metadata, 'store_order_id') ?? pathValue(metadata, 'order_id'),
      reason: status === 'failed' ? short(pathValue(error, 'decline_code') ?? pathValue(error, 'code') ?? 'declined', 60) : null,
      method: short(pathValue(asObject(error.payment_method), 'type') ?? (Array.isArray(data.payment_method_types) ? String(data.payment_method_types[0] ?? '') : null), 20),
    };
  },
};

@Injectable()
export class HubCommerceService implements OnModuleInit {
  constructor(@Inject(HubRecordsService) private readonly records: HubRecordsService) {}

  onModuleInit(): void {
    this.records.register('order', (context, items) => this.orders(context, items));
    this.records.register('refund', (context, items) => this.refunds(context, items));
    this.records.register('checkout', (context, items) => this.checkouts(context, items));
    this.records.register('payment', (context, items) => this.payments(context, items));
  }

  private buyer(context: ApplyContext, buyer: Buyer, create: boolean) {
    return this.records.person(context, buyer.personId, { email: buyer.email, phone: buyer.phone, first_name: buyer.first, last_name: buyer.last }, create);
  }

  private async orders(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, recorded: 0, duplicates: 0, unmatched: 0, skipped: 0 };
    const read = ORDER_READERS[context.provider.id];
    for (const item of items) {
      const order = read?.(item.data, item.id, context);
      if (!order) {
        counts.skipped! += 1;
        continue;
      }
      const person = await this.buyer(context, order.buyer, true);
      await this.records.keep(context, 'orders', order.id, person.contactId, { number: order.number, total: order.total, currency: order.currency, cancelled: order.cancelled });
      if (!person.contactId) {
        counts.unmatched! += 1;
        continue;
      }
      if (!countsAsPurchase(person.contactId, order)) {
        counts.skipped! += 1;
        continue;
      }
      if (!(await this.records.claim(context, 'orders', order.id, 'purchase'))) {
        counts.duplicates! += 1;
        continue;
      }
      await this.records.timeline(context, person.contactId, 'purchase', { orderNumber: order.number.slice(0, 60), item: short(order.item), items: order.items, ...(order.discount ? { discount: order.discount } : {}), ...(order.coupon ? { coupon: order.coupon } : {}) }, order.at, { amount: order.total!, currency: order.currency });
      await this.records.cdpEvent(context, `${context.provider.id}:order:${order.id}`, 'Order Completed', person.contactId, { orderId: order.number, revenue: order.total, currency: order.currency, items: order.items }, order.at);
      counts.recorded! += 1;
    }
    return counts;
  }

  private async refunds(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, recorded: 0, duplicates: 0, unmatched: 0, skipped: 0 };
    const read = REFUND_READERS[context.provider.id];
    for (const item of items) {
      const refund = read?.(item.data, item.id, context);
      if (!refund || !refund.amount) {
        counts.skipped! += 1;
        continue;
      }
      const parent = (
        await context.client.query<{ contact_id: string | null; state: Record<string, unknown> }>(
          'SELECT contact_id, state FROM integrations.hub_records WHERE connection_id = $1 AND object = $2 AND external_id = $3',
          [context.connectionId, refund.parent, refund.parentId],
        )
      ).rows[0];
      const kept = await this.records.keep(context, 'refunds', refund.id, parent?.contact_id ?? null, { parent: refund.parentId, amount: refund.amount, currency: refund.currency });
      if (!kept.created) {
        counts.duplicates! += 1;
        continue;
      }
      if (!parent?.contact_id) {
        counts.unmatched! += 1;
        continue;
      }
      const orderNumber = typeof parent.state.number === 'string' ? parent.state.number : refund.parentId;
      await this.records.timeline(context, parent.contact_id, 'purchase_refunded', { orderNumber: orderNumber.slice(0, 60) }, refund.at, { amount: refund.amount, currency: refund.currency });
      await this.records.cdpEvent(context, `${context.provider.id}:refund:${refund.id}`, 'Order Refunded', parent.contact_id, { orderId: orderNumber, revenue: refund.amount, currency: refund.currency }, refund.at);
      counts.recorded! += 1;
    }
    return counts;
  }

  private async checkouts(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, recorded: 0, duplicates: 0, unmatched: 0, skipped: 0 };
    const read = CHECKOUT_READERS[context.provider.id];
    for (const item of items) {
      const checkout = read?.(item.data, item.id, context);
      if (!checkout) {
        counts.skipped! += 1;
        continue;
      }
      // An unfinished checkout never makes a person: only someone already known gets the entry.
      const person = await this.buyer(context, checkout.buyer, false);
      await this.records.keep(context, 'checkouts', checkout.id, person.contactId, { completed: checkout.completed, total: checkout.total });
      if (checkout.completed) {
        counts.skipped! += 1;
        continue;
      }
      if (!person.contactId) {
        counts.unmatched! += 1;
        continue;
      }
      if (!(await this.records.claim(context, 'checkouts', checkout.id, 'abandoned'))) {
        counts.duplicates! += 1;
        continue;
      }
      await this.records.timeline(context, person.contactId, 'checkout_abandoned', { checkout: checkout.id.slice(0, 60), items: checkout.items, value: checkout.total, currency: checkout.currency }, checkout.at);
      await this.records.cdpEvent(context, `${context.provider.id}:checkout:${checkout.id}`, 'Checkout Abandoned', person.contactId, { checkoutId: checkout.id, value: checkout.total, currency: checkout.currency, items: checkout.items }, checkout.at);
      counts.recorded! += 1;
    }
    return counts;
  }

  private async payments(context: ApplyContext, items: RemoteRecord[]): Promise<Counts> {
    const counts: Counts = { received: items.length, recorded: 0, duplicates: 0, unmatched: 0, skipped: 0 };
    const read = PAYMENT_READERS[context.provider.id];
    for (const item of items) {
      const payment = read?.(item.data, item.id, context);
      if (!payment || payment.status === 'pending' || (payment.status === 'succeeded' && !payment.amount)) {
        counts.skipped! += 1;
        continue;
      }
      const person = await this.buyer(context, payment.buyer, payment.status === 'succeeded');
      // A payment for a store order this company already brought in (any store connector).
      const order = payment.orderRef
        ? (
            await context.client.query<{ number: string | null }>(
              `SELECT r.state->>'number' AS number FROM integrations.hub_records r JOIN integrations.hub_connections c ON c.id = r.connection_id
                WHERE r.object = 'orders' AND c.provider IN ('shopify', 'woocommerce', 'magento') AND (r.external_id = $1 OR r.state->>'number' = $1) LIMIT 1`,
              [payment.orderRef],
            )
          ).rows[0]
        : undefined;
      const type = payment.status === 'failed' ? 'payment_failed' : order ? 'payment_received' : 'purchase';
      await this.records.keep(context, 'payments', payment.id, person.contactId, { status: payment.status, type, number: order?.number ?? payment.orderRef ?? payment.id, amount: payment.amount, currency: payment.currency });
      if (!person.contactId) {
        counts.unmatched! += 1;
        continue;
      }
      // Once each: the success (purchase or payment received) and the failure, whatever comes after;
      // a failure reported after the payment succeeded is not recorded.
      if (!(await this.records.claim(context, 'payments', payment.id, payment.status, payment.status === 'failed' ? 'succeeded' : null))) {
        counts.duplicates! += 1;
        continue;
      }
      const reference = (order?.number ?? payment.orderRef ?? payment.id).slice(0, 60);
      if (type === 'purchase') {
        await this.records.timeline(context, person.contactId, 'purchase', { orderNumber: reference, method: payment.method }, payment.at, { amount: payment.amount!, currency: payment.currency });
      } else {
        await this.records.timeline(context, person.contactId, type, { orderNumber: reference, value: payment.amount, currency: payment.currency, method: payment.method, reason: payment.reason }, payment.at);
      }
      await this.records.cdpEvent(context, `${context.provider.id}:payment:${payment.id}:${payment.status}`, payment.status === 'failed' ? 'Payment Failed' : 'Payment Received', person.contactId, { orderId: reference, revenue: payment.amount, currency: payment.currency }, payment.at);
      counts.recorded! += 1;
    }
    return counts;
  }
}

/** An order counts as a purchase when it has a person, a total and is not cancelled. */
function countsAsPurchase(contactId: string | null, order: Order): boolean {
  return contactId !== null && order.total !== null && !order.cancelled;
}
