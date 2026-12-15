// Farmer notifications and complaints.
// Notifications are the same alerts the website shows (offers, payments,
// center answers, approval). Complaints are ApnaDairy support tickets, so
// the support team answers them from the website.
import { must, myId, rpc, sb } from '@shared/api/db';
import type { AppNotification, Complaint } from '@farmer/types/farmerModels';

type Row = Record<string, any>;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "15 Dec, 10:50 pm" in the phone's own time. */
function niceDate(v: string | null | undefined): string {
  const d = v ? new Date(v) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const h = d.getHours();
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

function mapNotification(n: Row): AppNotification {
  return {
    id: n.id,
    title: n.title,
    message: n.body ?? '',
    type: n.kind ?? 'info',
    date: niceDate(n.created_at),
    read: !!n.read_at,
  };
}

export async function getNotifications(): Promise<AppNotification[]> {
  const rows = await must<Row[]>(
    sb().from('notifications').select('id, kind, title, body, link, created_at, read_at').order('created_at', { ascending: false }).limit(50),
  );
  return (rows ?? []).map(mapNotification);
}

export async function markRead(id: string): Promise<void> {
  if (!id) throw new Error('The notification is not identified.');
  await rpc('mark_notifications_read', { p_ids: [id] });
}

export async function markAllRead(): Promise<void> {
  await rpc('mark_notifications_read', { p_ids: null });
}

// ---------- complaints = support tickets ----------
function topicFor(category: string): string {
  const c = category.toLowerCase();
  if (c.includes('pay') || category.includes('ادائیگی')) return 'payment';
  if (c.includes('app') || category.includes('ایپ')) return 'app';
  if (c.includes('quality') || c.includes('milk')) return 'quality';
  return 'other';
}

function mapTicket(t: Row): Complaint {
  const msgs = ((t.support_messages ?? []) as Row[]).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const first = msgs.find((m) => m.side === 'user') ?? msgs[0];
  const reply = [...msgs].reverse().find((m) => m.side === 'admin' || m.side === 'seller');
  const status: Complaint['status'] = t.status === 'resolved' ? 'RESOLVED' : t.status === 'answered' ? 'IN_REVIEW' : 'OPEN';
  return {
    id: t.id,
    category: t.subject ?? t.topic ?? '',
    message: first?.body ?? '',
    status,
    date: (t.created_at ?? '').slice(0, 10),
    adminReply: reply?.body ?? undefined,
  };
}

const TICKET_COLS = 'id, topic, subject, status, created_at, support_messages(body, side, created_at)';

export async function getComplaints(): Promise<Complaint[]> {
  const uid = await myId();
  const rows = await must<Row[]>(
    sb().from('support_tickets').select(TICKET_COLS).eq('opened_by', uid).order('created_at', { ascending: false }).limit(50),
  );
  return (rows ?? []).map(mapTicket);
}

export async function getComplaint(id: string): Promise<Complaint> {
  if (!id) throw new Error('The complaint is not identified.');
  const row = await must<Row | null>(sb().from('support_tickets').select(TICKET_COLS).eq('id', id).maybeSingle());
  if (!row) throw new Error('This complaint was not found.');
  return mapTicket(row);
}

export async function createComplaint(category: string, message: string): Promise<Complaint> {
  if (category.trim().length < 2) throw new Error('Please choose a category.');
  if (message.trim().length < 10) throw new Error('Please describe the problem in a little more detail.');
  const subject = category.trim().length >= 3 ? category.trim() : `${category.trim()} problem`;
  const id = await rpc<string>('open_ticket', {
    p_topic: topicFor(category),
    p_subject: subject.slice(0, 120),
    p_body: message.trim().slice(0, 2000),
    p_bulk_order_id: null,
    p_shop_order_id: null,
    p_center_id: null,
  });
  return getComplaint(id);
}

/** Add a message to an open complaint. */
export async function replyComplaint(id: string, message: string): Promise<void> {
  await rpc('reply_ticket', { p_ticket: id, p_body: message.trim() });
}
