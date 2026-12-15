// Choosing a milk center. A farmer can sell to approved centers in their own
// city (the city in their farmer details). One open request at a time; the
// center accepts or declines with a reason, and the farmer is told either way.
import { must, rpc, sb, shopPhoto, myId } from '@shared/api/db';

export interface AreaManager {
  id: string;
  center_name: string;
  address: string;
  city: string;
  manager_name: string;
  phone: string;
  type?: string | null;
  shop_type?: string | null;
  is_verified?: boolean | null;
  has_iot_device?: boolean | null;
  photo_url?: string | null;
  shop_photo_url?: string | null;
  image_url?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  distance_km?: number | null;
  rating?: number | null;
  reviews?: number | null;
  farmers?: number | null;
  cow_rate?: number | null;
  buffalo_rate?: number | null;
  mixed_rate?: number | null;
  opening_hours?: string | null;
  my_request?: string | null;
  my_reason?: string | null;
}

export interface LinkedManager {
  id: string;
  center_name: string;
  city: string | null;
}

export interface ManagerRequest {
  id: string;
  /** pending, accepted, declined, cancelled or ended */
  status: string;
  note: string | null;
  reason: string | null;
  created_at: string | null;
  answered_at: string | null;
  manager: LinkedManager | null;
}

export interface CityInfo {
  city: string;
  manager_count: number;
}

type CenterRow = {
  id: string;
  center_name: string;
  city: string | null;
  address: string | null;
  cover_path: string | null;
  tagline: string | null;
  phone: string | null;
  opening_hours: string | null;
  rating: number | null;
  reviews: number | null;
  farmers: number | null;
  buffalo_rate: number | null;
  cow_rate: number | null;
  mixed_rate: number | null;
  since: string | null;
  my_request: string | null;
  my_reason: string | null;
};

async function centers(): Promise<CenterRow[]> {
  return (await rpc<CenterRow[]>('centers_for_farmer')) ?? [];
}

/** Farmers sell in their own city, so the list has that one city. */
export async function getCities(): Promise<CityInfo[]> {
  const uid = await myId();
  const fp = await must<{ city: string | null } | null>(
    sb().from('farmer_profiles').select('city').eq('user_id', uid).maybeSingle(),
  );
  const list = await centers();
  const city = fp?.city ?? list[0]?.city ?? '';
  if (!city) return [];
  return [{ city, manager_count: list.length }];
}

export async function getManagersByCity(city: string): Promise<AreaManager[]> {
  if (!city.trim()) throw new Error('Please add your city in your farm details first.');
  const list = await centers();
  return list.map((c) => {
    const photo = shopPhoto(c.cover_path);
    return {
      id: c.id,
      center_name: c.center_name,
      address: c.address ?? '',
      city: c.city ?? city,
      manager_name: c.center_name,
      phone: c.phone ?? '',
      type: 'milk_center',
      is_verified: true,
      has_iot_device: true,
      photo_url: photo,
      shop_photo_url: photo,
      image_url: photo,
      rating: c.rating,
      reviews: c.reviews,
      farmers: c.farmers,
      cow_rate: c.cow_rate,
      buffalo_rate: c.buffalo_rate,
      mixed_rate: c.mixed_rate,
      opening_hours: c.opening_hours,
      my_request: c.my_request,
      my_reason: c.my_reason,
    };
  });
}

function mapRequest(r: Record<string, any>): ManagerRequest {
  return {
    id: r.id,
    status: r.status === 'rejected' ? 'declined' : r.status,
    note: r.note ?? null,
    reason: r.reason ?? null,
    created_at: r.created_at ?? null,
    answered_at: r.answered_at ?? null,
    manager: r.area_managers
      ? { id: r.area_managers.id ?? r.area_manager_id, center_name: r.area_managers.center_name, city: r.area_managers.city ?? null }
      : r.area_manager_id
        ? { id: r.area_manager_id, center_name: 'Milk center', city: null }
        : null,
  };
}

/** Ask to sell milk to this center. */
export async function requestManager(areaManagerId: string, note?: string): Promise<ManagerRequest> {
  if (!areaManagerId) throw new Error('Please choose a center first.');
  await rpc('request_center', { p_center: areaManagerId, p_note: note && note.trim() ? note.trim().slice(0, 300) : null });
  const r = await getManagerRequest();
  if (!r) throw new Error('Your request was sent. Pull down to refresh.');
  return r;
}

/** The farmer's latest request (waiting, accepted or declined), or null. */
export async function getManagerRequest(): Promise<ManagerRequest | null> {
  const uid = await myId();
  const rows = await must<Record<string, any>[]>(
    sb()
      .from('farmer_requests')
      .select('id, status, note, reason, created_at, answered_at, area_manager_id, area_managers(id, center_name, city)')
      .eq('farmer_id', uid)
      .in('status', ['pending', 'accepted', 'rejected'])
      .order('created_at', { ascending: false })
      .limit(1),
  );
  const row = rows && rows[0];
  if (!row) return null;
  // an old accepted request only counts while the farmer still sells to that center
  if (row.status === 'accepted') {
    const home = await rpc<{ center: { id: string } | null }>('farmer_home').catch(() => null);
    if (!home?.center || home.center.id !== row.area_manager_id) return null;
  }
  return mapRequest(row);
}

export async function cancelManagerRequest(): Promise<void> {
  await rpc('cancel_center_request');
}

/** Stop selling to the current center (answer any waiting offer first). */
export async function leaveCenter(reason: string): Promise<void> {
  if (reason.trim().length < 5) throw new Error('Tell the center why you are leaving (a few words).');
  await rpc('leave_center', { p_reason: reason.trim().slice(0, 300) });
}

/** The farmer's own rating of a center, if they gave one. */
export async function getMyCenterRating(centerId: string): Promise<{ rating: number; comment: string | null } | null> {
  const uid = await myId();
  const { data } = await sb().from('center_reviews').select('rating, comment').eq('area_manager_id', centerId).eq('farmer_id', uid).maybeSingle();
  return data ? { rating: Number(data.rating), comment: data.comment ?? null } : null;
}

/** Rate a center 1 to 5 (one review per center; sending again changes it). */
export async function rateCenter(centerId: string, rating: number, comment?: string): Promise<void> {
  await rpc('rate_center', { p_center: centerId, p_rating: rating, p_comment: comment?.trim() || null });
}
