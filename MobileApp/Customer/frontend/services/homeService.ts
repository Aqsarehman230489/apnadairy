// Customer home screen: greeting, featured milk, nearby shops, offers.
import { myProfile, sb } from '@shared/api/db';
import { listAllProducts, listShops } from '@customer/services/marketplaceService';
import type { HomeFeed } from '@customer/types/customerModels';

export async function getHomeFeed(): Promise<HomeFeed> {
  const [me, catalogue, shops, unread] = await Promise.all([
    myProfile().catch(() => null),
    listAllProducts({ sort: 'newest' }).catch(() => ({ items: [] })),
    listShops().catch(() => []),
    sb().from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null),
  ]);
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const items = catalogue.items ?? [];
  return {
    greeting,
    customer_name: me?.full_name ?? null,
    is_verified: me?.status === 'active',
    featured: items.filter((p) => p.category === 'milk').slice(0, 8),
    nearby_managers: shops.slice(0, 10),
    value_picks: items.filter((p) => (p.discount_pct ?? 0) > 0).slice(0, 8),
    pending_dues: 0,
    unread_notifications: unread.count ?? 0,
  };
}
