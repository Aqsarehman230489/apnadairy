// Google sign-in through Supabase (PKCE), on the one ApnaDairy database.
//
// Native: the system browser opens Google, comes back to
// apnadairy://auth/callback and the code is exchanged here. Web build: a full
// page redirect, and app/auth/callback.tsx finishes it.
//
// A brand new Google account starts as a customer (the database does that).
// The first time, the person picks Farmer or Customer on the Continue-as
// screen. Riders sign up with email, because their papers are checked.
//
// Supabase settings needed: Google provider on, and apnadairy://auth/callback
// in Authentication, URL Configuration, Redirect URLs.
import * as WebBrowser from 'expo-web-browser';
import { Platform } from 'react-native';
import { getAuthCallbackUrl, saveSession, savePendingAuthRole, clearPendingAuthRole, sendEmailVerificationLink } from '@shared/api/client';
import { niceError, rememberAccount, sb } from '@shared/api/db';

WebBrowser.maybeCompleteAuthSession();

export const GOOGLE_CALLBACK_PATH = 'auth/callback';

export function googleRedirectUri(): string {
  return getAuthCallbackUrl();
}

export type GoogleOAuthOutcome =
  | { kind: 'customer'; accessToken: string }
  | { kind: 'farmer'; accessToken: string }
  | { kind: 'rider'; accessToken: string }
  | { kind: 'needs-role'; userId: string; email: string | null; fullName: string | null };

function extractCode(url: string): string | null {
  const query = url.split('?')[1]?.split('#')[0] ?? '';
  const fragment = url.split('#')[1] ?? '';
  const params = new URLSearchParams(query);
  const fragParams = new URLSearchParams(fragment);
  const errorDescription = params.get('error_description') ?? fragParams.get('error_description');
  const error = params.get('error') ?? fragParams.get('error');
  if (errorDescription || error) {
    throw new Error(errorDescription || 'Google sign-in failed. Please try again.');
  }
  return params.get('code') ?? fragParams.get('code');
}

/** After a Google session exists: decide what the person sees next. */
export async function googleOutcome(): Promise<GoogleOAuthOutcome> {
  const { data } = await sb().auth.getSession();
  const session = data.session;
  if (!session) throw new Error('Google sign-in did not finish. Please try again.');
  const me = await rememberAccount();
  // a Google account that never chose its role has no phone yet
  if (me.role === 'customer' && !me.phone) {
    const meta = (session.user.user_metadata ?? {}) as Record<string, unknown>;
    return {
      kind: 'needs-role',
      userId: session.user.id,
      email: session.user.email ?? null,
      fullName: (meta.full_name as string | undefined) ?? (meta.name as string | undefined) ?? me.full_name ?? null,
    };
  }
  return { kind: me.role, accessToken: session.access_token };
}

export async function startGoogleOAuth(): Promise<GoogleOAuthOutcome> {
  const redirectTo = googleRedirectUri();
  const supabase = sb();
  await savePendingAuthRole('customer');
  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true },
    });
    if (error) throw new Error(error.message || 'Google sign-in could not start.');
    if (!data?.url) throw new Error('Google sign-in could not start.');

    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.location) {
        throw new Error('Google sign-in is not available in this browser. Please try again.');
      }
      // Google cannot open inside the laptop phone frame, so the whole page goes there and comes back
      (window.top ?? window).location.assign(data.url);
      await new Promise<void>(() => {});
      throw new Error('Google sign-in could not start.');
    }

    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (result.type === 'dismiss' || result.type === 'cancel') {
      throw new Error('Google sign-in was cancelled.');
    }
    if (result.type !== 'success') throw new Error('Google sign-in failed. Please try again.');

    const code = extractCode(result.url);
    if (!code) throw new Error('Google did not send the sign-in code back. Please try again.');
    const { error: exError } = await supabase.auth.exchangeCodeForSession(code);
    if (exError) throw new Error(niceError(exError.message));
    return await googleOutcome();
  } finally {
    await clearPendingAuthRole();
  }
}

export async function signInWithGoogle(): Promise<GoogleOAuthOutcome> {
  return startGoogleOAuth();
}

export async function sendVerificationLink(email: string): Promise<void> {
  await sendEmailVerificationLink(sb(), email, 'farmer');
}

/**
 * First Google sign-in: save the name and phone, and remember the role the
 * person picked. A farmer then fills in the farm details; sending them turns
 * the account into a farmer account that waits for the admin.
 */
export async function linkGoogleProfile(
  role: 'farmer' | 'customer',
  details: { fullName: string; phone: string },
): Promise<{ created: boolean }> {
  const fullName = details.fullName.trim();
  if (!fullName) throw new Error('Please enter your name.');
  const phone = details.phone.replace(/[^\d+]/g, '');
  if (!/^(03\d{9}|\+923\d{9})$/.test(phone)) {
    throw new Error('Please enter a valid Pakistani mobile number (03xx-xxxxxxx).');
  }
  const { data } = await sb().auth.getSession();
  const session = data.session;
  if (!session) throw new Error('Google session is missing. Please sign in with Google again.');
  const { error } = await sb()
    .from('profiles')
    .update({ full_name: fullName, phone, updated_at: new Date().toISOString() })
    .eq('id', session.user.id);
  if (error) throw new Error(niceError(error.message));
  await saveSession(session.access_token, role, session.refresh_token);
  return { created: true };
}
