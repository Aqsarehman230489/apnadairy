// Accounts for all three app users (farmer, customer, rider), on the one
// ApnaDairy database. The role is saved in the account when it is made, and
// the database creates the profile: a customer is active at once, a farmer
// and a rider wait for the admin.
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  clearSession,
  getAuthCallbackUrl,
  getSupabaseClient,
  savePendingAuthRole,
  saveSession,
  EMAIL_NOT_CONFIRMED_MESSAGE,
} from '@shared/api/client';
import { niceError, rememberAccount, rpc, sb, type AppRole } from '@shared/api/db';

export type Role = 'farmer' | 'customer';

export interface AuthResult {
  token: string;
  role: AppRole;
  isNewUser: boolean;
}

/** Kept for older screens: there is only one database now. */
export function getWebSupabaseClient(): SupabaseClient {
  return getSupabaseClient();
}

export interface MeFarmerProfile {
  id: string;
  full_name: string | null;
  phone: string | null;
  city: string | null;
  village: string | null;
  farm_name: string | null;
}

export interface MeManager {
  id: string;
  center_name: string;
  manager_name: string;
  phone: string;
}

export interface MeResult {
  user_id: string;
  email: string | null;
  full_name: string | null;
  phone: string | null;
  role: string;
  status: string;
  farmer_profile: MeFarmerProfile | null;
  verification: { status: 'pending' | 'verified' | 'rejected'; rejection_reason?: string | null };
  manager: MeManager | null;
}

interface FarmerHome {
  status: string;
  profile: {
    user_id: string;
    city: string | null;
    village: string | null;
    farm_name: string | null;
    submitted_at: string | null;
    rejection_reason: string | null;
  } | null;
  center: { id: string; center_name: string; city: string | null; address: string | null; farmer_row: string } | null;
  request: { id: string; center_id: string; center_name: string; created_at: string } | null;
}

/** The signed-in account. For a farmer: their details, approval and their milk center. */
export async function getMe(): Promise<MeResult> {
  const { data: s } = await sb().auth.getSession();
  const uid = s.session?.user?.id;
  if (!uid) throw new Error('You are not signed in. Please log in again.');
  const { data: p, error } = await sb()
    .from('profiles')
    .select('id, email, full_name, phone, role, status')
    .eq('id', uid)
    .single();
  if (error || !p) throw new Error(niceError(error?.message ?? 'Your account was not found.'));

  let home: FarmerHome | null = null;
  try {
    home = await rpc<FarmerHome>('farmer_home');
  } catch {
    home = null;
  }
  const fp = home?.profile && home.profile.submitted_at ? home.profile : null;
  let centerPhone = '';
  if (home?.center) {
    const { data: shop } = await sb().from('public_shops').select('phone').eq('id', home.center.id).maybeSingle();
    centerPhone = (shop?.phone as string | null) ?? '';
  }
  const verification: MeResult['verification'] =
    p.status === 'active'
      ? { status: 'verified' }
      : p.status === 'rejected'
        ? { status: 'rejected', rejection_reason: home?.profile?.rejection_reason ?? null }
        : { status: 'pending' };
  return {
    user_id: p.id,
    email: p.email ?? null,
    full_name: p.full_name ?? null,
    phone: p.phone ?? null,
    role: p.role,
    status: p.status,
    farmer_profile: fp
      ? {
          id: fp.user_id,
          full_name: p.full_name ?? null,
          phone: p.phone ?? null,
          city: fp.city,
          village: fp.village,
          farm_name: fp.farm_name,
        }
      : null,
    verification,
    manager: home?.center
      ? {
          id: home.center.id,
          center_name: home.center.center_name,
          manager_name: home.center.center_name,
          phone: centerPhone,
        }
      : null,
  };
}

/** Where a farmer starts: details form, waiting for approval, or home. */
export async function farmerStartRoute(): Promise<'/onboarding/personal' | '/verification' | '/(tabs)/home'> {
  try {
    const me = await getMe();
    if (!me.farmer_profile) return '/onboarding/personal';
    if (me.verification.status !== 'verified') return '/verification';
    return '/(tabs)/home';
  } catch {
    return '/(tabs)/home';
  }
}

/** The first screen for a signed-in account. */
export async function startRouteFor(
  role: AppRole,
): Promise<'/onboarding/personal' | '/verification' | '/(tabs)/home' | '/(customer)/home' | '/(rider)/home' | '/(rider)/onboarding/splash'> {
  if (role === 'farmer') return farmerStartRoute();
  if (role === 'rider') {
    try {
      const me = await rpc<{ status: string; profile: { docs_submitted_at: string | null } | null }>('rider_me');
      if (me.status !== 'active' && !me.profile?.docs_submitted_at) return '/(rider)/onboarding/splash';
    } catch {
      /* open the home screen; it shows its own state */
    }
    return '/(rider)/home';
  }
  return '/(customer)/home';
}

/** Email + password sign-in for any app account. The account decides which app part opens. */
export async function loginAny(email: string, password: string): Promise<AuthResult> {
  if (!email.trim()) throw new Error('Enter your email.');
  if (!password) throw new Error('Enter your password.');
  const { data, error } = await sb().auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    if (/invalid login credentials/i.test(error.message)) {
      throw new Error('Email or password is incorrect. Please try again.');
    }
    throw new Error(niceError(error.message));
  }
  const me = await rememberAccount();
  return { token: data.session?.access_token ?? '', role: me.role, isNewUser: false };
}

/** Older name, same sign-in. */
export async function loginWithSupabase(email: string, password: string, _role?: Role): Promise<AuthResult> {
  return loginAny(email, password);
}

/**
 * Make a new account. The database reads role, full_name, phone (and city for
 * a rider) from the sign-up details. When email confirmation is on, no session
 * comes back and the person enters the code from the email next.
 */
export async function signUpAccount(input: {
  role: AppRole;
  name: string;
  email: string;
  phone: string;
  password: string;
  city?: string;
}): Promise<{ needsEmailCode: boolean }> {
  const name = input.name.trim();
  const email = input.email.trim();
  const phone = input.phone.trim();
  if (!name || !email || !input.password) throw new Error('All fields are required.');
  if (input.password.length < 8) throw new Error('The password must be at least 8 characters.');
  await savePendingAuthRole(input.role);
  const meta: Record<string, string> = { role: input.role, full_name: name };
  if (phone) meta.phone = phone;
  if (input.city?.trim()) meta.city = input.city.trim();
  const { data, error } = await sb().auth.signUp({
    email,
    password: input.password,
    options: { data: meta, emailRedirectTo: getAuthCallbackUrl() },
  });
  if (error) {
    if (/already registered|already been registered|user already exists/i.test(error.message)) {
      throw new Error('An account with this email already exists. Please log in.');
    }
    throw new Error(niceError(error.message));
  }
  // Supabase returns a user with no identities when the email is already taken.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new Error('An account with this email already exists. Please log in.');
  }
  if (!data.session) return { needsEmailCode: true };
  await saveSession(data.session.access_token, input.role, data.session.refresh_token);
  return { needsEmailCode: false };
}

/** Older farmer/customer sign-up call: throws the not-confirmed message when a code is needed. */
export async function signupWithSupabase(
  name: string,
  email: string,
  phone: string,
  password: string,
  role: Role,
): Promise<AuthResult> {
  const { needsEmailCode } = await signUpAccount({ role, name, email, phone, password });
  if (needsEmailCode) throw new Error(EMAIL_NOT_CONFIRMED_MESSAGE);
  return { token: '', role, isNewUser: true };
}

/** Check the 6-digit code from the sign-up email; signs the person in. */
export async function verifyEmailCode(email: string, code: string): Promise<AuthResult> {
  const clean = code.replace(/\D/g, '');
  if (clean.length < 6) throw new Error('Enter the 6-digit code from your email.');
  let res = await sb().auth.verifyOtp({ email: email.trim(), token: clean, type: 'signup' });
  if (res.error) res = await sb().auth.verifyOtp({ email: email.trim(), token: clean, type: 'email' });
  if (res.error || !res.data.session) {
    throw new Error('The code is wrong or has expired. Ask for a new one.');
  }
  const me = await rememberAccount();
  return { token: res.data.session.access_token, role: me.role, isNewUser: true };
}

/** Send the sign-up email again. */
export async function resendSignupEmail(email: string): Promise<void> {
  const clean = email.trim();
  if (!clean.includes('@')) throw new Error('Enter a valid email address.');
  const { error } = await sb().auth.resend({
    type: 'signup',
    email: clean,
    options: { emailRedirectTo: getAuthCallbackUrl() },
  });
  if (error) throw new Error(niceError(error.message));
}

export async function signOutReal(): Promise<void> {
  try {
    await sb().auth.signOut();
  } catch {
    /* already signed out */
  }
  await clearSession();
}

/** Change the password after checking the current one. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  if (!currentPassword) throw new Error('Enter your current password.');
  if (newPassword.length < 8) throw new Error('The new password must be at least 8 characters.');
  const { data: userData } = await sb().auth.getUser();
  const email = userData.user?.email;
  if (!email) throw new Error('You are not signed in. Please log in again.');
  const { error: signInError } = await sb().auth.signInWithPassword({ email, password: currentPassword });
  if (signInError) throw new Error('The current password is incorrect.');
  const { error } = await sb().auth.updateUser({ password: newPassword });
  if (error) throw new Error(niceError(error.message));
}

export const changeFarmerPassword = changePassword;

/** Email a password reset link (works for every account). */
export async function forgotPasswordAnyRole(email: string): Promise<void> {
  const clean = email.trim();
  if (!clean.includes('@')) throw new Error('Enter your email to reset your password.');
  const { error } = await sb().auth.resetPasswordForEmail(clean, { redirectTo: getAuthCallbackUrl() });
  if (error) throw new Error(niceError(error.message));
}

export const forgotPasswordFarmer = forgotPasswordAnyRole;
export const forgotPasswordCustomer = forgotPasswordAnyRole;
