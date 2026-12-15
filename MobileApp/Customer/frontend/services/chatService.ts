// Chats in the app.
// 1. The ApnaDairy Assistant (AI): the same assistant the website has, now
//    with a guide for farmers, customers and riders.
// 2. Messages with a shop (direct, or about one order, where the rider joins).
//    The shop answers from the website; everyone gets a notification.
import { must, myId, niceError, rpc, sb } from '@shared/api/db';

export interface ChatReply {
  reply: string;
  demo: boolean;
}

// the last few turns go along with each question, so follow-up questions make sense
const history: { role: 'user' | 'assistant'; content: string }[] = [];

export async function askAssistant(message: string, _order_id?: string): Promise<ChatReply> {
  const text = message.trim();
  if (!text) throw new Error('Write a question first.');
  history.push({ role: 'user', content: text });
  while (history.length > 10) history.shift();
  const { data, error } = await sb().functions.invoke('support-bot', { body: { messages: history } });
  let out = data as { reply?: string; error?: string } | null;
  if (error) {
    // the function answers errors as { error } with a 4xx status
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') out = (await ctx.json()) as { reply?: string; error?: string };
    } catch {
      /* keep the generic message */
    }
  }
  const reply = typeof out?.reply === 'string' ? out.reply.trim() : '';
  if (!reply) {
    history.pop();
    throw new Error(out?.error ? niceError(out.error) : 'The assistant is not available right now. Please try again later.');
  }
  history.push({ role: 'assistant', content: reply });
  return { reply, demo: false };
}

export function resetAssistant(): void {
  history.length = 0;
}

export interface ManagerMessage {
  from: string;
  sender_role: string;
  text: string;
  created_at: string | null;
  id?: string;
  mine?: boolean;
}

type Row = Record<string, any>;

function mapMessages(rows: Row[], me: string): ManagerMessage[] {
  return rows.map((m) => {
    const role = m.sender_role === 'shop' ? 'manager' : m.sender_role;
    return { id: m.id, from: role, sender_role: role, text: m.body, created_at: m.created_at ?? null, mine: m.sender_id === me };
  });
}

/** Direct messages with one shop (not about an order). */
export async function getManagerMessages(managerId: string): Promise<ManagerMessage[]> {
  const me = await myId();
  const rows = await must<Row[]>(
    sb()
      .from('chat_messages')
      .select('id, sender_id, sender_role, body, created_at')
      .is('order_id', null)
      .eq('area_manager_id', managerId)
      .eq('customer_id', me)
      .order('created_at', { ascending: true })
      .limit(200),
  );
  return mapMessages(rows ?? [], me);
}

export async function sendManagerMessage(managerId: string, text: string): Promise<ManagerMessage[]> {
  if (!text.trim()) throw new Error('Write a message first.');
  await rpc('send_chat', { p_body: text.trim().slice(0, 1000), p_order: null, p_center: managerId, p_customer: null });
  return getManagerMessages(managerId);
}

/** Messages about one order: the customer, the shop and the rider. */
export async function getOrderMessages(orderId: string): Promise<ManagerMessage[]> {
  const me = await myId();
  const rows = await must<Row[]>(
    sb()
      .from('chat_messages')
      .select('id, sender_id, sender_role, body, created_at')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true })
      .limit(200),
  );
  return mapMessages(rows ?? [], me);
}

export async function sendOrderMessage(orderId: string, text: string): Promise<ManagerMessage[]> {
  if (!text.trim()) throw new Error('Write a message first.');
  await rpc('send_chat', { p_body: text.trim().slice(0, 1000), p_order: orderId, p_center: null, p_customer: null });
  return getOrderMessages(orderId);
}
