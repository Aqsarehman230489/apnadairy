// Customers can buy as soon as their email is confirmed; ApnaDairy does not
// check customer documents. These calls keep the old screens working.
import { myProfile } from '@shared/api/db';

export type DocType = 'cnic_front' | 'cnic_back' | 'profile_photo';

export interface VerificationStatus {
  status: string;
  rejection_reason?: string | null;
  submitted_at?: string | null;
}

export interface DocumentUploadOut {
  path: string;
  doc_type: DocType;
}

export interface VerificationSubmitForm {
  full_name: string;
  phone: string;
  address: string;
  cnic_front_path?: string;
  cnic_back_path?: string;
  notes?: string;
}

export async function getVerificationStatus(): Promise<VerificationStatus> {
  const me = await myProfile();
  return { status: me.status === 'active' ? 'approved' : me.status, rejection_reason: null, submitted_at: null };
}

export async function uploadDocument(_uri: string, _name: string, _mimeType: string, docType: DocType): Promise<DocumentUploadOut> {
  return { path: '', doc_type: docType };
}

export async function submitVerification(_form: VerificationSubmitForm): Promise<{ id: string }> {
  return { id: (await myProfile()).id };
}
