// Farmer photos: own picture, identity card (front and back) and farm.
// They go to the private farmer-photos store, in a folder named with the
// farmer's account id. Only the farmer, the admin and a center the farmer
// asked can open them. The own picture becomes the farmer's photo.
import { myId, rpc, sb, uploadPhoto } from '@shared/api/db';

export type DocumentKind = 'cnic_front' | 'cnic_back' | 'profile_photo' | 'farm_photo';

export interface DocumentInfo {
  kind: DocumentKind;
  path: string | null;
}

const KINDS: DocumentKind[] = ['cnic_front', 'cnic_back', 'profile_photo', 'farm_photo'];

export async function uploadDocument(kind: DocumentKind, fileUri: string, _fileName?: string): Promise<DocumentInfo> {
  if (!KINDS.includes(kind)) throw new Error('Unknown document type.');
  const uid = await myId();
  const path = await uploadPhoto('farmer-photos', `${uid}/${kind}-${Date.now()}.jpg`, fileUri);
  // a farmer who already sent details gets the new picture straight away
  if (kind === 'profile_photo') {
    const { data: fp } = await sb().from('farmer_profiles').select('*').eq('user_id', uid).maybeSingle();
    if (fp?.submitted_at) {
      const { data: p } = await sb().from('profiles').select('full_name, phone').eq('id', uid).single();
      await rpc('submit_farmer_profile', {
        p_full_name: p?.full_name, p_phone: p?.phone, p_city: fp.city, p_village: fp.village, p_address: fp.address,
        p_farm_name: fp.farm_name, p_milk_type: fp.milk_type, p_cattle_count: fp.cattle_count, p_daily_litres: fp.daily_litres,
        p_notes: fp.notes, p_photo_path: path, p_latitude: fp.latitude, p_longitude: fp.longitude,
      }).catch(() => undefined);
    }
  }
  return { kind, path };
}

/** The newest photo of each kind in the farmer's folder. */
export async function listDocuments(): Promise<DocumentInfo[]> {
  const uid = await myId();
  const { data, error } = await sb().storage.from('farmer-photos').list(uid, {
    limit: 100,
    sortBy: { column: 'created_at', order: 'desc' },
  });
  if (error) return KINDS.map((kind) => ({ kind, path: null }));
  return KINDS.map((kind) => {
    const f = (data ?? []).find((o) => o.name.startsWith(`${kind}-`));
    return { kind, path: f ? `${uid}/${f.name}` : null };
  });
}

/** The newest picture of one kind, or null. */
export async function latestDocument(kind: DocumentKind): Promise<string | null> {
  return (await listDocuments()).find((d) => d.kind === kind)?.path ?? null;
}
