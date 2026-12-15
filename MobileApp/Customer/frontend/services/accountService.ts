// The customer's account: profile, addresses, payments, complaints (ApnaDairy
// support tickets, which the shop also sees when they are about its order)
// and notifications. All of it is read from the one ApnaDairy database.
import { must, myId, myProfile, rpc, sb, signedPhoto, uploadPhoto, type UploadFile } from '@shared/api/db';
import { signOutReal } from '@shared/services/authService';
import * as addresses from '@customer/services/addressService';
import * as payments from '@customer/services/paymentService';

export interface CustomerProfile {
  id: string;
  auth_user_id?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  email?: string | null;
  phone?: string | null;
  role: string;
  verification_status: string;
  area_manager_id?: string | null;
  photo_url?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export async function getProfile(): Promise<CustomerProfile> {
  const me = await myProfile();
  const parts = (me.full_name ?? '').trim().split(/\s+/);
  return {
    id: me.id,
    auth_user_id: me.id,
    first_name: parts[0] ?? null,
    last_name: parts.slice(1).join(' ') || null,
    email: me.email,
    phone: me.phone,
    role: me.role,
    verification_status: me.status === 'active' ? 'approved' : me.status,
  };
}

/** Change the name or phone. */
export async function updateProfile(input: { first_name?: string; last_name?: string; phone?: string }): Promise<CustomerProfile> {
  const uid = await myId();
  const patch: Record<string, string> = { updated_at: new Date().toISOString() };
  const name = [input.first_name, input.last_name].filter((x) => x && x.trim()).join(' ').trim();
  if (name) patch.full_name = name;
  if (input.phone) patch.phone = input.phone.replace(/[^\d+]/g, '');
  await must(sb().from('profiles').update(patch).eq('id', uid).select('id'));
  return getProfile();
}

// ---------- addresses ----------
export interface Address {
  id: string;
  customer_id: string;
  label: string;
  recipient_name: string;
  phone: string;
  address_line: string;
  city: string;
  latitude?: number | null;
  longitude?: number | null;
  is_default?: boolean | null;
}

export interface AddressForm {
  label: string;
  recipient_name: string;
  phone: string;
  address_line: string;
  city: string;
  latitude?: number | null;
  longitude?: number | null;
  is_default?: boolean;
}

export function listAddresses(): Promise<Address[]> {
  return addresses.listAddresses();
}
export function createAddress(data: AddressForm): Promise<Address> {
  return addresses.createAddress(data);
}
export function updateAddress(id: string, data: Partial<AddressForm>): Promise<Address> {
  return addresses.updateAddress(id, data);
}
export function deleteAddress(id: string): Promise<void> {
  return addresses.deleteAddress(id);
}
export function setDefaultAddress(id: string): Promise<Address> {
  return addresses.setDefaultAddress(id);
}

// ---------- payments ----------
export interface PaymentRecord {
  id: string;
  order_id: string;
  order_total?: number | null;
  customer_id: string;
  amount: number;
  method: string;
  status: string;
  receipt_path?: string | null;
  created_at?: string | null;
}

export interface Dues {
  unpaid_orders: Array<{ order_id: string; total_amount: number; status: string }>;
  total_dues: number;
}

export function paymentHistory(): Promise<PaymentRecord[]> {
  return payments.paymentHistory();
}
export function paymentDues(): Promise<Dues> {
  return payments.paymentDues();
}

// ---------- complaints = support tickets ----------
export type ComplaintCategory = 'quality' | 'rider' | 'order' | 'payment';

export interface ComplaintMessage {
  sender: string;
  text: string;
  created_at?: string;
  photos?: string[];
}

export interface Complaint {
  id: string;
  customer_id: string;
  order_id?: string | null;
  category: string;
  subject: string;
  description: string;
  photo_path?: string | null;
  status: string;
  messages: ComplaintMessage[];
  created_at?: string | null;
  updated_at?: string | null;
}

type Row = Record<string, any>;

const TICKET_COLS =
  'id, opened_by, topic, subject, status, created_at, updated_at, shop_order_id, support_messages(side, body, created_at, photos)';

const SIDE: Record<string, string> = { user: 'customer', admin: 'support', seller: 'shop' };

function toComplaint(t: Row): Complaint {
  const msgs = ((t.support_messages ?? []) as Row[]).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const first = msgs[0];
  return {
    id: t.id,
    customer_id: t.opened_by,
    order_id: t.shop_order_id ?? null,
    category: t.topic === 'order' ? 'order' : t.topic,
    subject: t.subject,
    description: first?.body ?? '',
    photo_path: (first?.photos ?? [])[0] ?? null,
    status: t.status === 'answered' ? 'in_review' : t.status,
    messages: msgs.map((m) => ({ sender: SIDE[m.side] ?? m.side, text: m.body, created_at: m.created_at, photos: m.photos ?? [] })),
    created_at: t.created_at,
    updated_at: t.updated_at,
  };
}

export async function listComplaints(): Promise<Complaint[]> {
  const uid = await myId();
  const rows = await must<Row[]>(
    sb().from('support_tickets').select(TICKET_COLS).eq('opened_by', uid).order('updated_at', { ascending: false }).limit(50),
  );
  return (rows ?? []).map(toComplaint);
}

export async function getComplaint(id: string): Promise<Complaint> {
  const row = await must<Row | null>(sb().from('support_tickets').select(TICKET_COLS).eq('id', id).maybeSingle());
  if (!row) throw new Error('This complaint was not found.');
  return toComplaint(row);
}

const TOPIC: Record<string, string> = { quality: 'quality', rider: 'order', order: 'order', payment: 'payment' };

/** The app shows order numbers as "#5E1214A1" (the start of the id). Turn what the customer typed into the full id. */
async function resolveOrderId(typed?: string): Promise<string | null> {
  const v = (typed ?? '').trim().replace(/^#/, '').toLowerCase();
  if (!v) return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)) return v;
  const uid = await myId();
  const { data: rows } = await sb().from('shop_orders').select('id').eq('customer_id', uid).order('created_at', { ascending: false }).limit(200);
  const hit = (rows ?? []).find((r: { id: string }) => r.id.startsWith(v));
  if (!hit) throw new Error('We could not find that order number. Copy it from your Orders page, or leave it empty.');
  return hit.id;
}

/** A complaint about an order also goes to that shop, so it can answer. */
export async function createComplaint(
  data: { order_id?: string; category: ComplaintCategory; subject: string; description: string },
  photo?: UploadFile,
): Promise<Complaint> {
  const subject = data.subject.trim() || (data.category === 'rider' ? 'Problem with the rider' : 'Problem with my order');
  const orderId = await resolveOrderId(data.order_id);
  const id = await rpc<string>('open_ticket', {
    p_topic: TOPIC[data.category] ?? 'other',
    p_subject: subject.slice(0, 120),
    p_body: data.description.trim().slice(0, 2000),
    p_bulk_order_id: null,
    p_shop_order_id: orderId,
    p_center_id: null,
  });
  if (photo) {
    const uid = await myId();
    try {
      const path = await uploadPhoto('support-photos', `${id}/${uid}-${Date.now()}.jpg`, photo.uri);
      await rpc('add_ticket_photos', { p_ticket: id, p_paths: [path] });
    } catch {
      /* the complaint is sent; the photo can be added again in a reply */
    }
  }
  return getComplaint(id);
}

export async function postComplaintMessage(complaintId: string, text: string): Promise<ComplaintMessage[]> {
  await rpc('reply_ticket', { p_ticket: complaintId, p_body: text.trim() });
  return (await getComplaint(complaintId)).messages;
}

/** A short-lived link to a complaint photo. */
export function complaintPhotoUrl(path: string): Promise<string | null> {
  return signedPhoto('support-photos', path);
}

// ---------- notifications ----------
export interface AppNotification {
  id: string;
  customer_id: string;
  title: string;
  body?: string | null;
  kind: string;
  is_read: boolean;
  created_at?: string | null;
  link?: string | null;
}

export interface NotificationList {
  items: AppNotification[];
  unread_count: number;
  page: number;
  page_size: number;
}

export async function listNotifications(): Promise<NotificationList> {
  const rows = await must<Row[]>(
    sb().from('notifications').select('id, user_id, kind, title, body, link, created_at, read_at').order('created_at', { ascending: false }).limit(50),
  );
  const items: AppNotification[] = (rows ?? []).map((n) => ({
    id: n.id,
    customer_id: n.user_id,
    title: n.title,
    body: n.body,
    kind: n.kind,
    is_read: !!n.read_at,
    created_at: n.created_at,
    link: n.link ?? null,
  }));
  return { items, unread_count: items.filter((i) => !i.is_read).length, page: 1, page_size: 50 };
}

export async function markNotificationRead(id: string): Promise<AppNotification> {
  await rpc('mark_notifications_read', { p_ids: [id] });
  const n = (await listNotifications()).items.find((x) => x.id === id);
  if (!n) throw new Error('This notification was not found.');
  return n;
}

export async function markAllNotificationsRead(): Promise<{ marked: number }> {
  const before = (await listNotifications()).unread_count;
  await rpc('mark_notifications_read', { p_ids: null });
  return { marked: before };
}

export {
  getVerificationStatus,
  submitVerification,
  type VerificationStatus,
  type VerificationSubmitForm,
} from '@customer/services/verificationService';
export { getVerificationStatus as verificationStatus } from '@customer/services/verificationService';
import { uploadDocument } from '@customer/services/verificationService';
import type { DocType } from '@customer/services/verificationService';
export type { DocType };

export function uploadVerificationDocument(docType: DocType, file: UploadFile): Promise<{ path: string; doc_type: DocType }> {
  return uploadDocument(file.uri, file.name, file.mimeType, docType);
}

export async function logout(): Promise<{ logged_out: boolean }> {
  await signOutReal();
  return { logged_out: true };
}
