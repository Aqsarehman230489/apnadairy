// The customer's orders (shop_orders, own rows only) and live tracking.
// Order steps: pending (shop has it) -> preparing (finding a rider / packing)
// -> out_for_delivery (rider picked it up) -> delivered (customer gave the
// 4-digit code). Pickup orders skip the rider.
import { must, rpc, sb, signedPhoto } from '@shared/api/db';
import type {
  CheckoutResult,
  Order,
  OrderItem,
  OrderList,
  OrderStatus,
  PaymentMethod,
  ReorderResult,
  TimelineEvent,
} from '@customer/types/customerModels';

export type { Order, OrderItem, OrderList, OrderStatus, ReorderResult, TimelineEvent };

export interface RiderInfo {
  name: string | null;
  phone: string | null;
  rating: number | null;
  vehicle_label: string | null;
  vehicle_plate: string | null;
  photo_url?: string | null;
}

export interface Delivery {
  delivery_id: string;
  order_id: string;
  status: string | null;
  rider: RiderInfo | null;
  message: string | null;
  live: { latitude: number | null; longitude: number | null };
  live_updated_at: string | null;
  messages: Array<{ from: string; sender_role?: string | null; text: string; created_at: string }>;
  shop_latitude?: number | null;
  shop_longitude?: number | null;
  customer_latitude?: number | null;
  customer_longitude?: number | null;
  distance_km?: number | null;
  delivery_fee?: number | null;
  manager_id?: string | null;
  events: TimelineEvent[];
  chat_closed?: boolean | null;
  delivery_code?: string | null;
  rider_step?: string | null;
  offers_waiting?: number | null;
}

export function newIdempotencyKey(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

type Row = Record<string, any>;

const ORDER_COLS =
  'id, area_manager_id, customer_id, status, total_amount, created_at, delivered_at, delivery_type, payment_method, note, ' +
  'delivery_fee, rider_id, rider_step, picked_up_at, arrived_at, cancel_reason, rider_rating, payment_receipt_path, delivery_address, ' +
  'area_managers(center_name), shop_order_items(id, product_id, name, quantity, unit_price, line_total)';

/** Our steps in the words the app screens use. */
export function appStatus(status: string): OrderStatus {
  if (status === 'out_for_delivery') return 'dispatched';
  return status;
}

function timeline(o: Row): TimelineEvent[] {
  const ev: TimelineEvent[] = [{ type: 'placed', message: 'Order placed', created_at: o.created_at }];
  if (o.status !== 'pending' && o.status !== 'cancelled') {
    ev.push({
      type: 'preparing',
      message: o.delivery_type === 'pickup' ? 'The shop is getting it ready' : o.rider_step === 'finding' ? 'The shop is finding a rider' : 'The shop is preparing your order',
      created_at: null,
    });
  }
  if (o.rider_id && o.rider_step) ev.push({ type: 'rider', message: 'A rider was chosen', created_at: null });
  if (o.picked_up_at) ev.push({ type: 'dispatched', message: 'The rider picked up your order', created_at: o.picked_up_at });
  if (o.arrived_at) ev.push({ type: 'arrived', message: 'The rider has arrived', created_at: o.arrived_at });
  if (o.delivered_at) ev.push({ type: 'delivered', message: o.delivery_type === 'pickup' ? 'Collected' : 'Delivered', created_at: o.delivered_at });
  if (o.status === 'cancelled') ev.push({ type: 'cancelled', message: o.cancel_reason ? `Cancelled: ${o.cancel_reason}` : 'Cancelled', created_at: null });
  return ev;
}

function toOrder(o: Row, code?: string | null): Order {
  const items: OrderItem[] = ((o.shop_order_items ?? []) as Row[]).map((i) => ({
    id: i.id,
    product_id: i.product_id,
    product_name: i.name,
    quantity: Number(i.quantity),
    unit_price: Number(i.unit_price),
    line_total: Number(i.line_total ?? Number(i.quantity) * Number(i.unit_price)),
  }));
  return {
    id: o.id,
    customer_id: o.customer_id,
    area_manager_id: o.area_manager_id,
    address_id: '',
    status: appStatus(o.status),
    payment_method: o.payment_method ?? 'cod',
    note: o.note ?? null,
    total_amount: Number(o.total_amount ?? 0),
    currency: 'PKR',
    created_at: o.created_at,
    items,
    timeline: timeline(o),
    order_number: null,
    manager_name: o.area_managers?.center_name ?? null,
    manager_is_verified: true,
    manager_has_iot_device: true,
    payment_receipt_path: o.payment_receipt_path ?? null,
    fulfilment_type: o.delivery_type ?? 'delivery',
    distance_km: null,
    delivery_fee: o.delivery_fee != null ? Number(o.delivery_fee) : null,
    delivery_code: code ?? null,
  };
}

async function codesFor(ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const rows = await must<Row[]>(sb().from('delivery_codes').select('order_id, code').eq('order_kind', 'shop').in('order_id', ids)).catch(
    () => [] as Row[],
  );
  return new Map((rows ?? []).map((r) => [r.order_id as string, r.code as string]));
}

const OUR_STATUS: Record<string, string> = { dispatched: 'out_for_delivery' };

export async function listOrders(status?: OrderStatus, page = 1, pageSize = 20): Promise<OrderList> {
  let q = sb().from('shop_orders').select(ORDER_COLS, { count: 'exact' }).eq('channel', 'app').order('created_at', { ascending: false });
  if (status) q = q.eq('status', OUR_STATUS[status] ?? status);
  const { data, error, count } = await q.range((page - 1) * pageSize, page * pageSize - 1);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as Row[];
  const codes = await codesFor(rows.filter((r) => r.status !== 'delivered' && r.status !== 'cancelled').map((r) => r.id));
  const orders = rows.map((r) => toOrder(r, codes.get(r.id)));
  return { orders, total: count ?? orders.length, page, page_size: pageSize };
}

export async function getOrder(orderId: string): Promise<Order> {
  const row = await must<Row | null>(sb().from('shop_orders').select(ORDER_COLS).eq('id', orderId).maybeSingle());
  if (!row) throw new Error('This order was not found.');
  const codes = await codesFor(row.status !== 'delivered' && row.status !== 'cancelled' ? [row.id] : []);
  return toOrder(row, codes.get(row.id));
}

export async function cancelOrder(orderId: string, reason?: string): Promise<Order> {
  await rpc('cancel_my_order', { p_id: orderId, p_reason: reason ?? null });
  return getOrder(orderId);
}

/** Put the same items in the cart again (whatever is still on sale). */
export async function reorder(orderId: string): Promise<ReorderResult> {
  const { addToCart } = await import('@customer/services/cartService');
  const o = await getOrder(orderId);
  let added = 0;
  let total = 0;
  for (const i of o.items) {
    try {
      const line = await addToCart(i.product_id, i.quantity);
      added += 1;
      total += line.line_total;
    } catch {
      /* this item is no longer on sale */
    }
  }
  if (!added) throw new Error('None of these items are on sale right now.');
  return { added_items: added, total_amount: total };
}

/** Live delivery: the rider, where they are, and every step so far. */
export async function trackOrder(orderId: string): Promise<Delivery> {
  const [live, order] = await Promise.all([rpc<Row>('order_live', { p_order: orderId }), getOrder(orderId)]);
  const r = live.rider as Row | null;
  const photo = r?.photo_path ? await signedPhoto('rider-docs', r.photo_path).catch(() => null) : null;
  const step = live.rider_step as string | null;
  const message =
    live.status === 'cancelled'
      ? 'This order was cancelled.'
      : live.status === 'delivered'
        ? 'Delivered. Enjoy your milk!'
        : live.delivery_type === 'pickup'
          ? 'Collect it from the shop and give them your code.'
          : step === 'finding'
            ? 'The shop is choosing a rider.'
            : step === 'assigned'
              ? 'Your rider is going to the shop.'
              : step === 'picked_up'
                ? 'Your rider is on the way.'
                : step === 'arrived'
                  ? 'Your rider has arrived. Give them your code when you have the order.'
                  : 'The shop has your order.';
  const shop = (live.shop ?? {}) as Row;
  const cust = (live.customer ?? {}) as Row;
  return {
    delivery_id: orderId,
    order_id: orderId,
    status: appStatus(live.status),
    rider: r
      ? {
          name: r.name ?? null,
          phone: r.phone ?? null,
          rating: null,
          vehicle_label: r.vehicle_type ? String(r.vehicle_type).replace(/^./, (x: string) => x.toUpperCase()) : null,
          vehicle_plate: r.vehicle_plate ?? null,
          photo_url: photo,
        }
      : null,
    message,
    live: { latitude: r?.lat ?? null, longitude: r?.lng ?? null },
    live_updated_at: r?.location_at ?? null,
    messages: [],
    shop_latitude: shop.lat ?? null,
    shop_longitude: shop.lng ?? null,
    customer_latitude: cust.lat ?? null,
    customer_longitude: cust.lng ?? null,
    distance_km: null,
    delivery_fee: live.delivery_fee != null ? Number(live.delivery_fee) : null,
    manager_id: order.area_manager_id,
    events: order.timeline,
    chat_closed: live.status === 'delivered' || live.status === 'cancelled',
    delivery_code: order.delivery_code ?? null,
    rider_step: step,
    offers_waiting: (live.job as Row | null)?.offers ?? null,
  };
}

/** The customer can cancel until the rider picks the order up. */
export const CANCELLABLE = new Set<OrderStatus>(['pending', 'preparing']);

export function statusLabel(status: string): string {
  const map: Record<string, string> = {
    pending: 'Placed',
    accepted: 'Accepted',
    preparing: 'Preparing',
    dispatched: 'On the way',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
    rejected: 'Rejected',
  };
  return map[status] ?? status;
}

export function statusTone(status: string): 'warning' | 'accepted' | 'preparing' | 'info' | 'success' | 'danger' | 'muted' {
  switch (status) {
    case 'pending':
      return 'warning';
    case 'accepted':
      return 'accepted';
    case 'preparing':
      return 'preparing';
    case 'dispatched':
      return 'info';
    case 'delivered':
      return 'success';
    case 'cancelled':
    case 'rejected':
      return 'danger';
    default:
      return 'muted';
  }
}

export type { PaymentMethod };

export async function placeOrder(addressId: string, paymentMethod: PaymentMethod, note?: string): Promise<CheckoutResult> {
  const { checkout } = await import('@customer/services/checkoutService');
  return checkout({ address_id: addressId, payment_method: paymentMethod, note });
}

export async function fetchOrders(status?: OrderStatus): Promise<Order[]> {
  return (await listOrders(status)).orders;
}

/** After delivery: rate the shop (shown on the shop page) and the rider. */
/** What is still open to rate on a delivered order: the shop always, the rider when one delivered it. */
export async function getRatingState(orderId: string): Promise<{ shopRated: boolean; riderRated: boolean; hasRider: boolean }> {
  const [r, o] = await Promise.all([
    sb().from('shop_reviews').select('id').eq('order_id', orderId).maybeSingle(),
    sb().from('shop_orders').select('rider_id, rider_rating').eq('id', orderId).maybeSingle(),
  ]);
  return { shopRated: !!r.data, riderRated: o.data?.rider_rating != null, hasRider: !!o.data?.rider_id };
}

export async function rateOrder(orderId: string, shopRating: number, comment?: string, riderRating?: number): Promise<void> {
  if (shopRating) await rpc('add_review', { p_order: orderId, p_rating: shopRating, p_comment: comment?.trim() || null });
  if (riderRating) await rpc('rate_rider', { p_order: orderId, p_rating: riderRating });
}
