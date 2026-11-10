import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { MenuItem, MenuItemOption } from '../types/database.types';

const STORAGE_KEY_MENU = 'dumri_merchant_menu_items_v2';

export const DEFAULT_KHAO_MAN_GAI_ITEMS: MenuItem[] = [
  {
    id: 201,
    merchant_id: 2,
    category_id: 1,
    name: 'ข้าวมันไก่ตอนเนื้อน่อง',
    description: 'ไก่ตอนต้มเนื้อนุ่มชุ่มฉ่ำ ข้าวมันหอมกระเทียม พร้อมน้ำจิ้มเต้าเจี้ยวและน้ำซุป',
    price: 65,
    image_url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400',
    is_available: true,
    sort_order: 1,
    options: [
      { id: 301, name: 'เพิ่มตับไก่', extra_price: 15 },
      { id: 302, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
      { id: 303, name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
      { id: 304, name: 'เพิ่มข้าวมัน', extra_price: 15 },
    ],
  },
  {
    id: 202,
    merchant_id: 2,
    category_id: 1,
    name: 'ข้าวมันไก่ทอดกรอบ',
    description: 'สะโพกไก่ชุบแป้งทอดกรอบนอกนุ่มใน น้ำจิ้มไก่หวานสูตรเด็ด',
    price: 65,
    image_url: 'https://images.unsplash.com/photo-1541544741938-0af808871cc0?q=80&w=400',
    is_available: true,
    sort_order: 2,
    options: [
      { id: 305, name: 'พิเศษเพิ่มไก่ทอด', extra_price: 20 },
      { id: 306, name: 'เพิ่มข้าวมัน', extra_price: 15 },
      { id: 307, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
    ],
  },
  {
    id: 203,
    merchant_id: 2,
    category_id: 1,
    name: 'ข้าวมันไก่ผสม (ต้ม+ทอด)',
    description: 'ครบเครื่องทั้งไก่ต้มเนื้อน่องและไก่ทอดกรอบ อิ่มจุใจ',
    price: 75,
    image_url: 'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=400',
    is_available: true,
    sort_order: 3,
    options: [
      { id: 308, name: 'พิเศษไก่ 2 อย่าง', extra_price: 25 },
      { id: 309, name: 'เพิ่มข้าวมัน', extra_price: 15 },
      { id: 310, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
    ],
  },
  {
    id: 204,
    merchant_id: 2,
    category_id: 2,
    name: 'ต้มยำไก่มะนาวดอง',
    description: 'ต้มยำน้ำใสรสจัดจ้าน หอมกลิ่นมะนาวดอง ซดคล่องคอ',
    price: 55,
    image_url: 'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=400',
    is_available: true,
    sort_order: 4,
    options: [
      { id: 311, name: 'พิเศษเนื้อไก่', extra_price: 15 },
      { id: 312, name: 'เพิ่มข้าวสวย', extra_price: 10 },
    ],
  },
  {
    id: 205,
    merchant_id: 2,
    category_id: 3,
    name: 'ชาไทยเย็น หวานมัน',
    description: 'ชาไทยแท้ ชงสด หอมเข้มข้น หวานมันกำลังดี',
    price: 35,
    image_url: 'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=400',
    is_available: true,
    sort_order: 5,
    options: [
      { id: 313, name: 'หวานน้อย (50%)', extra_price: 0 },
      { id: 314, name: 'ไม่หวาน (0%)', extra_price: 0 },
      { id: 315, name: 'เพิ่มไข่มุกหนึบ', extra_price: 10 },
    ],
  },
];

type MenuListener = (items: MenuItem[]) => void;
const listeners = new Set<MenuListener>();

export const MenuService = {
  subscribe(listener: MenuListener) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  notify(items: MenuItem[]) {
    listeners.forEach((fn) => {
      try {
        fn(items);
      } catch (e) {
        console.warn('MenuService notify error:', e);
      }
    });
  },

  async getMenuItems(merchantId: number = 2): Promise<MenuItem[]> {
    try {
      // 1. Try local AsyncStorage cache
      const stored = await AsyncStorage.getItem(STORAGE_KEY_MENU);
      if (stored) {
        const parsed = JSON.parse(stored) as MenuItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }

      // 2. Try Supabase
      try {
        const { data, error } = await supabase
          .from('menu_items')
          .select('*, option_groups(*, options(*))')
          .eq('merchant_id', merchantId)
          .order('id', { ascending: true });

        if (!error && data && data.length > 0) {
          const mapped: MenuItem[] = data.map((item: any) => {
            const opts: MenuItemOption[] = [];
            if (item.option_groups) {
              item.option_groups.forEach((g: any) => {
                if (g.options) {
                  g.options.forEach((o: any) => {
                    opts.push({
                      id: o.id,
                      name: o.name,
                      extra_price: Number(o.extra_price || 0),
                    });
                  });
                }
              });
            }
            return {
              id: item.id,
              merchant_id: item.merchant_id,
              category_id: item.category_id,
              name: item.name,
              description: item.description,
              price: Number(item.price),
              image_url: item.image_url,
              is_available: item.is_available,
              sort_order: item.sort_order || 1,
              options: opts.length > 0 ? opts : undefined,
            };
          });

          await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(mapped));
          return mapped;
        }
      } catch (sbErr) {
        console.warn('Supabase menu fetch fallback:', sbErr);
      }

      // 3. Fallback to default catalog
      await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(DEFAULT_KHAO_MAN_GAI_ITEMS));
      return DEFAULT_KHAO_MAN_GAI_ITEMS;
    } catch {
      return DEFAULT_KHAO_MAN_GAI_ITEMS;
    }
  },

  async saveMenuItem(
    itemData: {
      id?: number;
      name: string;
      price: number;
      description?: string | null;
      image_url?: string | null;
      is_available?: boolean;
      options?: MenuItemOption[];
    },
    merchantId: number = 2
  ): Promise<MenuItem> {
    const currentItems = await this.getMenuItems(merchantId);
    let updatedItem: MenuItem;

    if (itemData.id) {
      // Update existing item
      const index = currentItems.findIndex((it) => it.id === itemData.id);
      if (index >= 0) {
        updatedItem = {
          ...currentItems[index],
          name: itemData.name.trim(),
          price: itemData.price,
          description: itemData.description?.trim() || null,
          image_url: itemData.image_url !== undefined ? itemData.image_url : currentItems[index].image_url,
          is_available: itemData.is_available !== undefined ? itemData.is_available : currentItems[index].is_available,
          options: itemData.options || [],
        };
        currentItems[index] = updatedItem;
      } else {
        updatedItem = {
          id: itemData.id,
          merchant_id: merchantId,
          category_id: 1,
          name: itemData.name.trim(),
          price: itemData.price,
          description: itemData.description?.trim() || null,
          image_url: itemData.image_url || null,
          is_available: itemData.is_available !== undefined ? itemData.is_available : true,
          sort_order: currentItems.length + 1,
          options: itemData.options || [],
        };
        currentItems.push(updatedItem);
      }
    } else {
      // Create new item
      const nextId =
        currentItems.length > 0 ? Math.max(...currentItems.map((i) => i.id)) + 1 : 201;
      updatedItem = {
        id: nextId,
        merchant_id: merchantId,
        category_id: 1,
        name: itemData.name.trim(),
        price: itemData.price,
        description: itemData.description?.trim() || null,
        image_url: itemData.image_url || null,
        is_available: itemData.is_available !== undefined ? itemData.is_available : true,
        sort_order: currentItems.length + 1,
        options: itemData.options || [],
      };
      currentItems.push(updatedItem);
    }

    // Persist to local storage
    await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(currentItems));
    this.notify(currentItems);

    // Sync to Supabase in background
    this.syncToSupabase(updatedItem, merchantId).catch((e) =>
      console.warn('Supabase sync skipped/failed:', e)
    );

    return updatedItem;
  },

  async deleteMenuItem(itemId: number, merchantId: number = 2): Promise<void> {
    const currentItems = await this.getMenuItems(merchantId);
    const filtered = currentItems.filter((it) => it.id !== itemId);
    await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(filtered));
    this.notify(filtered);

    // Delete in Supabase in background
    try {
      await supabase.from('menu_items').delete().eq('id', itemId);
    } catch (e) {
      console.warn('Supabase delete error:', e);
    }
  },

  async toggleAvailability(
    itemId: number,
    isAvailable: boolean,
    merchantId: number = 2
  ): Promise<void> {
    const currentItems = await this.getMenuItems(merchantId);
    const updated = currentItems.map((it) =>
      it.id === itemId ? { ...it, is_available: isAvailable } : it
    );
    await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(updated));
    this.notify(updated);

    try {
      await supabase
        .from('menu_items')
        .update({ is_available: isAvailable })
        .eq('id', itemId);
    } catch (e) {
      console.warn('Supabase toggle error:', e);
    }
  },

  async uploadMenuImage(fileUri: string, merchantId: number = 2): Promise<string> {
    try {
      const fileName = `menu_${Date.now()}_${Math.random().toString(36).substring(2, 8)}.jpg`;
      const filePath = `merchant_${merchantId}/${fileName}`;

      const response = await fetch(fileUri);
      const blob = await response.blob();

      const { error } = await supabase.storage
        .from('menu-items')
        .upload(filePath, blob, {
          contentType: 'image/jpeg',
          upsert: true,
        });

      if (!error) {
        const { data: pubData } = supabase.storage
          .from('menu-items')
          .getPublicUrl(filePath);
        if (pubData?.publicUrl) {
          return pubData.publicUrl;
        }
      }
    } catch (err: any) {
      console.warn('Upload image to Supabase fallback:', err.message);
    }

    // Fallback: return fileUri directly so the user sees their chosen image immediately
    return fileUri;
  },

  async syncToSupabase(item: MenuItem, merchantId: number) {
    try {
      const { data: upsertedItem, error: itemError } = await supabase
        .from('menu_items')
        .upsert(
          {
            id: item.id,
            merchant_id: merchantId,
            name: item.name,
            description: item.description,
            price: item.price,
            image_url: item.image_url,
            is_available: item.is_available,
            sort_order: item.sort_order,
          },
          { onConflict: 'id' }
        )
        .select()
        .single();

      if (itemError || !upsertedItem) return;

      // Sync options if present
      if (item.options && item.options.length > 0) {
        // Find or create option_group
        let groupId: number | null = null;
        const { data: existingGroups } = await supabase
          .from('option_groups')
          .select('id')
          .eq('item_id', upsertedItem.id)
          .limit(1);

        if (existingGroups && existingGroups.length > 0) {
          groupId = existingGroups[0].id;
        } else {
          const { data: newGroup } = await supabase
            .from('option_groups')
            .insert({
              item_id: upsertedItem.id,
              name: 'ตัวเลือกเพิ่มเติม',
              is_required: false,
              min_select: 0,
              max_select: 10,
            })
            .select()
            .single();
          if (newGroup) groupId = newGroup.id;
        }

        if (groupId) {
          // Replace options for this group
          await supabase.from('options').delete().eq('group_id', groupId);
          const optionRows = item.options.map((opt) => ({
            group_id: groupId,
            name: opt.name,
            extra_price: opt.extra_price,
          }));
          await supabase.from('options').insert(optionRows);
        }
      }
    } catch (e) {
      console.warn('Sync to Supabase error:', e);
    }
  },
};
