// Monthly (permanent) milk plans are not part of ApnaDairy yet. The screens
// stay, and say so, until the shops can offer plans on the website.
export type Cycle = '15' | '30';

export interface PermanentRequest {
  id: string;
  customer_id: string;
  cycle: string;
  status: string;
  start_date?: string | null;
  end_date?: string | null;
  daily_quantity_l?: number | null;
  rejection_reason?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface LedgerEntry {
  id: string;
  entry_type: string;
  amount: number;
  ref?: string | null;
  created_at?: string | null;
}

export interface Ledger {
  entries: LedgerEntry[];
  balance: number;
}

export const PLANS_COMING_SOON = 'Monthly milk plans are coming soon. For now, order whenever you need milk.';

export async function getPermanentStatus(): Promise<PermanentRequest | { status: 'none' }> {
  return { status: 'none' };
}

export async function requestPermanent(_cycle: Cycle, _daily_quantity_l: number, _start_date: string): Promise<PermanentRequest> {
  throw new Error(PLANS_COMING_SOON);
}

export async function getLedger(): Promise<Ledger> {
  return { entries: [], balance: 0 };
}
