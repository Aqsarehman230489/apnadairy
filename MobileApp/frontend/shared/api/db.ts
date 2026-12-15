// One connection for the whole app: the ApnaDairy database (the same one the
// website uses). Every screen reads tables through row level security and
// changes data only through the database functions, so the app cannot skip
// a rule the website follows.
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient, saveSession, clearSession } from '@shared/api/client';
import { compressImage } from '@shared/utils/imageCompression';

export type AppRole = 'farmer' | 'customer' | 'rider';

export interface MyProfile {
  id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  role: string;
  status: string;
  avatar_url?: string | null;
}

/** The website, for pictures it serves itself (sample farmer photos and so on). */
export const WEB_URL = 'https://apnadairy-psi.vercel.app';

export function sb(): SupabaseClient {
  return getSupabaseClient();
}

/** Database messages are short sentences; show them with a capital letter. */
export function niceError(msg?: string | null): string {
  const m = (msg ?? '').trim();
  if (!m) return 'Something went wrong. Please try again.';
  if (/failed to fetch|network request failed|networkerror|load failed|timed? ?out/i.test(m)) {
    return 'Connection problem. Check your internet and try again.';
  }
  if (/jwt expired|invalid jwt|refresh token|not authenticated/i.test(m)) {
    return 'Your session has expired. Please log in again.';
  }
  if (/permission denied|row-level security|violates row level/i.test(m)) {
    return 'Your account cannot do this.';
  }
  return m.charAt(0).toUpperCase() + m.slice(1);
}

/** Call a database function; throws a readable Error. */
export async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await sb().rpc(fn, args ?? {});
  if (error) throw new Error(niceError(error.message));
  return data as T;
}

/** Unwrap a query result; throws a readable Error. */
export async function must<T>(
  q: PromiseLike<{ data: T | null; error: { message: string } | null }>,
): Promise<T> {
  const { data, error } = await q;
  if (error) throw new Error(niceError(error.message));
  return data as T;
}

/** The signed-in user's id, or an error asking to log in. */
export async function myId(): Promise<string> {
  const { data } = await sb().auth.getSession();
  const id = data.session?.user?.id;
  if (!id) throw new Error('You are not signed in. Please log in again.');
  return id;
}

export async function myProfile(): Promise<MyProfile> {
  const id = await myId();
  return must<MyProfile>(
    sb().from('profiles').select('id, email, full_name, phone, role, status').eq('id', id).single(),
  );
}

/** Where each kind of account lives in the app. */
export function homeFor(role: string): '/(tabs)/home' | '/(customer)/home' | '/(rider)/home' {
  if (role === 'rider') return '/(rider)/home';
  if (role === 'farmer') return '/(tabs)/home';
  return '/(customer)/home';
}

/** Only these three accounts use the app; centers, sellers, businesses and admins use the website. */
export function appRole(role: string): AppRole | null {
  return role === 'farmer' || role === 'customer' || role === 'rider' ? role : null;
}

/**
 * After a sign-in: read the account, keep its role for the next app start,
 * and refuse website-only accounts with a clear message.
 */
export async function rememberAccount(): Promise<MyProfile & { role: AppRole }> {
  const me = await myProfile();
  const role = appRole(me.role);
  if (!role) {
    await sb().auth.signOut().catch(() => undefined);
    await clearSession();
    throw new Error('This account is for the ApnaDairy website. Please sign in at apnadairy-psi.vercel.app.');
  }
  if (me.status === 'suspended') {
    await sb().auth.signOut().catch(() => undefined);
    await clearSession();
    throw new Error('This account is suspended. Please contact ApnaDairy support.');
  }
  const { data } = await sb().auth.getSession();
  await saveSession(data.session?.access_token ?? 'session', role, data.session?.refresh_token ?? null);
  return { ...me, role };
}

/** Upload a photo from the phone into a storage bucket; returns the stored path. */
export async function uploadPhoto(bucket: string, path: string, uri: string): Promise<string> {
  if (!uri) throw new Error('Please choose a photo first.');
  let small = uri;
  try {
    small = await compressImage(uri);
  } catch {
    small = uri;
  }
  let body: ArrayBuffer;
  try {
    body = await fetch(small).then((r) => r.arrayBuffer());
  } catch {
    throw new Error('Could not read the selected photo. Please try again.');
  }
  if (body.byteLength > 5 * 1024 * 1024) {
    throw new Error('This photo is too large. Please choose a smaller photo.');
  }
  const { error } = await sb().storage.from(bucket).upload(path, body, {
    contentType: 'image/jpeg',
    upsert: false,
  });
  if (error) throw new Error(niceError(error.message));
  return path;
}

/** A private photo as a link that works for one hour. */
export async function signedPhoto(bucket: string, path?: string | null): Promise<string | null> {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  if (path.startsWith('/')) return WEB_URL + path;
  const { data } = await sb().storage.from(bucket).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

/** Shop photos are public. */
export function shopPhoto(path?: string | null): string | null {
  if (!path) return null;
  if (path.startsWith('http')) return path;
  if (path.startsWith('/')) return WEB_URL + path;
  return sb().storage.from('shop-photos').getPublicUrl(path).data.publicUrl;
}

/** A picked photo (from the image picker) waiting to be uploaded. */
export type { UploadFile } from '@shared/utils/imagePicker';

/** Hours to days, for "fresh for N days" labels. */
export function daysLeft(hours?: number | null): number | null {
  if (hours === null || hours === undefined || !Number.isFinite(Number(hours))) return null;
  return Math.floor(Number(hours) / 24);
}
