// The farmer's milk at the center: each can the center tested and priced.
//
// The milk center records the milk on the website (the device test and the
// AI price happen there). The farmer sees each row here and answers the
// price offer within 2 hours with decide_collection. Rows come straight from
// milk_collections; the database only returns the farmer's own milk.
import { must, rpc, sb } from '@shared/api/db';

export interface StartSaleResult {
  sale_id: string;
}

export interface SaleOffer {
  sale_id: string;
  quantity_l: number;
  freshness_score: number;
  discount_pct: number;
  price_per_l: number;
  total_amount: number;
}

export interface AcceptSaleResult {
  receipt_no: string;
  total_amount: number;
}

export interface SaleRecord {
  id: string;
  quantity_l: number;
  price_per_l: number | null;
  total_amount: number | null;
  freshness_score: number | null;
  status: string;
  created_at: string;
  decided_at: string | null;
  collected_at: string | null;
  receipt_no: string | null;
  farmer_name: string | null;
  manager_name: string | null;
  manager_id?: string | null;
  milk_type?: string | null;
  shift?: string | null;
  reject_reason?: string | null;
  expires_at?: string | null;
  temperature_c?: number | null;
  ph?: number | null;
  ec_ms?: number | null;
  tds_ppm?: number | null;
  quality?: string | null;
  freshness_hours?: number | null;
  adulteration_risk?: string | null;
  spoilage_risk?: string | null;
  ai_price_per_l?: number | null;
  device_serial?: string | null;
  payment?: string | null;
  reading_at?: string | null;
  ai_decision?: 'accept' | 'process_soon' | 'hold' | 'retest' | 'reject' | null;
  ai_reason?: string | null;
  water_pct?: number | null;
}

const OFFER_HOURS = 2;

const COLS =
  'id, area_manager_id, milk_type, shift, quantity_l, collected_at, temperature_c, ph, ec_ms, tds_ppm, ' +
  'device_serial, quality, freshness_hours, adulteration_risk, spoilage_risk, ai_price_per_l, price_per_l, total_amount, ' +
  'status, decided_at, reject_reason, payment, reading_at, freshness_score, receipt_no, final_decision, final_reason, ' +
  'estimated_water_pct, voided_at, area_managers(center_name)';

const DECISION: Record<string, SaleRecord['ai_decision']> = {
  ACCEPT: 'accept',
  ACCEPT_PROCESS_SOON: 'process_soon',
  HOLD: 'hold',
  RETEST: 'retest',
  REJECT: 'reject',
};

type Row = Record<string, any>;

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** An offer older than 2 hours is closed, even before the center tidies it. */
export function offerExpired(r: Pick<SaleRecord, 'status' | 'collected_at'>): boolean {
  if (r.status !== 'offered' || !r.collected_at) return false;
  return Date.now() - new Date(r.collected_at).getTime() > OFFER_HOURS * 3600 * 1000;
}

function mapRow(r: Row): SaleRecord {
  const collected = r.collected_at ?? null;
  const rec: SaleRecord = {
    id: r.id,
    quantity_l: num(r.quantity_l) ?? 0,
    price_per_l: num(r.price_per_l),
    total_amount: num(r.total_amount),
    freshness_score: num(r.freshness_score),
    status: r.status,
    created_at: collected ?? '',
    decided_at: r.decided_at ?? null,
    collected_at: collected,
    receipt_no: r.receipt_no ?? null,
    farmer_name: null,
    manager_name: r.area_managers?.center_name ?? null,
    manager_id: r.area_manager_id ?? null,
    milk_type: r.milk_type ?? null,
    shift: r.shift ?? null,
    reject_reason: r.reject_reason ?? null,
    expires_at: collected ? new Date(new Date(collected).getTime() + OFFER_HOURS * 3600 * 1000).toISOString() : null,
    temperature_c: num(r.temperature_c),
    ph: num(r.ph),
    ec_ms: num(r.ec_ms),
    tds_ppm: num(r.tds_ppm),
    quality: r.quality ?? null,
    freshness_hours: num(r.freshness_hours),
    adulteration_risk: r.adulteration_risk ?? null,
    spoilage_risk: r.spoilage_risk ?? null,
    ai_price_per_l: num(r.ai_price_per_l),
    device_serial: r.device_serial ?? null,
    payment: r.payment ?? null,
    reading_at: r.reading_at ?? null,
    ai_decision: r.final_decision ? DECISION[r.final_decision] ?? null : null,
    ai_reason: r.final_reason ?? null,
    water_pct: num(r.estimated_water_pct),
  };
  if (offerExpired(rec) || (rec.status === 'rejected' && /^offer expired/i.test(rec.reject_reason ?? ''))) {
    rec.status = 'expired';
  }
  return rec;
}

/** The farmer's milk, newest first. */
export async function listSales(): Promise<SaleRecord[]> {
  const rows = await must<Row[]>(
    sb().from('milk_collections').select(COLS).order('collected_at', { ascending: false }).limit(200),
  );
  return (rows ?? []).map(mapRow);
}

export async function getSale(id: string): Promise<SaleRecord> {
  if (!id) throw new Error('The milk record is not identified.');
  const row = await must<Row | null>(sb().from('milk_collections').select(COLS).eq('id', id).maybeSingle());
  if (!row) throw new Error('This milk record was not found.');
  return mapRow(row);
}

/** Milk is recorded by the center on the website; the app never starts a sale. */
export async function startSale(_farmerId: string, _quantityL: number): Promise<StartSaleResult> {
  throw new Error('Your milk center records the milk when you bring it. Its price offer then appears here.');
}

export async function getSaleOffer(saleId: string): Promise<SaleOffer> {
  const s = await getSale(saleId);
  return {
    sale_id: s.id,
    quantity_l: s.quantity_l,
    freshness_score: s.freshness_score ?? 0,
    discount_pct: 0,
    price_per_l: s.price_per_l ?? 0,
    total_amount: s.total_amount ?? 0,
  };
}

/** Accept the center's price. The receipt number comes back. */
export async function acceptSale(saleId: string): Promise<AcceptSaleResult> {
  if (!saleId) throw new Error('The offer is not identified.');
  const out = await rpc<string>('decide_collection', { p_id: saleId, p_accept: true, p_reason: null });
  if (out === 'expired') throw new Error('This offer expired after 2 hours. Your center was told; ask them to record the milk again.');
  const s = await getSale(saleId);
  return { receipt_no: s.receipt_no ?? '', total_amount: s.total_amount ?? 0 };
}

/** Refuse the center's price; the reason is shown to the center. */
export async function refuseSale(saleId: string, reason?: string): Promise<void> {
  if (!saleId) throw new Error('The offer is not identified.');
  const out = await rpc<string>('decide_collection', {
    p_id: saleId,
    p_accept: false,
    p_reason: reason && reason.trim() ? reason.trim().slice(0, 300) : null,
  });
  if (out === 'expired') throw new Error('This offer had already expired after 2 hours.');
}

export interface CurrentOffer {
  sale_id: string;
  quantity_l: number;
  freshness_score: number;
  price_per_l: number;
  total_amount: number;
}

/** The offer waiting for the farmer's answer, or null. */
export async function getCurrentOffer(): Promise<CurrentOffer | null> {
  const sales = await listSales();
  const offered = sales.find((s) => s.status === 'offered');
  if (!offered) return null;
  return {
    sale_id: offered.id,
    quantity_l: offered.quantity_l,
    freshness_score: offered.freshness_score ?? 0,
    price_per_l: offered.price_per_l ?? 0,
    total_amount: offered.total_amount ?? 0,
  };
}

export async function acceptOffer(saleId: string): Promise<AcceptSaleResult> {
  return acceptSale(saleId);
}

export async function refuseOffer(saleId: string, reason?: string): Promise<void> {
  return refuseSale(saleId, reason);
}

/** Ask the center to test this milk again. The offer stays open. */
export async function requestRetest(saleId: string): Promise<void> {
  if (!saleId) throw new Error('The offer is not identified.');
  await rpc('farmer_ask_retest', { p_id: saleId });
}
