// The customer's own profile picture is kept on this phone only (shops never
// need it), so nothing is uploaded.
import { getPref, setPref } from '@shared/utils/prefStorage';

export const CUSTOMER_AVATAR_BUCKET = 'customer-avatars';

export async function uploadCustomerPhoto(customerId: string, compressedLocalUri: string): Promise<string> {
  if (!compressedLocalUri) throw new Error('Please choose a photo first.');
  await setPref(customerPhotoKey(customerId), compressedLocalUri);
  return compressedLocalUri;
}

export function customerPhotoKey(customerId: string): string {
  return `apnadairy.customer_photo.${customerId}`;
}

export async function cachedCustomerPhoto(customerId: string): Promise<string | null> {
  return getPref(customerPhotoKey(customerId));
}
