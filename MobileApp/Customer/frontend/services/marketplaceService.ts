// What customers can buy: fresh milk listings from milk centers (with the AI
// test of that milk) and dairy products from product sellers. Read from the
// same public views the website marketplace uses, so the app and the website
// always show the same items, prices and stock.
import { Platform } from 'react-native';
import { daysLeft, must, sb, shopPhoto } from '@shared/api/db';
import type { ManagerOut, Product, ProductList, ShopDetail, WishlistItem } from '@customer/types/customerModels';

export interface ProductFilters {
  category?: string;
  milk_type?: string;
  city?: string;
  min_price?: number;
  max_price?: number;
  q?: string;
  sort?: 'newest' | 'price_asc' | 'price_desc';
  page?: number;
  page_size?: number;
  shop_id?: string;
}

type Row = Record<string, any>;

export function shopOut(r: Row, idKey = 'shop_id'): ManagerOut {
  const photo = shopPhoto(r.cover_path);
  return {
    id: r[idKey] ?? null,
    center_name: r.shop_name ?? r.center_name ?? null,
    city: r.city ?? null,
    phone: r.phone ?? null,
    address: r.address ?? null,
    shop_type: r.seller_type ?? null,
    is_verified: true,
    has_iot_device: r.seller_type ? r.seller_type === 'milk_center' : true,
    photo_url: photo,
    shop_photo_url: photo,
    image_url: photo,
    latitude: r.latitude ?? null,
    longitude: r.longitude ?? null,
    rating: r.rating != null ? Number(r.rating) : null,
    review_count: r.review_count != null ? Number(r.review_count) : 0,
  };
}

const GRADE: Record<string, string> = { premium: 'Premium', fresh: 'Fresh', standard: 'Standard' };

function milkProduct(r: Row, water?: string | null): Product {
  const hours = r.hours_left != null ? Number(r.hours_left) : null;
  return {
    id: r.id,
    name: r.name ?? `Fresh ${r.milk_type} milk`,
    category: 'milk',
    milk_type: r.milk_type,
    unit: 'litre',
    price: Number(r.list_price ?? r.price_per_l),
    discount_pct: Number(r.discount_pct ?? 0),
    final_price: Number(r.price_per_l),
    stock_qty: Number(r.available_l ?? 0),
    listed_l: Number(r.available_l ?? 0),
    available_qty: Number(r.available_l ?? 0),
    made_on: r.tested_at ?? r.created_at ?? null,
    expires_on: r.expires_at ?? null,
    freshness_days: daysLeft(hours),
    freshness_category: GRADE[r.quality as string] ?? r.quality ?? null,
    ai_price: null,
    ai_reading: {
      grade: r.quality ?? null,
      model_quality: r.model_quality ?? null,
      freshness_score: r.freshness_score != null ? Number(r.freshness_score) : null,
      freshness_hours: r.model_shelf_left_h != null ? Number(r.model_shelf_left_h) : hours,
      spoilage_pct: r.spoilage_pct != null ? Number(r.spoilage_pct) : null,
      adulteration_risk: water === 'suspected' ? 'medium' : water === 'clear' ? 'low' : null,
      water_pct: null,
      temperature_c: r.test_temperature_c != null ? Number(r.test_temperature_c) : null,
      ph: r.test_ph != null ? Number(r.test_ph) : null,
      tested_at: r.tested_at ?? null,
    },
    is_available: Number(r.available_l ?? 0) > 0,
    description:
      r.description ??
      (r.pricing_mode === 'dynamic' && r.next_drop_at
        ? `Price drops as the milk gets older. Next drop: ${new Date(r.next_drop_at).toLocaleString()}.`
        : null),
    image_url: null,
    manager: shopOut(r),
  };
}

function otherProduct(r: Row): Product {
  const expires = r.expires_on ? new Date(`${r.expires_on}T23:59:59`) : null;
  const days = expires ? Math.floor((expires.getTime() - Date.now()) / 86400000) : null;
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    milk_type: r.milk_type ?? null,
    unit: r.unit,
    price: Number(r.list_price ?? r.price),
    discount_pct: Number(r.discount_pct ?? 0),
    final_price: Number(r.price),
    stock_qty: Number(r.available_qty ?? 0),
    available_qty: Number(r.available_qty ?? 0),
    made_on: r.made_on ?? null,
    expires_on: r.expires_on ?? null,
    freshness_days: days,
    freshness_category: null,
    ai_reading: null,
    is_available: Number(r.available_qty ?? 0) > 0,
    description: r.description ?? null,
    image_url: null,
    manager: shopOut(r),
  };
}

/** Every item on sale right now (milk first, then products). */
async function catalogue(shopId?: string): Promise<Product[]> {
  let milkQ = sb().from('public_listings').select('*');
  let waterQ = sb().from('marketplace_milk').select('id, water_check, test_ph, test_temperature_c');
  let prodQ = sb().from('marketplace_products').select('*');
  if (shopId) {
    milkQ = milkQ.eq('shop_id', shopId);
    waterQ = waterQ.eq('shop_id', shopId);
    prodQ = prodQ.eq('shop_id', shopId);
  }
  const [milk, water, prods] = await Promise.all([
    must<Row[]>(milkQ),
    must<Row[]>(waterQ).catch(() => [] as Row[]),
    must<Row[]>(prodQ),
  ]);
  const w = new Map((water ?? []).map((x) => [x.id as string, x]));
  return [
    ...(milk ?? []).map((r) => {
      const extra = w.get(r.id);
      return milkProduct({ ...r, test_ph: extra?.test_ph, test_temperature_c: extra?.test_temperature_c }, extra?.water_check ?? null);
    }),
    ...(prods ?? []).map(otherProduct),
  ];
}

function applyFilters(items: Product[], f: ProductFilters): Product[] {
  let out = items;
  if (f.category) out = out.filter((p) => (p.category ?? '').toLowerCase() === f.category!.toLowerCase());
  if (f.milk_type) out = out.filter((p) => (p.milk_type ?? '') === f.milk_type);
  if (f.city) out = out.filter((p) => (p.manager?.city ?? '').toLowerCase() === f.city!.toLowerCase());
  if (typeof f.min_price === 'number') out = out.filter((p) => (p.final_price ?? 0) >= f.min_price!);
  if (typeof f.max_price === 'number') out = out.filter((p) => (p.final_price ?? 0) <= f.max_price!);
  if (f.q && f.q.trim()) {
    const q = f.q.trim().toLowerCase();
    out = out.filter((p) =>
      [p.name, p.category, p.milk_type, p.manager?.center_name, p.manager?.city].some((x) => (x ?? '').toLowerCase().includes(q)),
    );
  }
  if (f.sort === 'price_asc') out = [...out].sort((a, b) => (a.final_price ?? 0) - (b.final_price ?? 0));
  else if (f.sort === 'price_desc') out = [...out].sort((a, b) => (b.final_price ?? 0) - (a.final_price ?? 0));
  else out = [...out].sort((a, b) => String(b.made_on ?? '').localeCompare(String(a.made_on ?? '')));
  return out;
}

export async function listProducts(filters: ProductFilters = {}): Promise<ProductList> {
  const all = applyFilters(await catalogue(filters.shop_id), filters);
  const page = filters.page ?? 1;
  const size = filters.page_size ?? 20;
  return { items: all.slice((page - 1) * size, page * size), total: all.length, page, page_size: size };
}

export async function listAllProducts(filters: Omit<ProductFilters, 'page' | 'page_size'> = {}): Promise<ProductList> {
  const items = applyFilters(await catalogue(filters.shop_id), filters);
  return { items, total: items.length, page: 1, page_size: items.length };
}

/** One shop with everything it sells. */
export async function getShop(managerId: string): Promise<ShopDetail> {
  const [shop, products] = await Promise.all([
    must<Row | null>(sb().from('public_shops').select('*').eq('id', managerId).maybeSingle()),
    catalogue(managerId),
  ]);
  return {
    manager: shop ? { ...shopOut(shop, 'id'), center_name: shop.center_name } : null,
    products,
    total: products.length,
  };
}

/** All shops (milk centers and product sellers), best rated first. */
export async function listShops(city?: string): Promise<ManagerOut[]> {
  let q = sb().from('public_shops').select('*').order('rating', { ascending: false, nullsFirst: false });
  if (city) q = q.eq('city', city);
  const rows = await must<Row[]>(q);
  return (rows ?? []).map((r) => ({ ...shopOut(r, 'id'), center_name: r.center_name }));
}

export async function getProduct(productId: string): Promise<Product> {
  const [milk, prod] = await Promise.all([
    must<Row | null>(sb().from('public_listings').select('*').eq('id', productId).maybeSingle()),
    must<Row | null>(sb().from('marketplace_products').select('*').eq('id', productId).maybeSingle()),
  ]);
  if (milk) {
    const extra = await must<Row | null>(
      sb().from('marketplace_milk').select('water_check, test_ph, test_temperature_c').eq('id', productId).maybeSingle(),
    ).catch(() => null);
    return milkProduct({ ...milk, test_ph: extra?.test_ph, test_temperature_c: extra?.test_temperature_c }, extra?.water_check ?? null);
  }
  if (prod) return otherProduct(prod);
  throw new Error('This item is no longer on sale.');
}

// ---------- wishlist: kept on this phone ----------

declare const require: { (id: string): any } | undefined;
const WISH_KEY = 'ad_wishlist';
let memWish: string[] = [];

async function wishStore(): Promise<{ get: () => Promise<string[]>; set: (ids: string[]) => Promise<void> }> {
  let secure: any = null;
  if (Platform.OS !== 'web') {
    try {
      secure = typeof require !== 'undefined' ? require('expo-secure-store') : null;
    } catch {
      secure = null;
    }
  }
  const ls = Platform.OS === 'web' && typeof localStorage !== 'undefined' ? localStorage : null;
  return {
    get: async () => {
      try {
        const raw = secure ? await secure.getItemAsync(WISH_KEY) : ls ? ls.getItem(WISH_KEY) : JSON.stringify(memWish);
        const ids = raw ? (JSON.parse(raw) as unknown) : [];
        return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
      } catch {
        return [];
      }
    },
    set: async (ids: string[]) => {
      const raw = JSON.stringify(ids.slice(0, 100));
      if (secure) await secure.setItemAsync(WISH_KEY, raw);
      else if (ls) ls.setItem(WISH_KEY, raw);
      else memWish = ids;
    },
  };
}

export async function listWishlist(): Promise<WishlistItem[]> {
  const store = await wishStore();
  const ids = await store.get();
  if (!ids.length) return [];
  const all = await catalogue();
  const byId = new Map(all.map((p) => [p.id as string, p]));
  return ids.map((id) => ({ id: `wishlist-${id}`, product_id: id, product: byId.get(id) ?? null, created_at: null }));
}

export async function addToWishlist(productId: string): Promise<WishlistItem> {
  const store = await wishStore();
  const ids = await store.get();
  if (!ids.includes(productId)) await store.set([productId, ...ids]);
  return { id: `wishlist-${productId}`, product_id: productId, product: null, created_at: new Date().toISOString() };
}

export async function removeFromWishlist(productId: string): Promise<void> {
  const store = await wishStore();
  await store.set((await store.get()).filter((id) => id !== productId));
}
