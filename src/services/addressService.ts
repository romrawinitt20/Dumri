import { supabase } from '../lib/supabase';

export type Address = {
  id: number;
  user_id: number;
  label: string | null;
  address_text: string;
  detail: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  lat: number;
  lng: number;
  is_default: boolean;
};

export async function getUserAddresses(): Promise<Address[]> {
  const { data, error } = await supabase
    .from('addresses')
    .select('*')
    .order('is_default', { ascending: false });

  if (error) {
    console.warn('Error fetching addresses:', error.message);
    return [];
  }
  return (data as Address[]) || [];
}

export async function saveAddress(
  address: Omit<Address, 'id' | 'user_id' | 'created_at'>
): Promise<Address | null> {
  const { data: userData } = await supabase.rpc('fn_my_user_id');
  const userId = userData;

  if (!userId) throw new Error('ไม่พบข้อมูลผู้ใช้');

  const { data, error } = await supabase
    .from('addresses')
    .insert({
      user_id: userId,
      label: address.label,
      address_text: address.address_text,
      detail: address.detail,
      contact_name: address.contact_name,
      contact_phone: address.contact_phone,
      lat: address.lat,
      lng: address.lng,
      is_default: address.is_default,
    })
    .select()
    .single();

  if (error) throw error;
  return data as Address;
}
