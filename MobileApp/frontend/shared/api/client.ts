// ApnaDairy app connection and session.
//
// The app talks to ONE place: the ApnaDairy Supabase project, the same
// database the website uses. There is no separate app server any more.
// Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (the public
// key, never the secret one) in eas.json / .env.

declare const require: { (id: string): any } | undefined;

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { supabaseSecureStoreAdapter, isWeb } from '@shared/api/supabaseStorage';
import { Platform } from 'react-native';

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

/** The root layout sends the user to login when the session is gone. */
export function setOnUnauthorized(cb: UnauthorizedHandler | null): void {
  onUnauthorized = cb;
}

export function signalUnauthorized(): void {
  onUnauthorized?.();
}

// ---------- small key/value store for the remembered role ----------
const mem: Record<string, string | null> = {};

function webLS(): Storage | null {
  try {
    if (Platform.OS === 'web' && typeof localStorage !== 'undefined') return localStorage;
  } catch {
    /* storage unavailable */
  }
  return null;
}

async function store() {
  if (Platform.OS === 'web') return null;
  try {
    if (typeof require === 'undefined') return null;
    return require('expo-secure-store');
  } catch {
    return null;
  }
}

async function kvSet(key: string, value: string | null): Promise<void> {
  const s = await store();
  if (s) {
    if (value === null) await s.deleteItemAsync(key);
    else await s.setItemAsync(key, value);
    return;
  }
  const ls = webLS();
  if (ls) {
    if (value === null) ls.removeItem(key);
    else ls.setItem(key, value);
    return;
  }
  mem[key] = value;
}

async function kvGet(key: string): Promise<string | null> {
  const s = await store();
  if (s) return (await s.getItemAsync(key)) ?? null;
  const ls = webLS();
  if (ls) return ls.getItem(key);
  return mem[key] ?? null;
}

// ---------- the one database client ----------
let _sb: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (_sb) return _sb;
  // Direct process.env.EXPO_PUBLIC_* access is required: Expo inlines only this form.
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
  if (!url || !anonKey) {
    throw new Error('The app is not set up yet: EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY are missing.');
  }
  _sb = createClient(url, anonKey, {
    auth: {
      // its own key: on the website's address (/app) the app must not share the website's login
      storageKey: 'apnadairy-app-auth',
      storage: isWeb ? undefined : supabaseSecureStoreAdapter,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false, // the callback route reads the URL itself
      flowType: 'pkce',
    },
  });
  _sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') void kvSet('ad_role', null);
  });
  return _sb;
}

// ---------- session (the role decides which part of the app opens) ----------
export async function saveSession(
  _token: string,
  role: 'farmer' | 'customer' | 'rider',
  _refreshToken?: string | null,
): Promise<void> {
  await kvSet('ad_role', role);
}

/** The signed-in account's role, or null when nobody is signed in. */
export async function getSession(): Promise<{ token: string; role: string } | null> {
  let sb: SupabaseClient;
  try {
    sb = getSupabaseClient();
  } catch {
    return null;
  }
  const { data } = await sb.auth.getSession();
  const session = data.session;
  if (!session) {
    await kvSet('ad_role', null);
    return null;
  }
  let role = await kvGet('ad_role');
  if (!role) {
    const { data: p } = await sb.from('profiles').select('role').eq('id', session.user.id).maybeSingle();
    role = (p?.role as string | undefined) ?? null;
    if (role === 'farmer' || role === 'customer' || role === 'rider') await kvSet('ad_role', role);
    else return null;
  }
  return { token: session.access_token, role };
}

export async function getRefreshToken(): Promise<string | null> {
  const { data } = await getSupabaseClient().auth.getSession();
  return data.session?.refresh_token ?? null;
}

export async function clearSession(): Promise<void> {
  await kvSet('ad_role', null);
}

// ---------- which account type started an email link (for the callback screen) ----------
export type PendingAuthRole = 'farmer' | 'customer' | 'rider';

const PENDING_ROLE_KEY = 'ad_pending_auth_role';

export async function savePendingAuthRole(role: PendingAuthRole): Promise<void> {
  await kvSet(PENDING_ROLE_KEY, role);
}

export async function getPendingAuthRole(): Promise<PendingAuthRole | null> {
  const role = await kvGet(PENDING_ROLE_KEY);
  return role === 'farmer' || role === 'customer' || role === 'rider' ? role : null;
}

export async function clearPendingAuthRole(): Promise<void> {
  await kvSet(PENDING_ROLE_KEY, null);
}

/**
 * Where Supabase sends people back after an email link or Google sign-in.
 * Native: the apnadairy:// deep link. Web build: this site + /auth/callback.
 * Both must be listed in Supabase, Authentication, URL Configuration, Redirect URLs.
 */
export function getAuthCallbackUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.origin) {
    // the web version lives under /app on the website
    const base = window.location.pathname.startsWith('/app') ? '/app' : '';
    return `${window.location.origin}${base}/auth/callback`;
  }
  return 'apnadairy://auth/callback';
}

/** Send the sign-up confirmation email again (it has a link and a 6-digit code). */
export async function sendEmailVerificationLink(
  supabase: SupabaseClient,
  email: string,
  role: PendingAuthRole,
): Promise<void> {
  const clean = email.trim();
  if (!clean || !clean.includes('@')) {
    throw new Error('Enter a valid email address.');
  }
  await savePendingAuthRole(role);
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: clean,
    options: { emailRedirectTo: getAuthCallbackUrl() },
  });
  if (error) {
    throw new Error(error.message || 'Could not send the verification email. Please try again.');
  }
}

export const EMAIL_NOT_CONFIRMED_MESSAGE =
  'Your email is not verified yet. Open the link sent to your inbox, or enter the code.';

export function isEmailNotConfirmedText(text: string): boolean {
  const t = text.toLowerCase();
  return (
    t.includes('email not confirmed') ||
    t.includes('email is not verified') ||
    t.includes('email not verified') ||
    t.includes('not verified yet') ||
    t.includes('email confirmation')
  );
}
