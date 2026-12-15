// Saved delivery addresses (customer_addresses, the customer's own rows only).
import { must, myId, myProfile, sb } from '@shared/api/db';
import type { Address, AddressInput } from '@customer/types/customerModels';

type Row = Record<string, any>;

function toAddress(r: Row, name: string): Address {
  return {
    id: r.id,
    customer_id: r.user_id,
    label: r.label,
    recipient_name: name,
    phone: r.phone ?? '',
    address_line: r.address,
    city: r.city ?? '',
    latitude: r.lat ?? null,
    longitude: r.lng ?? null,
    is_default: !!r.is_default,
  };
}

async function myName(): Promise<string> {
  return (await myProfile().catch(() => null))?.full_name ?? 'Customer';
}

export async function listAddresses(): Promise<Address[]> {
  const uid = await myId();
  const [rows, name] = await Promise.all([
    must<Row[]>(sb().from('customer_addresses').select('*').eq('user_id', uid).order('is_default', { ascending: false }).order('created_at', { ascending: false })),
    myName(),
  ]);
  return (rows ?? []).map((r) => toAddress(r, name));
}

function toRow(input: Partial<AddressInput>): Row {
  const row: Row = {};
  if (input.label !== undefined) row.label = input.label.trim().slice(0, 40);
  if (input.address_line !== undefined) row.address = input.address_line.trim().slice(0, 300);
  if (input.city !== undefined) row.city = input.city.trim().slice(0, 60);
  if (input.phone !== undefined) row.phone = input.phone.replace(/[^\d+]/g, '') || null;
  if (input.latitude !== undefined) row.lat = input.latitude;
  if (input.longitude !== undefined) row.lng = input.longitude;
  if (input.is_default !== undefined) row.is_default = !!input.is_default;
  return row;
}

export async function createAddress(input: AddressInput): Promise<Address> {
  if (!input.label.trim() || !input.address_line.trim() || !input.city.trim()) {
    throw new Error('Please fill in all required address fields.');
  }
  const uid = await myId();
  if (input.is_default) await must(sb().from('customer_addresses').update({ is_default: false }).eq('user_id', uid).select('id'));
  const row = await must<Row>(sb().from('customer_addresses').insert({ ...toRow(input), user_id: uid }).select('*').single());
  return toAddress(row, input.recipient_name?.trim() || (await myName()));
}

export async function updateAddress(addressId: string, input: Partial<AddressInput>): Promise<Address> {
  const uid = await myId();
  if (input.is_default) await must(sb().from('customer_addresses').update({ is_default: false }).eq('user_id', uid).select('id'));
  const row = await must<Row>(sb().from('customer_addresses').update(toRow(input)).eq('id', addressId).select('*').single());
  return toAddress(row, await myName());
}

export async function deleteAddress(addressId: string): Promise<void> {
  await must(sb().from('customer_addresses').delete().eq('id', addressId).select('id'));
}

export async function setDefaultAddress(addressId: string): Promise<Address> {
  return updateAddress(addressId, { is_default: true });
}

export async function getAddress(addressId: string): Promise<Address | null> {
  const row = await must<Row | null>(sb().from('customer_addresses').select('*').eq('id', addressId).maybeSingle());
  return row ? toAddress(row, await myName()) : null;
}
