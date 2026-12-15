// The farmer's own details: name and phone (profile) and farm details
// (farmer_profiles). Farm details are changed through submit_farmer_profile,
// the same call the first sign-up uses, so the admin sees the latest details.
import { must, myId, rpc, sb, signedPhoto } from '@shared/api/db';
import type { Farmer, VerificationStatus } from '@farmer/types/farmerModels';

type Row = Record<string, any>;

async function load(): Promise<{ p: Row; fp: Row | null }> {
  const uid = await myId();
  const [p, fp] = await Promise.all([
    must<Row>(sb().from('profiles').select('id, full_name, phone, email, role, status').eq('id', uid).single()),
    must<Row | null>(sb().from('farmer_profiles').select('*').eq('user_id', uid).maybeSingle()),
  ]);
  return { p, fp };
}

function verification(p: Row, fp: Row | null): VerificationStatus {
  if (p.status === 'active' && p.role === 'farmer') return 'APPROVED';
  if (p.status === 'rejected') return 'REJECTED';
  if (fp?.submitted_at) return 'PENDING';
  return 'INCOMPLETE';
}

async function toFarmer(p: Row, fp: Row | null): Promise<Farmer> {
  return {
    id: p.id,
    name: p.full_name ?? '',
    phone: p.phone ?? '',
    farmName: fp?.farm_name ?? '',
    village: fp?.village ?? '',
    city: fp?.city ?? '',
    animalCount: Number(fp?.cattle_count ?? 0),
    verificationStatus: verification(p, fp),
    profilePhotoUrl: await signedPhoto('farmer-photos', fp?.photo_path ?? null),
  };
}

export async function getProfile(): Promise<Farmer> {
  const { p, fp } = await load();
  return toFarmer(p, fp);
}

/** Name and phone. */
export async function updatePersonal(input: { name: string; phone: string }): Promise<Farmer> {
  const name = input.name.trim();
  const phone = input.phone.replace(/[^\d+]/g, '');
  if (!name) throw new Error('Please enter your name.');
  if (!phone) throw new Error('Please enter your phone number.');
  const uid = await myId();
  await must(sb().from('profiles').update({ full_name: name, phone, updated_at: new Date().toISOString() }).eq('id', uid).select('id'));
  // a farmer who already sent details keeps them in step
  const { p, fp } = await load();
  if (fp?.submitted_at) {
    // the name and phone above are already saved; this only refreshes the details the admin sees
    await resubmit(fp, { p_full_name: name, p_phone: phone }).catch(() => undefined);
    return getProfile();
  }
  return toFarmer(p, fp);
}

/** Send farmer details again with some fields changed. */
async function resubmit(fp: Row, change: Record<string, unknown>): Promise<void> {
  const uid = await myId();
  const p = await must<Row>(sb().from('profiles').select('full_name, phone').eq('id', uid).single());
  await rpc('submit_farmer_profile', {
    p_full_name: p.full_name,
    p_phone: p.phone,
    p_city: fp.city,
    p_village: fp.village,
    p_address: fp.address,
    p_farm_name: fp.farm_name,
    p_milk_type: fp.milk_type,
    p_cattle_count: fp.cattle_count,
    p_daily_litres: fp.daily_litres,
    p_notes: fp.notes,
    p_photo_path: fp.photo_path,
    p_latitude: fp.latitude,
    p_longitude: fp.longitude,
    ...change,
  });
}

export async function updateFarm(input: {
  farmName: string;
  village: string;
  city: string;
  animalCount: number;
  tehsil?: string;
  district?: string;
  cowCount?: number;
  buffaloCount?: number;
  dailyCapacityLitres?: number;
}): Promise<Farmer> {
  const { fp } = await load();
  if (!fp?.submitted_at) throw new Error('Finish your farmer details first.');
  const cattle =
    typeof input.cowCount === 'number' || typeof input.buffaloCount === 'number'
      ? (input.cowCount ?? 0) + (input.buffaloCount ?? 0)
      : input.animalCount;
  const change: Record<string, unknown> = {
    p_farm_name: input.farmName.trim() || null,
    p_village: input.village.trim() || null,
    p_city: input.city.trim() || fp.city,
    p_cattle_count: cattle > 0 ? cattle : fp.cattle_count,
  };
  if (typeof input.dailyCapacityLitres === 'number' && input.dailyCapacityLitres > 0) {
    change.p_daily_litres = input.dailyCapacityLitres;
  }
  await resubmit(fp, change);
  return getProfile();
}
