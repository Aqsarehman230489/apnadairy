// Farmer home screen numbers, worked out from the farmer's own milk and payments.
import { getMe } from '@shared/services/authService';
import { listSales } from '@farmer/services/salesService';
import { getPayments } from '@farmer/services/paymentService';
import type { ActivityItem, VerificationStatus } from '@farmer/types/farmerModels';

export interface FarmerStats {
  total_milk_l: number;
  today_milk_l: number;
  total_revenue: number;
  money_earned: number;
  total_sales: number;
  registered_manager: {
    id: string;
    center_name: string;
    manager_name: string;
    phone: string;
  } | null;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/** Totals from accepted milk (what the center bought) and confirmed payments. */
export async function getFarmerStats(): Promise<FarmerStats> {
  const [sales, payments, me] = await Promise.all([
    listSales(),
    getPayments().catch(() => []),
    getMe().catch(() => null),
  ]);
  const sold = sales.filter((s) => s.status === 'accepted');
  const now = new Date();
  const total_milk_l = sold.reduce((n, s) => n + (s.quantity_l || 0), 0);
  const today_milk_l = sold
    .filter((s) => s.collected_at && sameDay(new Date(s.collected_at), now))
    .reduce((n, s) => n + (s.quantity_l || 0), 0);
  const total_revenue = sold.reduce((n, s) => n + (s.total_amount || 0), 0);
  const money_earned = payments.filter((p) => p.status === 'PAID').reduce((n, p) => n + p.amount, 0);
  return {
    total_milk_l: Math.round(total_milk_l * 10) / 10,
    today_milk_l: Math.round(today_milk_l * 10) / 10,
    total_revenue: Math.round(total_revenue),
    money_earned: Math.round(money_earned),
    total_sales: sold.length,
    registered_manager: me?.manager ?? null,
  };
}

export interface DashboardManager {
  id: string;
  name: string;
  phone: string;
  shopName: string;
}

export interface DashboardData {
  farmerId: string;
  farmerName: string;
  farmName: string;
  verificationStatus: VerificationStatus;
  totalMilkLitres: number;
  totalRevenueRs: number;
  totalProfitRs: number;
  totalSalesCount: number;
  month: string;
  manager: DashboardManager | null;
  recentActivity: ActivityItem[];
}

function toVerificationStatus(s: string): VerificationStatus {
  if (s === 'verified') return 'APPROVED';
  if (s === 'rejected') return 'REJECTED';
  return 'PENDING';
}

export async function getDashboardSummary(): Promise<DashboardData> {
  const [stats, me, sales] = await Promise.all([getFarmerStats(), getMe().catch(() => null), listSales().catch(() => [])]);
  const m = stats.registered_manager;
  const month = new Date().toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const recentActivity: ActivityItem[] = sales.slice(0, 5).map((s) => ({
    id: s.id,
    title:
      s.status === 'offered'
        ? `Offer: Rs ${s.price_per_l ?? 0} per litre`
        : s.status === 'accepted'
          ? `Sold ${s.quantity_l} L`
          : s.status === 'expired'
            ? 'Offer expired'
            : 'Not sold',
    detail: `${s.manager_name ?? 'Milk center'} · ${s.quantity_l} L`,
    date: (s.collected_at ?? '').slice(0, 10),
    status: s.status === 'accepted' ? 'ok' : s.status === 'offered' ? 'wait' : 'info',
  }));
  return {
    farmerId: me?.user_id ?? '',
    farmerName: me?.full_name ?? '',
    farmName: me?.farmer_profile?.farm_name ?? '',
    verificationStatus: me ? toVerificationStatus(me.verification.status) : 'PENDING',
    totalMilkLitres: stats.total_milk_l,
    totalRevenueRs: stats.total_revenue,
    totalProfitRs: stats.money_earned,
    totalSalesCount: stats.total_sales,
    month,
    manager: m ? { id: m.id, name: m.manager_name, phone: m.phone, shopName: m.center_name } : null,
    recentActivity,
  };
}
