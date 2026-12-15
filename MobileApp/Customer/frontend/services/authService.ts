// Customer sign-in helpers. Everything goes through the shared account
// functions (one database for farmers, customers and riders).
import { signInWithGoogle as googleSignIn } from '@shared/api/googleAuth';
import { loginAny, resendSignupEmail, signUpAccount, verifyEmailCode } from '@shared/services/authService';
import { getProfile } from '@customer/services/accountService';
import type { CustomerProfile } from '@customer/types/customerModels';

export async function signInWithGoogle(): Promise<void> {
  await googleSignIn();
}

export async function sendVerificationLink(email: string): Promise<void> {
  await resendSignupEmail(email);
}

export interface CustomerSignupInput {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  password: string;
}

export interface SignupOut {
  needs_verification: boolean;
}

export async function signupCustomer(input: CustomerSignupInput): Promise<SignupOut> {
  const { needsEmailCode } = await signUpAccount({
    role: 'customer',
    name: `${input.firstName} ${input.lastName}`.trim(),
    email: input.email,
    phone: input.phone,
    password: input.password,
  });
  return { needs_verification: needsEmailCode };
}

export async function verifyEmail(email: string, token: string): Promise<CustomerProfile> {
  await verifyEmailCode(email, token);
  return getMyProfile();
}

export async function loginCustomer(email: string, password: string): Promise<CustomerProfile> {
  const { role } = await loginAny(email, password);
  if (role !== 'customer') throw new Error('This account is not a customer account.');
  return getMyProfile();
}

export async function getMyProfile(): Promise<CustomerProfile> {
  return (await getProfile()) as CustomerProfile;
}
