// Payments for app orders: cash on delivery, or bank transfer with a
// screenshot that the shop checks. Built from the customer's own orders.
import { must, myId, rpc, sb, signedPhoto, uploadPhoto, type UploadFile } from '@shared/api/db';
import type { Dues, Payment, PaymentMethod } from '@customer/types/customerModels';

type Row = Record<string, any>;

function toPayment(o: Row): Payment {
  const total = Number(o.total_amount ?? 0) + Number(o.delivery_fee ?? 0);
  return {
    id: o.id,
    order_id: o.id,
    order_total: total,
    customer_id: o.customer_id,
    amount: total,
    method: o.payment_method ?? 'cod',
    status: o.status === 'delivered' ? 'paid' : o.status === 'cancelled' ? 'cancelled' : o.payment_receipt_path ? 'submitted' : 'pending',
    receipt_path: o.payment_receipt_path ?? null,
    created_at: o.created_at,
  };
}

const COLS = 'id, customer_id, status, total_amount, delivery_fee, payment_method, payment_receipt_path, created_at';

export async function paymentHistory(): Promise<Payment[]> {
  const rows = await must<Row[]>(sb().from('shop_orders').select(COLS).eq('channel', 'app').order('created_at', { ascending: false }).limit(100));
  return (rows ?? []).map(toPayment);
}

export async function paymentDues(): Promise<Dues> {
  const rows = await must<Row[]>(
    sb().from('shop_orders').select(COLS).eq('channel', 'app').in('status', ['pending', 'preparing', 'out_for_delivery']),
  );
  const unpaid = (rows ?? []).map((o) => ({ order_id: o.id, total_amount: Number(o.total_amount ?? 0) + Number(o.delivery_fee ?? 0), status: o.status }));
  return { unpaid_orders: unpaid, total_dues: unpaid.reduce((n, o) => n + o.total_amount, 0) };
}

export async function getPaymentReceiptUrl(orderId: string): Promise<string | null> {
  const o = await must<Row | null>(sb().from('shop_orders').select('payment_receipt_path').eq('id', orderId).maybeSingle());
  return signedPhoto('payment-receipts', o?.payment_receipt_path ?? null);
}

export async function getPayment(paymentId: string): Promise<Payment> {
  const o = await must<Row | null>(sb().from('shop_orders').select(COLS).eq('id', paymentId).maybeSingle());
  if (!o) throw new Error('This payment was not found.');
  return toPayment(o);
}

/** Bank transfer: send the screenshot of the payment to the shop. */
export async function createPayment(orderId: string, method: PaymentMethod, receipt?: UploadFile): Promise<Payment> {
  if (method !== 'bank_transfer') return getPayment(orderId);
  if (!receipt) throw new Error('A screenshot of the bank transfer is needed.');
  const uid = await myId();
  const path = await uploadPhoto('payment-receipts', `${uid}/${orderId}-${Date.now()}.jpg`, receipt.uri);
  await rpc('attach_payment_receipt', { p_order: orderId, p_path: path });
  return getPayment(orderId);
}
