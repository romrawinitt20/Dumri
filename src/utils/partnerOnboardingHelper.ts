import { supabase } from '../lib/supabase';

/**
 * Checks whether a pending Merchant or Rider account has already submitted its onboarding profile
 * (shop address for merchants, vehicle plate for riders), with a 4-second network timeout fallback.
 */
export async function checkPartnerProfileSubmitted(
  role: 'merchant' | 'rider',
  userId: number
): Promise<boolean> {
  if (!userId || userId <= 0) return false;
  try {
    const queryPromise =
      role === 'merchant'
        ? supabase
            .from('merchant_profiles')
            .select('user_id, address_text')
            .eq('user_id', userId)
            .maybeSingle()
        : supabase
            .from('rider_profiles')
            .select('user_id, vehicle_plate')
            .eq('user_id', userId)
            .maybeSingle();

    const timeoutPromise = new Promise<{ data: null }>((resolve) =>
      setTimeout(() => resolve({ data: null }), 4000)
    );
    const result = (await Promise.race([queryPromise, timeoutPromise])) as { data: any };
    const row = result?.data;
    if (!row) return false;
    if (role === 'merchant') {
      return Boolean(row.address_text && row.address_text !== 'รอระบุที่อยู่ร้าน');
    }
    return Boolean(row.vehicle_plate && row.vehicle_plate !== 'รอระบุทะเบียน');
  } catch {
    return false;
  }
}
