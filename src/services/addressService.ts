import { supabase } from '../lib/supabase';
import { DemoStore } from './demoStore';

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

const ADDRESS_CACHE_TTL_MS = 20_000;
let addressesCache: { items: Address[]; fetchedAt: number } | null = null;
let inFlightAddresses: Promise<Address[]> | null = null;
let addressCacheVersion = 0;

export function getCachedUserAddressesSync(): Address[] | null {
  if (!addressesCache) return null;
  if (Date.now() - addressesCache.fetchedAt >= ADDRESS_CACHE_TTL_MS) return null;
  return addressesCache.items;
}

export function clearMemoryCache(): void {
  addressCacheVersion += 1;
  addressesCache = null;
  inFlightAddresses = null;
}

function roundCoord(val: number): number {
  return Number(Number(val).toFixed(6));
}

function sortAddressesDefaultFirst(list: Address[]): Address[] {
  return [...list].sort((a, b) => (b.is_default ? 1 : 0) - (a.is_default ? 1 : 0));
}

export async function getUserAddresses(): Promise<Address[]> {
  const cached = getCachedUserAddressesSync();
  if (cached) return cached;
  if (inFlightAddresses) return inFlightAddresses;

  const startVersion = addressCacheVersion;
  const flight = (async (): Promise<Address[]> => {
    try {
      const { data, error } = await supabase
        .from('addresses')
        .select('*')
        .order('is_default', { ascending: false });

      if (!error && data && data.length > 0) {
        const mapped = sortAddressesDefaultFirst(
          (data as Address[]).map((a) => ({
            ...a,
            lat: roundCoord(a.lat),
            lng: roundCoord(a.lng),
          }))
        );
        if (addressCacheVersion === startVersion) {
          addressesCache = { items: mapped, fetchedAt: Date.now() };
        }
        return mapped;
      }
    } catch (err: any) {
      console.warn('Supabase address fetch fallback:', err.message);
    }

    // Fallback to DemoStore
    const demoList = await DemoStore.getAddresses();
    const mappedDemo = sortAddressesDefaultFirst(
      demoList.map((a) => ({
        id: a.id,
        label: a.label,
        address_text: a.address_text,
        detail: a.detail,
        contact_name: a.contact_name,
        contact_phone: a.contact_phone,
        lat: roundCoord(a.lat),
        lng: roundCoord(a.lng),
        is_default: a.is_default,
      }))
    );
    if (addressCacheVersion === startVersion) {
      addressesCache = { items: mappedDemo, fetchedAt: Date.now() };
    }
    return mappedDemo;
  })().finally(() => {
    if (inFlightAddresses === flight) {
      inFlightAddresses = null;
    }
  });
  inFlightAddresses = flight;
  return flight;
}

export async function saveAddress(
  address: Omit<Address, 'id' | 'user_id'>
): Promise<Address | null> {
  const cleanLat = roundCoord(address.lat);
  const cleanLng = roundCoord(address.lng);

  try {
    const { data: userData } = await supabase.rpc('fn_my_user_id');
    const userId = userData;

    if (userId) {
      if (address.is_default) {
        await supabase
          .from('addresses')
          .update({ is_default: false })
          .eq('user_id', userId);
      }

      const { data, error } = await supabase
        .from('addresses')
        .insert({
          user_id: userId,
          label: address.label,
          address_text: address.address_text,
          detail: address.detail,
          contact_name: address.contact_name,
          contact_phone: address.contact_phone,
          lat: cleanLat,
          lng: cleanLng,
          is_default: address.is_default,
        })
        .select()
        .single();

      if (!error && data) {
        clearMemoryCache();
        return {
          ...(data as Address),
          lat: cleanLat,
          lng: cleanLng,
        };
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
    contact_name: address.contact_name || '',
    contact_phone: address.contact_phone || '',
    lat: cleanLat,
    lng: cleanLng,
    is_default: address.is_default,
  });
  clearMemoryCache();

  return {
    id: saved.id,
    label: saved.label,
    address_text: saved.address_text,
    detail: saved.detail,
    contact_name: saved.contact_name,
    contact_phone: saved.contact_phone,
    lat: roundCoord(saved.lat),
    lng: roundCoord(saved.lng),
    is_default: saved.is_default,
  };
}

export async function upsertSpecialAddress(
  address: Address
): Promise<Address> {
  const cleanLat = roundCoord(address.lat);
  const cleanLng = roundCoord(address.lng);
  const saved = await DemoStore.upsertSpecialAddress({
    id: address.id,
    label: address.label || 'ที่อยู่จัดส่ง',
    address_text: address.address_text,
    detail: address.detail || '',
    contact_name: address.contact_name || '',
    contact_phone: address.contact_phone || '',
    lat: cleanLat,
    lng: cleanLng,
    is_default: address.is_default,
  });
  clearMemoryCache();

  return {
    id: saved.id,
    label: saved.label,
    address_text: saved.address_text,
    detail: saved.detail,
    contact_name: saved.contact_name,
    contact_phone: saved.contact_phone,
    lat: roundCoord(saved.lat),
    lng: roundCoord(saved.lng),
    is_default: saved.is_default,
  };
}

export async function updateUserAddress(
  id: number,
  patch: Partial<Omit<Address, 'id' | 'user_id'>>
): Promise<Address | null> {
  const normalizedPatch: Partial<Omit<Address, 'id' | 'user_id'>> = {
    ...patch,
    ...(typeof patch.lat === 'number' ? { lat: roundCoord(patch.lat) } : {}),
    ...(typeof patch.lng === 'number' ? { lng: roundCoord(patch.lng) } : {}),
  };

  try {
    if (normalizedPatch.is_default) {
      const { data: userData } = await supabase.rpc('fn_my_user_id');
      if (userData) {
        await supabase
          .from('addresses')
          .update({ is_default: false })
          .eq('user_id', userData);
      }
    }

    const { error } = await supabase
      .from('addresses')
      .update(normalizedPatch)
      .eq('id', id);

    if (!error) {
      clearMemoryCache();
      const addresses = await getUserAddresses();
      const updated = addresses.find((a) => a.id === id);
      if (updated) return updated;
    }
  } catch (err: any) {
    console.warn('Supabase updateUserAddress fallback:', err.message);
  }

  const updated = await DemoStore.updateAddress(id, {
    label: normalizedPatch.label ?? undefined,
    address_text: normalizedPatch.address_text ?? undefined,
    detail: normalizedPatch.detail ?? undefined,
    contact_name: normalizedPatch.contact_name ?? undefined,
    contact_phone: normalizedPatch.contact_phone ?? undefined,
    lat: normalizedPatch.lat ?? undefined,
    lng: normalizedPatch.lng ?? undefined,
    is_default: normalizedPatch.is_default ?? undefined,
  });
  clearMemoryCache();

  if (!updated) return null;
  return {
    id: updated.id,
    label: updated.label,
    address_text: updated.address_text,
    detail: updated.detail,
    contact_name: updated.contact_name,
    contact_phone: updated.contact_phone,
    lat: roundCoord(updated.lat),
    lng: roundCoord(updated.lng),
    is_default: updated.is_default,
  };
}

export async function deleteUserAddress(id: number): Promise<void> {
  try {
    await supabase.from('addresses').delete().eq('id', id);
  } catch (err: any) {
    console.warn('Supabase deleteUserAddress fallback:', err.message);
  }
  await DemoStore.deleteAddress(id);
  clearMemoryCache();
}

export async function setDefaultUserAddress(id: number): Promise<void> {
  try {
    const { data: userData } = await supabase.rpc('fn_my_user_id');
    if (userData) {
      await supabase.from('addresses').update({ is_default: false }).eq('user_id', userData);
      await supabase.from('addresses').update({ is_default: true }).eq('id', id);
    }
  } catch (err: any) {
    console.warn('Supabase setDefaultUserAddress fallback:', err.message);
  }
  await DemoStore.setDefaultAddress(id);
  clearMemoryCache();
}
