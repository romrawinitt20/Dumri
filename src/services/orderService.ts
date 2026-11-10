import { supabase } from '../lib/supabase';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DBOrderItemPayload } from '../context/CartContext';
import type { PaymentMethod } from '../types/database.types';
import { DemoStore } from './demoStore';
import {
  calculateDeliveryFee,
  calculateDistanceKm,
  calculatePlatformFee,
  SHOP_COORDINATES,
} from '../utils/pricing';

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
  try {
    const { data, error } = await supabase.rpc('fn_quote_order', {
      p_merchant_id: merchantId,
      p_address_id: addressId,
      p_items: items,
    });

    if (!error && data && data.length > 0) {
      const row = data[0];
      return {
        distance_km: Number(row.distance_km || 0),
        subtotal: Number(row.subtotal || 0),
        delivery_fee: Number(row.delivery_fee || 0),
        platform_fee: Number(row.platform_fee || 0),
        total_amount: Number(row.total_amount || 0),
      };
    }
  } catch (err: any) {
    console.warn('Supabase quote fallback:', err.message);
  }

  // 1. Calculate actual distance based on address and shop coordinates
  const addresses = await DemoStore.getAddresses();
  const addr = addresses.find((a) => a.id === addressId) || addresses[0];
  const shopCoords = SHOP_COORDINATES[merchantId || 2] || SHOP_COORDINATES[2];

  let distance_km = 1.5;
  if (addr && shopCoords) {
    distance_km = calculateDistanceKm(shopCoords.lat, shopCoords.lng, addr.lat, addr.lng);
  }

  // 2. Calculate delivery fee according to DB pricing_tiers
  const delivery_fee = calculateDeliveryFee(distance_km);

  // 3. Exact Dumri subtotal
  const subtotal = items.reduce((sum, item) => {
    const optExtra = (item.options || []).reduce(
      (s: number, o: { extra_price?: number }) => s + (o.extra_price || 0),
      0
    );
    const itemPrice = item.price || 60;
    return sum + (itemPrice + optExtra) * item.quantity;
  }, 0);

  // 4. Platform fee (3-tier)
  const platform_fee = calculatePlatformFee(subtotal);
  const total_amount = subtotal + delivery_fee + platform_fee;

  return {
    distance_km,
    subtotal,
    delivery_fee,
    platform_fee,
    total_amount,
  };
}

export async function placeOrder(
  merchantId: number,
  addressId: number,
  items: DBOrderItemPayload[],
  paymentMethod: PaymentMethod,
  note?: string
): Promise<number> {
  try {
    const { data, error } = await supabase.rpc('fn_place_order', {
      p_merchant_id: merchantId,
      p_address_id: addressId,
      p_items: items,
      p_payment_method: paymentMethod,
      p_note: note || '',
    });

    if (!error && data) {
      return Number(data);
    }
  } catch (err: any) {
    console.warn('Supabase placeOrder fallback:', err.message);
  }

  // Strict Rule: Cash cannot exceed 500 THB
  const quote = await quoteOrder(merchantId, addressId, items);
  if (paymentMethod === 'cash' && quote.total_amount > 500) {
    throw new Error('ยอดรวมเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน');
  }

  // GP 7% calculation
  const gp_percent = 7;
  const gp_amount = Number(((quote.subtotal * gp_percent) / 100).toFixed(2));
  const merchant_payout = Number((quote.subtotal - gp_amount).toFixed(2));
  const rider_payout = quote.delivery_fee; // 100% of delivery fee to rider

  const mappedItems = items.map((i) => ({
    name: i.name || 'เมนูอาหาร',
    quantity: i.quantity,
    price: i.price || 60,
    options: (i.options || []).map((o: { name: string }) => o.name),
    note: i.note,
  }));

  const shopNames: Record<number, string> = {
    1: 'Khao Man Gai Midnight',
    2: 'Khao Man Gai Midnight',
    3: 'Khao Man Gai Midnight',
    4: 'Khao Man Gai Midnight',
  };

  const addresses = await DemoStore.getAddresses();
  const addr = addresses.find((a) => a.id === addressId) || addresses[0];

  // Resolve active customer profile dynamically
  let activeCustomerId = 7;
  let activeCustomerName = addr?.contact_name || 'ลูกค้าทั่วไป';
  let activeCustomerPhone = addr?.contact_phone || '081-234-5678';
  try {
    const rawProfile = await AsyncStorage.getItem('dumri_active_profile');
    if (rawProfile) {
      const p = JSON.parse(rawProfile);
      if (p.id) activeCustomerId = p.id;
      if (p.full_name) activeCustomerName = p.full_name;
      if (p.phone) activeCustomerPhone = p.phone;
    }
  } catch {}

  const created = await DemoStore.addOrder({
    customer_id: activeCustomerId,
    merchant_id: merchantId,
    rider_id: null,
    shop_name: shopNames[merchantId] || 'ร้านอาหาร Dumri',
    shop_address: 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
    customer_name: activeCustomerName,
    customer_phone: activeCustomerPhone,
    status: 'placed',
    delivery_address: addr?.address_text || 'คอนโด ลิฟวิง อารีย์ ซอย 1, สามเสนใน, พญาไท, กรุงเทพฯ',
    delivery_detail: addr?.detail || undefined,
    distance_km: quote.distance_km,
    subtotal: quote.subtotal,
    delivery_fee: quote.delivery_fee,
    platform_fee: quote.platform_fee,
    total_amount: quote.total_amount,
    gp_percent,
    gp_amount,
    merchant_payout,
    rider_payout,
    payment_method: paymentMethod,
    payment_status: paymentMethod === 'cash' ? 'unpaid' : 'paid',
    items: mappedItems,
    placed_at: new Date().toISOString(),
  });

  return created.id;
}

export async function submitPayment(
  orderId: number,
  paymentMethod: PaymentMethod,
  slipUrl: string
): Promise<number> {
  try {
    const { data, error } = await supabase.rpc('fn_submit_payment', {
      p_order_id: orderId,
      p_method: paymentMethod,
      p_slip_url: slipUrl,
    });

    if (!error && data) {
      return Number(data);
    }
  } catch (err: any) {
    console.warn('Supabase submitPayment fallback:', err.message);
  }

  await DemoStore.updateOrderStatus(orderId, 'placed', {
    payment_status: 'paid',
    slip_url: slipUrl,
  });

  return orderId;
}

export async function getOrderDetail(orderId: number) {
  try {
    const { data, error } = await supabase.rpc('fn_order_detail', {
      p_order_id: orderId,
    });

    if (!error && data && data.length > 0) {
      return data[0];
    }
  } catch (err: any) {
    console.warn('Supabase getOrderDetail fallback:', err.message);
  }

  const orders = await DemoStore.getOrders();
  const found = orders.find((o) => o.id === Number(orderId));
  if (found) {
    let hasReview = false;
    try {
      const reviews = await DemoStore.getReviews(found.merchant_id);
      hasReview = reviews.some((r) => r.order_id === found.id);
    } catch {}

    const orderSubtotal = Number(found.subtotal) || found.items.reduce((s, it) => s + (it.price * it.quantity), 0);
    const orderDeliveryFee = Number(found.delivery_fee) || 15;
    const orderPlatformFee = Number(found.platform_fee) || 2;
    const orderTotalAmount = Number(found.total_amount) || (orderSubtotal + orderDeliveryFee + orderPlatformFee);
    const orderPlacedAt = found.placed_at || new Date().toISOString();
    const orderDropAddress = found.delivery_address || 'คอนโด ลิฟวิง อารีย์ ซอย 1, สามเสนใน, พญาไท, กรุงเทพฯ';

    return {
      // Top-level normalized fields (matches Supabase fn_order_detail return shape)
      id: found.id,
      order_no: found.order_no || `DMR-${found.id}`,
      status: found.status,
      customer_id: found.customer_id,
      merchant_id: found.merchant_id,
      rider_id: found.rider_id,
      subtotal: orderSubtotal,
      delivery_fee: orderDeliveryFee,
      platform_fee: orderPlatformFee,
      total_amount: orderTotalAmount,
      payment_method: found.payment_method || 'promptpay',
      payment_status: found.payment_status || 'unpaid',
      slip_url: found.slip_url,
      shop_name: found.shop_name || 'ร้านอาหาร Dumri',
      shop_address: found.shop_address || 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
      pickup_address: found.shop_address || 'ซอยอารีย์ 2 พญาไท กรุงเทพฯ',
      drop_address: orderDropAddress,
      delivery_address: orderDropAddress,
      drop_detail: found.delivery_detail,
      contact_phone: found.customer_phone || '089-123-4567',
      distance_km: Number(found.distance_km) || 1.8,
      placed_at: orderPlacedAt,
      created_at: orderPlacedAt,
      merchant_name: found.shop_name || 'ร้านอาหาร Dumri',
      merchant_phone: '089-876-5432',
      rider_name: found.rider_id ? 'กิตติพงษ์ ว่องไว' : null,
      rider_phone: found.rider_id ? '085-555-5555' : null,
      rider_plate: found.rider_id ? '1กข-9999 กทม.' : null,
      has_review: hasReview,
      items: found.items.map((item, idx) => ({
        id: idx + 1,
        item_name: item.name,
        quantity: item.quantity,
        price: item.price,
        line_total: item.price * item.quantity,
        note: item.note,
        options: (item.options || []).map((opt) => (typeof opt === 'string' ? opt : (opt as any).name || opt)),
      })),
      // Also provide nested .order for any legacy access
      order: {
        id: found.id,
        order_no: found.order_no || `DMR-${found.id}`,
        status: found.status,
        subtotal: orderSubtotal,
        delivery_fee: orderDeliveryFee,
        platform_fee: orderPlatformFee,
        total_amount: orderTotalAmount,
        payment_method: found.payment_method || 'promptpay',
        payment_status: found.payment_status || 'unpaid',
        slip_url: found.slip_url,
        pickup_address: found.shop_address,
        drop_address: orderDropAddress,
        delivery_address: orderDropAddress,
        drop_detail: found.delivery_detail,
        distance_km: Number(found.distance_km) || 1.8,
        placed_at: orderPlacedAt,
        created_at: orderPlacedAt,
        merchant_name: found.shop_name,
        merchant_phone: '089-876-5432',
        rider_name: found.rider_id ? 'กิตติพงษ์ ว่องไว' : null,
        rider_phone: found.rider_id ? '085-555-5555' : null,
        rider_plate: found.rider_id ? '1กข-9999 กทม.' : null,
      },
      timeline: [
        { status: 'placed', title: 'สั่งซื้อสำเร็จ', time: '10:00' },
        { status: 'merchant_accepted', title: 'ร้านค้ารับออเดอร์', time: '10:02' },
        { status: 'preparing', title: 'กำลังปรุงอาหาร', time: '10:05' },
        { status: 'rider_assigned', title: 'ไรเดอร์รับงาน', time: '10:10' },
        { status: 'delivering', title: 'กำลังนำส่ง', time: '10:20' },
        { status: 'delivered', title: 'ส่งเรียบร้อย', time: '10:35' },
      ],
    };
  }

  throw new Error('ไม่พบข้อมูลคำสั่งซื้อ');
}

export async function cancelOrderByCustomer(orderId: number, reason: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('fn_cancel_order_by_customer', {
      p_order_id: orderId,
      p_reason: reason,
    });

    if (!error) return;
  } catch (err: any) {
    console.warn('Supabase cancelOrder fallback:', err.message);
  }

  await DemoStore.updateOrderStatus(orderId, 'cancelled');
}

export async function uploadPaymentSlip(
  userId: number,
  orderId: number,
  fileUri: string,
  fileExt: string = 'jpg'
): Promise<string> {
  const fileName = `slip_${Date.now()}.${fileExt}`;
  const filePath = `${userId}/${orderId}/${fileName}`;

  try {
    const response = await fetch(fileUri);
    const blob = await response.blob();
    const { error } = await supabase.storage.from('payment-slips').upload(filePath, blob, {
      contentType: `image/${fileExt === 'png' ? 'png' : 'jpeg'}`,
      upsert: true,
    });

    if (!error) {
      const { data: pubData } = supabase.storage.from('payment-slips').getPublicUrl(filePath);
      return pubData.publicUrl;
    }
  } catch (e: any) {
    console.warn('Storage upload fallback:', e.message);
  }

  return fileUri || `https://images.unsplash.com/photo-1554415707-9e49017aed81?q=80&w=400`;
}
