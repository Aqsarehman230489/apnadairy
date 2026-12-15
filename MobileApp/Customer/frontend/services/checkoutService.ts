// Placing orders. One order per shop (the database rule); a cart with items
// from two shops becomes two orders. Delivery is like InDrive: the shop posts
// the order, riders offer a fare, the shop picks one, and that fare is the
// delivery fee. The fee shown before ordering is only an estimate.
import { must, rpc, sb } from '@shared/api/db';
import { getAddress } from '@customer/services/addressService';
import { getOrder } from '@customer/services/orderService';
import { calculateDeliveryFee } from '@customer/services/deliveryFee';
import type { CheckoutResult, Order, PaymentMethod } from '@customer/types/customerModels';

export interface CheckoutInput {
  address_id: string;
  payment_method: PaymentMethod;
  note?: string;
  fulfilment_type?: 'pickup' | 'delivery';
  distance_km?: number | null;
  delivery_fee?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  items?: Array<{ product_id: string; quantity: number }>;
}

type Row = Record<string, any>;

/** Which shop sells each product (milk listings and dairy products). */
async function shopsOf(ids: string[]): Promise<Map<string, string>> {
  const [milk, prods] = await Promise.all([
    must<Row[]>(sb().from('public_listings').select('id, shop_id').in('id', ids)),
    must<Row[]>(sb().from('marketplace_products').select('id, shop_id').in('id', ids)),
  ]);
  return new Map([...(milk ?? []), ...(prods ?? [])].map((r) => [r.id as string, r.shop_id as string]));
}

export async function checkout(input: CheckoutInput, _idempotencyKey?: string): Promise<CheckoutResult> {
  const pickup = input.fulfilment_type === 'pickup';
  const address = input.address_id ? await getAddress(input.address_id) : null;
  if (!pickup && !address) throw new Error('Please select a delivery address.');
  const payment = input.payment_method === 'bank_transfer' ? 'bank_transfer' : 'cod';
  if (input.payment_method !== 'cod' && input.payment_method !== 'bank_transfer') {
    throw new Error('Choose cash on delivery or bank transfer.');
  }

  let items = input.items;
  if (!items) {
    const uid = (await sb().auth.getSession()).data.session?.user?.id;
    const rows = await must<Row[]>(sb().from('cart_items').select('product_id, quantity').eq('user_id', uid ?? ''));
    items = (rows ?? []).map((r) => ({ product_id: r.product_id, quantity: Number(r.quantity) }));
  }
  if (!items.length) throw new Error('Your cart is empty.');

  const shopOf = await shopsOf(items.map((i) => i.product_id));
  const groups = new Map<string, Array<{ listing_id: string; quantity: number }>>();
  for (const i of items) {
    const shop = shopOf.get(i.product_id);
    if (!shop) throw new Error('An item in your cart is no longer on sale. Remove it and try again.');
    if (!groups.has(shop)) groups.set(shop, []);
    groups.get(shop)!.push({ listing_id: i.product_id, quantity: i.quantity });
  }

  const addressText = pickup ? '' : [address!.address_line, address!.city].filter(Boolean).join(', ');
  const lat = pickup ? null : input.latitude ?? address?.latitude ?? null;
  const lng = pickup ? null : input.longitude ?? address?.longitude ?? null;
  const phone = address?.phone || (await sb().from('profiles').select('phone').eq('id', (await sb().auth.getSession()).data.session?.user?.id ?? '').maybeSingle()).data?.phone || null;

  const orders: Order[] = [];
  for (const [, lines] of groups) {
    const id = await rpc<string>('checkout_app_order', {
      p_items: lines,
      p_address: addressText,
      p_phone: phone,
      p_delivery_type: pickup ? 'pickup' : 'delivery',
      p_lat: lat,
      p_lng: lng,
      p_payment: payment,
      p_note: input.note?.trim().slice(0, 300) || null,
    });
    orders.push(await getOrder(id));
  }
  return { orders };
}

export interface DeliveryQuote {
  distance_km: number | null;
  delivery_fee: number | null;
  basis: 'road' | 'estimated' | 'unavailable';
}

/** An estimate from the straight distance; riders offer the real fare. */
export async function getDeliveryQuote(managerId: string, latitude: number, longitude: number): Promise<DeliveryQuote> {
  const shop = await must<Row | null>(sb().from('public_shops').select('latitude, longitude').eq('id', managerId).maybeSingle());
  const fee = calculateDeliveryFee(
    shop?.latitude != null && shop?.longitude != null ? { latitude: shop.latitude, longitude: shop.longitude } : null,
    { latitude, longitude },
  );
  if (!fee.available) return { distance_km: null, delivery_fee: null, basis: 'unavailable' };
  return { distance_km: fee.distanceKm, delivery_fee: fee.fee, basis: 'estimated' };
}
