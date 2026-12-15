// The farmer's Milk tab: each milk record the center made, with its price
// offer. Reads come from salesService (milk_collections, own rows only).
import { getManagers as getLinkedManagers } from '@farmer/services/managerService';
import { acceptSale, listSales, refuseSale, type SaleRecord } from '@farmer/services/salesService';
import type { Manager, MilkRequest, Offer, RequestStatus } from '@farmer/types/farmerModels';

function toRequestStatus(s: string): RequestStatus {
  const v = (s ?? '').toLowerCase();
  if (v === 'offered') return 'OFFERED';
  if (v === 'accepted' || v === 'rejected' || v === 'expired') return 'CLOSED';
  return 'SENT';
}

function toOfferStatus(s: string): Offer['status'] {
  const v = (s ?? '').toLowerCase();
  if (v === 'accepted') return 'ACCEPTED';
  if (v === 'rejected') return 'REFUSED';
  if (v === 'expired') return 'EXPIRED';
  return 'PENDING';
}

/** Display band from the AI freshness score (the AI's own decision is in aiDecision). */
function toCategory(score: number | null): 'A' | 'B' | 'C' {
  if (score == null) return 'B';
  if (score >= 90) return 'A';
  if (score >= 70) return 'B';
  return 'C';
}

function mapRequest(s: SaleRecord): MilkRequest {
  return {
    id: s.id,
    litres: s.quantity_l,
    managerId: s.manager_id ?? '',
    managerName: s.manager_name ?? '',
    status: toRequestStatus(s.status),
    createdAt: s.collected_at ?? s.decided_at ?? '',
    aiDecision: s.ai_decision ?? null,
    payment: s.payment ?? null,
    totalAmount: s.total_amount,
    freshnessScore: s.freshness_score,
  };
}

function mapOffer(s: SaleRecord): Offer {
  return {
    id: s.id,
    requestId: s.id,
    managerName: s.manager_name ?? '',
    litres: s.quantity_l,
    temperature: s.temperature_c ?? 0,
    ph: s.ph ?? 0,
    tds: s.tds_ppm ?? 0,
    ec: s.ec_ms ?? 0,
    aiScore: s.freshness_score ?? 0,
    aiCategory: toCategory(s.freshness_score),
    pricePerLitre: s.price_per_l ?? 0,
    totalAmount: s.total_amount ?? 0,
    status: toOfferStatus(s.status),
    expiresAt: s.expires_at ?? '—',
    aiDecision: s.ai_decision ?? null,
    quality: s.quality ?? null,
    adulterationRisk: s.adulteration_risk ?? null,
    spoilageRisk: s.spoilage_risk ?? null,
    freshnessHours: s.freshness_hours ?? null,
    deviceSerial: s.device_serial ?? null,
    payment: s.payment ?? null,
  };
}

export async function getRequests(): Promise<MilkRequest[]> {
  const sales = await listSales();
  return sales.map(mapRequest).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getManagers(): Promise<Manager[]> {
  return getLinkedManagers();
}

export function formatRs(n: number): string {
  return 'Rs ' + n.toLocaleString('en-US');
}

export async function getOffer(id: string): Promise<Offer> {
  if (!id) throw new Error('The offer is not identified.');
  const found = (await listSales()).find((s) => s.id === id);
  if (!found) throw new Error('Offer not found');
  return mapOffer(found);
}

export async function getRequest(id: string): Promise<MilkRequest> {
  if (!id) throw new Error('The request is not identified.');
  const found = (await listSales()).find((s) => s.id === id);
  if (!found) throw new Error('Request not found');
  return mapRequest(found);
}

export async function getOfferForRequest(requestId: string): Promise<Offer | null> {
  if (!requestId) return null;
  const found = (await listSales()).find((s) => s.id === requestId);
  return found ? mapOffer(found) : null;
}

export async function acceptOffer(id: string): Promise<Offer> {
  if (!id) throw new Error('The offer is not identified.');
  await acceptSale(id);
  return getOffer(id);
}

export async function refuseOffer(id: string, reason: string): Promise<Offer> {
  if (!id) throw new Error('The offer is not identified.');
  if (!reason) throw new Error('Please select a reason for declining');
  await refuseSale(id, reason);
  return getOffer(id);
}
