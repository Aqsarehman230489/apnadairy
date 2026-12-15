// Whether the admin has approved the farmer.
import { getMe } from '@shared/services/authService';
import { getProfile } from '@farmer/services/farmerService';
import type { Farmer, VerificationStatus } from '@farmer/types/farmerModels';

export interface VerificationResult {
  status: 'pending' | 'verified' | 'rejected';
  rejection_reason: string | null;
}

export async function getVerificationStatus(): Promise<VerificationResult> {
  const me = await getMe();
  return { status: me.verification.status, rejection_reason: me.verification.rejection_reason ?? null };
}

export async function getStatus(): Promise<VerificationStatus> {
  const v = await getVerificationStatus();
  if (v.status === 'verified') return 'APPROVED';
  if (v.status === 'rejected') return 'REJECTED';
  return 'PENDING';
}

export async function getFarmer(): Promise<Farmer> {
  return getProfile();
}
