import { supabase } from '../lib/supabase';
import type { DBOrderItemPayload } from '../context/CartContext';
import type { PaymentMethod } from '../types/database.types';

export type OrderQuote = {
  distance_km: number;
  subtotal: number;
  delivery_fee: number;
  platform_fee: number;
  total_amount: number;
};

export async function quoteOrder(
  merchantId: number,
  addressId: number,
  items: DBOrderItemPayload[]
): Promise<OrderQuote> {
  const { data, error } = await supabase.rpc('fn_quote_order', {
    p_merchant_id: merchantId,
    p_address_id: addressId,
    p_items: items,
  });

  if (error) throw error;
  if (!data || data.length === 0) throw new Error('ไม่สามารถคำนวณราคาได้');

  const row = data[0];
  return {
    distance_km: Number(row.distance_km || 0),
    subtotal: Number(row.subtotal || 0),
    delivery_fee: Number(row.delivery_fee || 0),
    platform_fee: Number(row.platform_fee || 0),
    total_amount: Number(row.total_amount || 0),
  };
}

export async function placeOrder(
  merchantId: number,
  addressId: number,
  items: DBOrderItemPayload[],
  paymentMethod: PaymentMethod,
  note?: string
): Promise<number> {
  const { data, error } = await supabase.rpc('fn_place_order', {
    p_merchant_id: merchantId,
    p_address_id: addressId,
    p_items: items,
    p_payment_method: paymentMethod,
    p_note: note || '',
  });

  if (error) throw error;
  return Number(data);
}

export async function submitPayment(
  orderId: number,
  paymentMethod: PaymentMethod,
  slipUrl: string
): Promise<number> {
  const { data, error } = await supabase.rpc('fn_submit_payment', {
    p_order_id: orderId,
    p_method: paymentMethod,
    p_slip_url: slipUrl,
  });

  if (error) throw error;
  return Number(data);
}

export async function getOrderDetail(orderId: number) {
  const { data, error } = await supabase.rpc('fn_order_detail', {
    p_order_id: orderId,
  });

  if (error) throw error;
  return data;
}

export async function cancelOrderByCustomer(orderId: number, reason: string): Promise<void> {
  const { error } = await supabase.rpc('fn_cancel_order_by_customer', {
    p_order_id: orderId,
    p_reason: reason,
  });

  if (error) throw error;
}

export async function uploadPaymentSlip(
  userId: number,
  orderId: number,
  fileUri: string,
  fileExt: string = 'jpg'
): Promise<string> {
  const fileName = `slip_${Date.now()}.${fileExt}`;
  const filePath = `${userId}/${orderId}/${fileName}`;

  // Fetch local file blob
  const response = await fetch(fileUri);
  const blob = await response.blob();

  const { data, error } = await supabase.storage
    .from('payment-slips')
    .upload(filePath, blob, {
      contentType: `image/${fileExt === 'png' ? 'png' : 'jpeg'}`,
      upsert: true,
    });

  if (error) throw error;
  return data.path;
}
