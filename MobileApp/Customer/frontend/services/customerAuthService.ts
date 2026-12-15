// Older customer sign-up calls, kept as thin wrappers over the shared
// account functions so every screen uses the same database.
import { sb } from '@shared/api/db';
import { loginAny, resendSignupEmail, signUpAccount, verifyEmailCode } from '@shared/services/authService';
import { linkGoogleProfile } from '@shared/api/googleAuth';

export interface CustomerLoginOut {
  access_token: string;
  refresh_token?: string | null;
  role: string;
}

export async function loginCustomer(email: string, password: string): Promise<void> {
  await loginAny(email, password);
}

export interface CustomerSignupInput {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
  role?: 'customer' | 'rider';
}

export async function signupCustomer(input: CustomerSignupInput): Promise<void> {
  await signUpAccount({
    role: input.role ?? 'customer',
    name: `${input.firstName} ${input.lastName}`.trim(),
    email: input.email,
    phone: input.phone,
    password: input.password,
  });
}

export interface CustomerVerifyOut {
  loginRequired: boolean;
}

export async function verifyCustomerEmail(email: string, code: string, _role?: string): Promise<CustomerVerifyOut> {
  await verifyEmailCode(email, code);
  return { loginRequired: false };
}

export async function resendCustomerVerification(email: string): Promise<void> {
  await resendSignupEmail(email);
}

export async function sendCustomerVerificationLink(email: string): Promise<void> {
  await resendSignupEmail(email);
}

export interface CustomerLinkOut {
  created: boolean;
}

export async function linkCustomerGoogleProfile(
  firstName: string,
  lastName: string,
  phone: string,
  _accessToken?: string,
): Promise<CustomerLinkOut> {
  const { data } = await sb().auth.getSession();
  if (!data.session) throw new Error('Google session is missing. Please sign in with Google again.');
  return linkGoogleProfile('customer', { fullName: `${firstName} ${lastName}`.trim(), phone });
}
