// Send the farmer's details for the admin to approve (submit_farmer_profile).
// The same call sends fixed details again after a rejection.
import { must, myId, rpc, sb } from '@shared/api/db';
import { latestDocument } from '@farmer/services/documentsService';

export interface OnboardingInput {
  city: string;
  village?: string;
  address?: string;
  farm_name?: string;
  milk_type?: string;
  cattle_count?: number;
  daily_litres?: number;
  notes?: string;
  name?: string;
  farmName?: string;
  tehsil?: string;
  district?: string;
  cowCount?: number;
  buffaloCount?: number;
  dailyCapacityLitres?: number;
  cnic?: string;
  latitude?: number | null;
  longitude?: number | null;
}

export interface OnboardingResult {
  message: string;
  profile_id?: string;
}

export async function submitOnboarding(input: OnboardingInput): Promise<OnboardingResult> {
  if (!input.city || !input.city.trim()) throw new Error('Please select your city.');
  const uid = await myId();
  const p = await must<{ full_name: string | null; phone: string | null }>(
    sb().from('profiles').select('full_name, phone').eq('id', uid).single(),
  );
  const photo = await latestDocument('profile_photo');
  if (!photo) throw new Error('Please add your own photo on the first step.');

  const cows = input.cowCount ?? 0;
  const buffaloes = input.buffaloCount ?? 0;
  const cattle = input.cattle_count ?? cows + buffaloes;
  const milkType =
    input.milk_type && ['cow', 'buffalo', 'mixed'].includes(input.milk_type)
      ? input.milk_type
      : cows > 0 && buffaloes === 0
        ? 'cow'
        : buffaloes > 0 && cows === 0
          ? 'buffalo'
          : 'mixed';
  const area = [input.tehsil, input.district].map((s) => (s ?? '').trim()).filter(Boolean).join(', ');
  let cnic = (input.cnic ?? '').replace(/\D/g, '');
  let notes = (input.notes ?? '').trim();
  // older screens put the card number in the notes
  const inNotes = notes.match(/CNIC:\s*([\d-]{13,15})/i);
  if (!cnic && inNotes) cnic = inNotes[1].replace(/\D/g, '');
  notes = notes.replace(/CNIC:\s*[\d-]{13,15}/i, '').trim();
  if (area) notes = notes ? `${notes}. ${area}` : area;

  await rpc('submit_farmer_profile', {
    p_full_name: (input.name ?? p.full_name ?? '').trim(),
    p_phone: p.phone ?? '',
    p_city: input.city.trim(),
    p_village: input.village?.trim() || null,
    p_address: input.address?.trim() || null,
    p_farm_name: (input.farm_name ?? input.farmName ?? '').trim() || null,
    p_milk_type: milkType,
    p_cattle_count: Math.max(0, Math.min(500, Math.round(cattle || 0))),
    p_daily_litres: input.daily_litres ?? input.dailyCapacityLitres ?? null,
    p_notes: notes || null,
    p_photo_path: photo,
    p_latitude: input.latitude ?? null,
    p_longitude: input.longitude ?? null,
  });
  if (cnic.length === 13) await rpc('set_my_cnic', { p_cnic: cnic }).catch(() => undefined);
  return { message: 'Your details were sent. ApnaDairy will check them soon.', profile_id: uid };
}
