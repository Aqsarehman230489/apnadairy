// Messages to the rider and rating the rider, for one order.
// The "delivery id" in the app is the order id.
import { rpc } from '@shared/api/db';
import { getOrderMessages, sendOrderMessage } from '@customer/services/chatService';

export interface RiderMessage {
  from: string;
  sender_role?: string | null;
  text: string;
  created_at: string;
}

export async function getRiderMessages(deliveryId: string): Promise<RiderMessage[]> {
  return (await getOrderMessages(deliveryId)).map((m) => ({
    from: m.from,
    sender_role: m.sender_role,
    text: m.text,
    created_at: m.created_at ?? '',
  }));
}

export async function sendRiderMessage(deliveryId: string, text: string): Promise<RiderMessage[]> {
  return (await sendOrderMessage(deliveryId, text)).map((m) => ({
    from: m.from,
    sender_role: m.sender_role,
    text: m.text,
    created_at: m.created_at ?? '',
  }));
}

export async function rateDelivery(deliveryId: string, rating: number, _comment?: string): Promise<void> {
  await rpc('rate_rider', { p_order: deliveryId, p_rating: Math.round(rating) });
}
