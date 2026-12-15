// The cart is kept in the database (cart_items), so it follows the customer
// to another phone. Prices and stock always come from the live listings.
import { must, myId, sb } from '@shared/api/db';
import { getProduct, listAllProducts } from '@customer/services/marketplaceService';
import type { Cart, CartItem, Product } from '@customer/types/customerModels';

type Row = Record<string, any>;

function toItem(row: Row, p: Product | undefined): CartItem {
  const price = p?.final_price ?? 0;
  const qty = Number(row.quantity);
  return {
    id: row.id,
    product_id: row.product_id,
    manager_id: p?.manager?.id ?? null,
    area_manager_id: p?.manager?.id ?? null,
    product_name: p?.name ?? 'No longer on sale',
    quantity: qty,
    unit_price: price,
    line_total: Math.round(price * qty),
    expires_on: p?.expires_on ?? null,
    // an item that is no longer on sale shows as expired, so it cannot be bought
    freshness_days: p ? (p.freshness_days ?? 1) : -1,
  };
}

export async function getCart(): Promise<Cart> {
  const uid = await myId();
  const rows = await must<Row[]>(
    sb().from('cart_items').select('id, product_id, quantity, created_at').eq('user_id', uid).order('created_at'),
  );
  if (!rows?.length) return { items: [], total_items: 0, total_amount: 0 };
  const all = (await listAllProducts()).items;
  const byId = new Map(all.map((p) => [p.id as string, p]));
  const items = rows.map((r) => toItem(r, byId.get(r.product_id)));
  return {
    items,
    total_items: items.length,
    total_amount: items.filter((i) => (i.freshness_days ?? 0) >= 0).reduce((n, i) => n + i.line_total, 0),
  };
}

export async function addToCart(productId: string, quantity: number): Promise<CartItem> {
  if (!(quantity > 0)) throw new Error('Quantity must be more than 0.');
  const uid = await myId();
  const p = await getProduct(productId);
  if ((p.available_qty ?? 0) <= 0) throw new Error('This item is sold out.');
  const existing = await must<Row | null>(
    sb().from('cart_items').select('id, quantity').eq('user_id', uid).eq('product_id', productId).maybeSingle(),
  );
  const qty = Math.min((existing ? Number(existing.quantity) : 0) + quantity, p.available_qty ?? quantity);
  const row = await must<Row>(
    sb()
      .from('cart_items')
      .upsert({ user_id: uid, product_id: productId, quantity: qty }, { onConflict: 'user_id,product_id' })
      .select('id, product_id, quantity')
      .single(),
  );
  return toItem(row, p);
}

export async function updateCartItem(itemId: string, quantity: number): Promise<CartItem | null> {
  if (quantity < 0) throw new Error('Invalid quantity.');
  if (quantity === 0) {
    await removeCartItem(itemId);
    return null;
  }
  const row = await must<Row>(sb().from('cart_items').update({ quantity }).eq('id', itemId).select('id, product_id, quantity').single());
  const p = await getProduct(row.product_id).catch(() => undefined);
  return toItem(row, p);
}

export async function removeCartItem(itemId: string): Promise<void> {
  await must(sb().from('cart_items').delete().eq('id', itemId).select('id'));
}

export async function clearCart(): Promise<void> {
  const uid = await myId();
  await must(sb().from('cart_items').delete().eq('user_id', uid).select('id'));
}
