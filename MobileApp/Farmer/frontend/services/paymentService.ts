// Payments the milk center sent the farmer. The farmer confirms that the
// money arrived, or says it did not; the center sees the answer at once.
import { must, rpc, sb } from '@shared/api/db';
import type { Payment } from '@farmer/types/farmerModels';

export interface PaymentRecord extends Payment {
  managerName: string;
  /** the database status: sent (waiting for the farmer), confirmed, disputed */
  rawStatus: 'sent' | 'confirmed' | 'disputed';
  reference: string | null;
  farmerNote: string | null;
  collections: number;
  answeredAt: string | null;
  /** ApnaDairy's decision on a disputed payment: paid, not_paid, or null while open */
  settledOutcome: 'paid' | 'not_paid' | null;
  /** when the payment was sent (full time, for putting the newest pop-up first) */
  createdAt: string;
}

export interface PaymentSummary {
  totalReceived: number;
  pending: number;
}

type Row = Record<string, any>;

const COLS =
  'id, amount, litres, collections, method, reference, status, receipt_no, farmer_note, created_at, answered_at, settled_outcome, area_managers(center_name)';

const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank transfer',
  bank_transfer: 'Bank transfer',
  easypaisa: 'Easypaisa',
  jazzcash: 'JazzCash',
};

function mapPayment(p: Row): PaymentRecord {
  const raw = (p.status ?? 'sent') as PaymentRecord['rawStatus'];
  const status: Payment['status'] = raw === 'confirmed' ? 'PAID' : raw === 'disputed' ? 'DISPUTED' : 'PENDING';
  const litres = Number(p.litres ?? 0);
  const amount = Number(p.amount ?? 0);
  return {
    id: String(p.id),
    purchaseRef: p.receipt_no ?? '',
    litres,
    ratePerLitre: litres > 0 ? Math.round((amount / litres) * 10) / 10 : 0,
    amount,
    method: METHOD[p.method as string] ?? (p.method ? String(p.method) : ''),
    status,
    date: (p.created_at ?? '').slice(0, 10),
    managerName: p.area_managers?.center_name ?? '',
    rawStatus: raw,
    reference: p.reference ?? null,
    farmerNote: p.farmer_note ?? null,
    collections: Number(p.collections ?? 0),
    answeredAt: p.answered_at ?? null,
    settledOutcome: p.settled_outcome ?? null,
    createdAt: p.created_at ?? '',
  };
}

export async function getPayments(): Promise<PaymentRecord[]> {
  const rows = await must<Row[]>(
    sb().from('farmer_payouts').select(COLS).order('created_at', { ascending: false }).limit(200),
  );
  return (rows ?? []).map(mapPayment);
}

export async function getPayment(id: string): Promise<PaymentRecord> {
  if (!id) throw new Error('The payment is not identified.');
  const row = await must<Row | null>(sb().from('farmer_payouts').select(COLS).eq('id', id).maybeSingle());
  if (!row) throw new Error('This payment was not found.');
  return mapPayment(row);
}

/** The money arrived. */
export async function confirmPayment(id: string): Promise<PaymentRecord> {
  await rpc('farmer_answer_payout', { p_id: id, p_confirm: true, p_note: null });
  return getPayment(id);
}

/** The money did not arrive (or not all of it); the note goes to the center and ApnaDairy. */
export async function disputePayment(id: string, note: string): Promise<PaymentRecord> {
  if (note.trim().length < 5) throw new Error('Write a few words about what is wrong with this payment.');
  await rpc('farmer_answer_payout', { p_id: id, p_confirm: false, p_note: note.trim().slice(0, 300) });
  return getPayment(id);
}

export async function getSummary(): Promise<PaymentSummary> {
  const payments = await getPayments();
  let totalReceived = 0;
  let pending = 0;
  for (const p of payments) {
    if (p.status === 'PAID') totalReceived += p.amount;
    else pending += p.amount;
  }
  return { totalReceived, pending };
}
