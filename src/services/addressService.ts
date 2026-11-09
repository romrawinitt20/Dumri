import { supabase } from '../lib/supabase';
import { DemoStore, type DemoAddress } from './demoStore';

export type Address = {
  id: number;
  user_id?: number;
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
  try {
    const { data, error } = await supabase
      .from('addresses')
      .select('*')
      .order('is_default', { ascending: false });

    if (!error && data && data.length > 0) {
      return data as Address[];
    }
  } catch (err: any) {
    console.warn('Supabase address fetch fallback:', err.message);
  }

  // Fallback to DemoStore
  const demoList = await DemoStore.getAddresses();
  return demoList.map((a) => ({
    id: a.id,
    label: a.label,
    address_text: a.address_text,
    detail: a.detail,
    contact_name: a.contact_name,
    contact_phone: a.contact_phone,
    lat: a.lat,
    lng: a.lng,
    is_default: a.is_default,
  }));
}

export async function saveAddress(
  address: Omit<Address, 'id' | 'user_id'>
): Promise<Address | null> {
  try {
    const { data: userData } = await supabase.rpc('fn_my_user_id');
    const userId = userData;

    if (userId) {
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

      if (!error && data) {
        return data as Address;
      }
    }
  } catch (err: any) {
    console.warn('Supabase saveAddress fallback:', err.message);
  }

  // Save to DemoStore
  const saved = await DemoStore.addAddress({
    label: address.label || 'ที่อยู่จัดส่ง',
    address_text: address.address_text,
    detail: address.detail || '',
    contact_name: address.contact_name || 'ลูกค้า',
    contact_phone: address.contact_phone || '080-000-0000',
    lat: address.lat,
    lng: address.lng,
  });

  return {
    id: saved.id,
    label: saved.label,
    address_text: saved.address_text,
    detail: saved.detail,
    contact_name: saved.contact_name,
    contact_phone: saved.contact_phone,
    lat: saved.lat,
    lng: saved.lng,
    is_default: saved.is_default,
  };
}
