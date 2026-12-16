// Riders, on the one ApnaDairy database.
//
// Sign up as a rider, add vehicle details and photos, send them to ApnaDairy.
// Once approved, go online. New deliveries in the rider's city appear; the
// rider offers a fare (like InDrive). The shop picks one rider. That rider
// then goes Picked up -> Arrived -> Delivered (with the customer's 4-digit
// code). In the app a "ride" is the order it carries, so ride id = order id.
import { must, myId, rpc, sb, signedPhoto, uploadPhoto } from '@shared/api/db';
import { signUpAccount, loginAny } from '@shared/services/authService';

export type RiderVerificationStatus = 'pending' | 'submitted' | 'approved' | 'rejected';

export interface RiderProfile {
  id: string;
  full_name: string | null;
  phone: string | null;
  whatsapp_number: string | null;
  email: string | null;
  bike_model: string | null;
  bike_plate: string | null;
  city: string | null;
  verification_status: RiderVerificationStatus;
  rejection_reason: string | null;
  photo_url?: string | null;
  avatar_url?: string | null;
  rating?: number | null;
  rating_count?: number | null;
  vehicle_type?: string | null;
  cnic?: string | null;
}

export interface FareFields {
  order_total?: number | null;
  ride_fare?: number | null;
  is_cod?: boolean | null;
  cash_to_collect?: number | null;
  items_summary?: string | null;
  item_image_url?: string | null;
}

export interface RiderMe {
  user_id: string;
  email: string | null;
  rider_profile: RiderProfile | null;
  verification_status: RiderVerificationStatus;
  has_active_ride: boolean;
  deliveries?: number;
  earned?: number;
  rating?: number | null;
}

export interface RiderDocument {
  doc_type: RiderDocType;
  path: string | null;
}

export type RiderDocType = 'bike_front' | 'bike_back' | 'bike_copy_front' | 'bike_copy_back' | 'cnic_front' | 'cnic_back' | 'selfie';

export const RIDER_DOC_TYPES: RiderDocType[] = ['bike_front', 'bike_back', 'bike_copy_front', 'bike_copy_back', 'cnic_front', 'cnic_back', 'selfie'];

// the app's names for the photos -> the database's names
const DOC_DB: Record<RiderDocType, string> = {
  bike_front: 'bike_front',
  bike_back: 'bike_back',
  bike_copy_front: 'bike_papers_front',
  bike_copy_back: 'bike_papers_back',
  cnic_front: 'cnic_front',
  cnic_back: 'cnic_back',
  selfie: 'selfie',
};
const DOC_APP: Record<string, RiderDocType> = Object.fromEntries(Object.entries(DOC_DB).map(([a, d]) => [d, a as RiderDocType]));

export interface RiderRide extends FareFields {
  id: string;
  order_id: string | null;
  delivery_id: string | null;
  status: 'accepted' | 'picked_up' | 'on_the_way' | 'delivered' | 'cancelled';
  customer_name: string | null;
  customer_phone: string | null;
  pickup_address: string | null;
  delivery_address: string | null;
  total_amount: number;
  payment_method: string | null;
  created_at: string | null;
  accepted_at: string | null;
  picked_up_at: string | null;
  delivered_at: string | null;
  delivery_code?: string | null;
  customer_latitude?: number | null;
  customer_longitude?: number | null;
  pickup_latitude?: number | null;
  pickup_longitude?: number | null;
  shop_latitude?: number | null;
  shop_longitude?: number | null;
  distance_km?: number | null;
  delivery_fee?: number | null;
  live_latitude?: number | null;
  live_longitude?: number | null;
  live_updated_at?: string | null;
  shop_name?: string | null;
  shop_phone?: string | null;
  note?: string | null;
  rider_rating?: number | null;
}

export interface IncomingRequest extends FareFields {
  total_amount?: number | null;
  payment_method?: string | null;
  order_id: string;
  order_number: number | null;
  customer_name: string | null;
  pickup_address: string | null;
  drop_address: string | null;
  distance_km: number | null;
  delivery_fee: number | null;
  pickup_latitude?: number | null;
  pickup_longitude?: number | null;
  shop_latitude?: number | null;
  shop_longitude?: number | null;
  drop_latitude?: number | null;
  drop_longitude?: number | null;
  customer_latitude?: number | null;
  customer_longitude?: number | null;
  items_summary: string | null;
  created_at: string | null;
  /** InDrive offers */
  job_id: string;
  shop_name: string | null;
  suggested_fare: number | null;
  my_offer: { fare: number; eta_min: number | null; status: string } | null;
  other_offers: number;
}

export interface AvailableRide extends FareFields {
  delivery_id: string;
  distance_km?: number | null;
  delivery_fee?: number | null;
  order_id: string | null;
  customer_name: string | null;
  pickup_address: string | null;
  delivery_address: string | null;
  total_amount: number;
  payment_method: string | null;
  created_at: string | null;
}

export interface RiderPerformance {
  delivered_count: number;
  active_count: number;
  cancelled_count: number;
  available_count: number;
  delivered_order_value: number;
  earned?: number;
  rating?: number | null;
}

export interface RiderMessage {
  from: string;
  sender_role?: string | null;
  text: string;
  created_at: string | null;
  mine?: boolean;
}

export interface RiderNotificationItem {
  id: string;
  ride_id: string | null;
  order_id: string | null;
  type: 'assigned' | 'accepted' | 'picked_up' | 'delivered' | 'cancelled';
  title: string;
  message: string;
  created_at: string | null;
}

type Row = Record<string, any>;

export function digitsOnly(v: string): string {
  return v.replace(/\D/g, '');
}

export function isPakistaniMobile(v: string): boolean {
  return /^03\d{9}$/.test(digitsOnly(v));
}

function km(aLat?: number | null, aLng?: number | null, bLat?: number | null, bLng?: number | null): number | null {
  if (aLat == null || aLng == null || bLat == null || bLng == null) return null;
  const r = (d: number) => (d * Math.PI) / 180;
  const x = Math.sin(r(bLat - aLat) / 2) ** 2 + Math.cos(r(aLat)) * Math.cos(r(bLat)) * Math.sin(r(bLng - aLng) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(x)) * 10) / 10;
}

// ---------- account ----------
export async function signupRider(name: string, email: string, password: string, phone = '', city = ''): Promise<void> {
  await signUpAccount({ role: 'rider', name, email, phone, password, city });
}

export async function loginRider(email: string, password: string): Promise<void> {
  const { role } = await loginAny(email, password);
  if (role !== 'rider') throw new Error('This account is not a rider account.');
}

interface MeRow {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  status: string;
  profile: Row | null;
  documents: Array<{ doc_type: string; path: string }>;
  deliveries: number;
  rating: number | null;
  earned: number;
}

function verification(me: MeRow): RiderVerificationStatus {
  if (me.status === 'active') return 'approved';
  if (me.status === 'rejected') return 'rejected';
  return me.profile?.docs_submitted_at ? 'submitted' : 'pending';
}

export async function getRiderMe(): Promise<RiderMe> {
  const me = await rpc<MeRow>('rider_me');
  const p = me.profile;
  const status = verification(me);
  const photo = p?.photo_path ? await signedPhoto('rider-docs', p.photo_path).catch(() => null) : null;
  // the profile counts as done once the details were sent for approval
  const done = !!p && (!!p.docs_submitted_at || me.status === 'active' || me.status === 'rejected');
  const active = await rpc<Row[]>('rider_active').catch(() => [] as Row[]);
  return {
    user_id: me.id,
    email: me.email,
    rider_profile:
      p && done
        ? {
            id: me.id,
            full_name: me.full_name,
            phone: me.phone,
            whatsapp_number: p.whatsapp ?? null,
            email: me.email,
            bike_model: p.vehicle_model ?? null,
            bike_plate: p.vehicle_plate ?? null,
            city: p.city ?? null,
            verification_status: status,
            rejection_reason: p.rejection_reason ?? null,
            photo_url: photo,
            avatar_url: photo,
            rating: me.rating,
            rating_count: me.deliveries,
            vehicle_type: p.vehicle_type ?? null,
            cnic: p.cnic ?? null,
          }
        : null,
    verification_status: status,
    has_active_ride: (active ?? []).length > 0,
    deliveries: me.deliveries,
    earned: Number(me.earned ?? 0),
    rating: me.rating,
  };
}

/** The saved details, even before they are sent (to fill the forms). */
export async function getRiderDraft(): Promise<Partial<RiderProfile>> {
  const me = await rpc<MeRow>('rider_me');
  const p = me.profile ?? {};
  return {
    full_name: me.full_name,
    phone: me.phone,
    whatsapp_number: p.whatsapp ?? null,
    bike_model: p.vehicle_model ?? null,
    bike_plate: p.vehicle_plate ?? null,
    city: p.city ?? null,
    vehicle_type: p.vehicle_type ?? 'bike',
    cnic: p.cnic ?? null,
  };
}

/** Save some of the details; the rest stay as they were. */
export async function saveRiderProfile(body: {
  full_name?: string;
  phone?: string;
  whatsapp_number?: string;
  bike_model?: string;
  bike_plate?: string;
  city?: string;
  vehicle_type?: 'bike' | 'loader' | 'car';
  cnic?: string;
}): Promise<RiderProfile> {
  if (body.phone !== undefined && !isPakistaniMobile(body.phone)) throw new Error('Enter a valid phone number (03XXXXXXXXX).');
  if (body.whatsapp_number !== undefined && body.whatsapp_number.trim() && !isPakistaniMobile(body.whatsapp_number)) {
    throw new Error('Enter a valid WhatsApp number (03XXXXXXXXX).');
  }
  const cur = await getRiderDraft();
  await rpc('save_rider_profile', {
    p_full_name: (body.full_name ?? cur.full_name ?? '').trim(),
    p_phone: digitsOnly(body.phone ?? cur.phone ?? ''),
    p_city: (body.city ?? cur.city ?? '').trim() || null,
    p_whatsapp: body.whatsapp_number !== undefined ? digitsOnly(body.whatsapp_number) || null : cur.whatsapp_number ?? null,
    p_vehicle_type: body.vehicle_type ?? cur.vehicle_type ?? 'bike',
    p_vehicle_model: (body.bike_model ?? cur.bike_model ?? '').trim() || null,
    p_vehicle_plate: (body.bike_plate ?? cur.bike_plate ?? '').trim() || null,
    p_cnic: (body.cnic ?? cur.cnic ?? '') || null,
  });
  const me = await getRiderMe();
  const d = await getRiderDraft();
  return (
    me.rider_profile ?? {
      id: me.user_id,
      full_name: d.full_name ?? null,
      phone: d.phone ?? null,
      whatsapp_number: d.whatsapp_number ?? null,
      email: me.email,
      bike_model: d.bike_model ?? null,
      bike_plate: d.bike_plate ?? null,
      city: d.city ?? null,
      verification_status: me.verification_status,
      rejection_reason: null,
    }
  );
}

export async function uploadRiderDocument(uri: string, _name: string, _mimeType: string, docType: RiderDocType): Promise<RiderDocument> {
  const uid = await myId();
  const path = await uploadPhoto('rider-docs', `${uid}/${DOC_DB[docType]}-${Date.now()}.jpg`, uri);
  await rpc('add_rider_document', { p_type: DOC_DB[docType], p_path: path });
  return { doc_type: docType, path };
}

export async function listRiderDocuments(): Promise<RiderDocument[]> {
  const me = await rpc<MeRow>('rider_me');
  return (me.documents ?? []).filter((d) => DOC_APP[d.doc_type]).map((d) => ({ doc_type: DOC_APP[d.doc_type], path: d.path }));
}

export async function submitRiderVerification(): Promise<{ status: string }> {
  await rpc('submit_rider');
  return { status: 'submitted' };
}

// ---------- rides (orders this rider carries) ----------
function rideStatus(o: Row): RiderRide['status'] {
  if (o.status === 'delivered') return 'delivered';
  if (o.status === 'cancelled') return 'cancelled';
  if (o.rider_step === 'arrived') return 'on_the_way';
  if (o.rider_step === 'picked_up') return 'picked_up';
  return 'accepted';
}

function toRide(o: Row): RiderRide {
  const items = Array.isArray(o.items)
    ? (o.items as Row[]).map((i) => `${Number(i.quantity)} ${i.unit === 'litre' ? 'L' : i.unit} ${i.name}`).join(', ')
    : null;
  const total = Number(o.total_amount ?? 0);
  const fee = o.delivery_fee != null ? Number(o.delivery_fee) : null;
  const cod = (o.payment_method ?? 'cod') === 'cod';
  return {
    id: o.order_id,
    order_id: o.order_id,
    delivery_id: o.order_id,
    status: rideStatus(o),
    customer_name: o.customer_name ?? null,
    customer_phone: o.customer_phone ?? null,
    pickup_address: [o.shop_name, o.shop_address].filter(Boolean).join(', ') || null,
    delivery_address: o.delivery_address ?? null,
    total_amount: total,
    payment_method: o.payment_method ?? 'cod',
    created_at: o.created_at ?? null,
    accepted_at: null,
    picked_up_at: o.picked_up_at ?? null,
    delivered_at: o.delivered_at ?? null,
    delivery_code: null,
    customer_latitude: o.customer_lat ?? null,
    customer_longitude: o.customer_lng ?? null,
    pickup_latitude: o.shop_lat ?? null,
    pickup_longitude: o.shop_lng ?? null,
    shop_latitude: o.shop_lat ?? null,
    shop_longitude: o.shop_lng ?? null,
    distance_km: km(o.shop_lat, o.shop_lng, o.customer_lat, o.customer_lng),
    delivery_fee: fee,
    order_total: total,
    ride_fare: fee,
    is_cod: cod,
    cash_to_collect: cod ? total + (fee ?? 0) : 0,
    items_summary: items,
    shop_name: o.shop_name ?? null,
    shop_phone: o.shop_phone ?? null,
    note: o.note ?? null,
    rider_rating: o.rider_rating ?? null,
  };
}

/** All deliveries the rider is carrying, newest first (a new job must not hide behind an older one). */
export async function getActiveRides(): Promise<RiderRide[]> {
  const rows = await rpc<Row[]>('rider_active');
  return (rows ?? []).map(toRide).reverse();
}

export async function getActiveRide(): Promise<RiderRide | null> {
  const rides = await getActiveRides();
  return rides[0] ?? null;
}

export async function listRides(): Promise<RiderRide[]> {
  const [active, done] = await Promise.all([rpc<Row[]>('rider_active'), rpc<Row[]>('rider_history')]);
  return [...(active ?? []).map(toRide), ...(done ?? []).map(toRide)];
}

export async function setRiderAvailability(online: boolean): Promise<{ online: boolean }> {
  await rpc('set_rider_online', { p_online: online });
  return { online };
}

/** Is the rider online right now (saved in the database). */
export async function getRiderOnline(): Promise<boolean> {
  const me = await rpc<MeRow>('rider_me');
  return !!me.profile?.online;
}

// ---------- new deliveries and fare offers ----------
const dismissed = new Set<string>();

export async function listIncomingRequests(): Promise<IncomingRequest[]> {
  const rows = await rpc<Row[]>('rider_jobs');
  return (rows ?? [])
    .filter((j) => !dismissed.has(j.order_id) || j.my_offer)
    .map((j) => {
      const total = Number(j.total_amount ?? 0);
      const cod = (j.payment_method ?? 'cod') === 'cod';
      const fare = j.my_offer?.fare != null ? Number(j.my_offer.fare) : j.suggested_fare != null ? Number(j.suggested_fare) : null;
      return {
        order_id: j.order_id,
        order_number: null,
        customer_name: null,
        pickup_address: [j.shop_name, j.shop_address].filter(Boolean).join(', ') || null,
        drop_address: j.delivery_address ?? null,
        distance_km: km(j.shop_lat, j.shop_lng, j.customer_lat, j.customer_lng),
        delivery_fee: fare,
        pickup_latitude: j.shop_lat ?? null,
        pickup_longitude: j.shop_lng ?? null,
        shop_latitude: j.shop_lat ?? null,
        shop_longitude: j.shop_lng ?? null,
        drop_latitude: j.customer_lat ?? null,
        drop_longitude: j.customer_lng ?? null,
        customer_latitude: j.customer_lat ?? null,
        customer_longitude: j.customer_lng ?? null,
        items_summary: j.items ?? null,
        created_at: j.created_at ?? null,
        total_amount: total,
        payment_method: j.payment_method ?? 'cod',
        order_total: total,
        ride_fare: fare,
        is_cod: cod,
        cash_to_collect: cod ? total + (fare ?? 0) : 0,
        job_id: j.job_id,
        shop_name: j.shop_name ?? null,
        suggested_fare: j.suggested_fare != null ? Number(j.suggested_fare) : null,
        my_offer: j.my_offer ? { fare: Number(j.my_offer.fare), eta_min: j.my_offer.eta_min ?? null, status: j.my_offer.status } : null,
        other_offers: Number(j.offers ?? 0) - (j.my_offer?.status === 'offered' ? 1 : 0),
      };
    });
}

/** Offer to carry this order for a fare; the shop picks one rider. */
export async function offerFare(jobId: string, fare: number, etaMin?: number | null): Promise<void> {
  if (!(fare >= 30)) throw new Error('Offer at least Rs 30.');
  await rpc('offer_fare', { p_job: jobId, p_fare: Math.round(fare), p_eta_min: etaMin ?? null });
}

/** Take back an offer the shop has not picked yet. */
export async function withdrawFare(jobId: string): Promise<void> {
  await rpc('withdraw_fare', { p_job: jobId });
}

/** Older "accept" button: offers the shop's suggested fare. */
export async function acceptIncomingRequest(orderId: string): Promise<RiderRide> {
  const job = (await listIncomingRequests()).find((j) => j.order_id === orderId);
  if (!job) throw new Error('This delivery is no longer open.');
  await offerFare(job.job_id, job.suggested_fare ?? 150);
  throw new Error('Your offer was sent. The shop picks one rider; you will get a notification if it is you.');
}

/** Hide a delivery from the list (and take back any offer on it). */
export async function declineIncomingRequest(orderId: string): Promise<void> {
  dismissed.add(orderId);
  const job = (await listIncomingRequests().catch(() => [] as IncomingRequest[])).find((j) => j.order_id === orderId);
  if (job?.my_offer?.status === 'offered') await withdrawFare(job.job_id);
}

// ---------- delivering ----------
const STEP: Record<string, string> = { picked_up: 'picked_up', on_the_way: 'arrived', delivered: 'delivered' };

export async function updateRideStatus(
  rideId: string,
  status: 'picked_up' | 'on_the_way' | 'delivered' | 'cancelled',
  opts: { delivery_code?: string; cancel_reason?: string; latitude?: number; longitude?: number } = {},
): Promise<RiderRide> {
  if (status === 'cancelled') {
    await rpc('rider_cannot_deliver', { p_order: rideId, p_reason: opts.cancel_reason ?? 'Cannot deliver' });
    const before = (await listRides().catch(() => [] as RiderRide[])).find((r) => r.id === rideId);
    return { ...(before ?? ({ id: rideId, order_id: rideId, delivery_id: rideId } as RiderRide)), status: 'cancelled' };
  }
  const msg = await rpc<string | null>('rider_step', {
    p_order: rideId,
    p_step: STEP[status],
    p_code: opts.delivery_code ?? null,
    p_lat: opts.latitude ?? null,
    p_lng: opts.longitude ?? null,
  });
  if (msg) throw new Error(msg);
  const ride = (await listRides()).find((r) => r.id === rideId);
  if (!ride) throw new Error('This delivery was not found.');
  return ride;
}

export async function postRideLocation(_rideId: string, latitude: number, longitude: number): Promise<void> {
  await rpc('set_rider_location', { p_lat: latitude, p_lng: longitude });
}

// ---------- chat about the order (customer, shop and rider) ----------
export interface RideChatThread {
  messages: RiderMessage[];
  closed: boolean;
}

export async function getRideMessages(rideId: string): Promise<RideChatThread> {
  const me = await myId();
  const [rows, order] = await Promise.all([
    must<Row[]>(
      sb().from('chat_messages').select('id, sender_id, sender_role, body, created_at').eq('order_id', rideId).order('created_at').limit(200),
    ),
    must<Row | null>(sb().from('shop_orders').select('status').eq('id', rideId).maybeSingle()),
  ]);
  return {
    messages: (rows ?? []).map((m) => ({
      from: m.sender_role === 'shop' ? 'manager' : m.sender_role,
      sender_role: m.sender_role === 'shop' ? 'manager' : m.sender_role,
      text: m.body,
      created_at: m.created_at,
      mine: m.sender_id === me,
    })),
    closed: !order || order.status === 'delivered' || order.status === 'cancelled',
  };
}

export async function sendRideMessage(rideId: string, text: string): Promise<RiderMessage[]> {
  if (!text.trim()) throw new Error('Write a message first.');
  await rpc('send_chat', { p_body: text.trim().slice(0, 1000), p_order: rideId, p_center: null, p_customer: null });
  return (await getRideMessages(rideId)).messages;
}

// ---------- numbers and alerts ----------
export async function getRiderPerformance(): Promise<RiderPerformance> {
  const [rides, me, jobs] = await Promise.all([
    listRides(),
    rpc<MeRow>('rider_me'),
    rpc<Row[]>('rider_jobs').catch(() => [] as Row[]),
  ]);
  const delivered = rides.filter((r) => r.status === 'delivered');
  return {
    delivered_count: delivered.length,
    active_count: rides.filter((r) => r.status !== 'delivered' && r.status !== 'cancelled').length,
    cancelled_count: rides.filter((r) => r.status === 'cancelled').length,
    available_count: (jobs ?? []).length,
    delivered_order_value: delivered.reduce((n, r) => n + r.total_amount, 0),
    earned: Number(me.earned ?? 0),
    rating: me.rating,
  };
}

const KIND_TYPE: Record<string, RiderNotificationItem['type']> = {
  ride_assigned: 'assigned',
  ride_request: 'assigned',
  ride_not_selected: 'cancelled',
  ride_cancelled: 'cancelled',
  rider_approved: 'accepted',
  rider_rejected: 'cancelled',
};

export async function listRiderNotifications(): Promise<RiderNotificationItem[]> {
  const rows = await must<Row[]>(
    sb().from('notifications').select('id, kind, title, body, link, created_at').order('created_at', { ascending: false }).limit(50),
  );
  return (rows ?? []).map((n) => ({
    id: n.id,
    ride_id: null,
    order_id: null,
    type: KIND_TYPE[n.kind] ?? 'accepted',
    title: n.title,
    message: n.body ?? '',
    created_at: n.created_at,
  }));
}
