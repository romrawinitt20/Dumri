import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { MenuItem, MenuItemOption, StoreOptionGroup } from '../types/database.types';

const STORAGE_KEY_MENU = 'dumri_merchant_menu_items_v2';
const STORAGE_KEY_OPTION_GROUPS = 'dumri_merchant_option_groups_v2';

export const DEFAULT_STORE_OPTION_GROUPS: StoreOptionGroup[] = [
  {
    id: 1,
    merchant_id: 2,
    name: 'ท็อปปิ้ง / เครื่องเคียงข้าวมันไก่',
    is_required: false,
    min_select: 0,
    max_select: 10,
    options: [
      { id: 301, name: 'เพิ่มตับไก่', extra_price: 15 },
      { id: 302, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
      { id: 303, name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
      { id: 304, name: 'เพิ่มข้าวมัน', extra_price: 15 },
      { id: 305, name: 'เพิ่มน้ำจิ้มเต้าเจี้ยว', extra_price: 10 },
    ],
  },
  {
    id: 2,
    merchant_id: 2,
    name: 'ระดับความหวาน (เครื่องดื่ม)',
    is_required: false,
    min_select: 0,
    max_select: 1,
    options: [
      { id: 313, name: 'หวานน้อย (50%)', extra_price: 0 },
      { id: 314, name: 'ไม่หวาน (0%)', extra_price: 0 },
      { id: 315, name: 'หวานปกติ (100%)', extra_price: 0 },
      { id: 316, name: 'เพิ่มไข่มุกหนึบ', extra_price: 10 },
    ],
  },
  {
    id: 3,
    merchant_id: 2,
    name: 'เครื่องเคียงและข้าวสวย',
    is_required: false,
    min_select: 0,
    max_select: 5,
    options: [
      { id: 320, name: 'เพิ่มข้าวสวยหอมมะลิ', extra_price: 10 },
      { id: 321, name: 'พิเศษเนื้อไก่', extra_price: 15 },
      { id: 322, name: 'เพิ่มไข่เจียว', extra_price: 15 },
    ],
  },
];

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
    option_group_ids: [1],
    options: [
      { id: 301, name: 'เพิ่มตับไก่', extra_price: 15 },
      { id: 302, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
      { id: 303, name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
      { id: 304, name: 'เพิ่มข้าวมัน', extra_price: 15 },
      { id: 305, name: 'เพิ่มน้ำจิ้มเต้าเจี้ยว', extra_price: 10 },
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
    option_group_ids: [1],
    options: [
      { id: 301, name: 'เพิ่มตับไก่', extra_price: 15 },
      { id: 302, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
      { id: 303, name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
      { id: 304, name: 'เพิ่มข้าวมัน', extra_price: 15 },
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
    option_group_ids: [1],
    options: [
      { id: 301, name: 'เพิ่มตับไก่', extra_price: 15 },
      { id: 302, name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
      { id: 303, name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
      { id: 304, name: 'เพิ่มข้าวมัน', extra_price: 15 },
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
    option_group_ids: [3],
    options: [
      { id: 320, name: 'เพิ่มข้าวสวยหอมมะลิ', extra_price: 10 },
      { id: 321, name: 'พิเศษเนื้อไก่', extra_price: 15 },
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
    option_group_ids: [2],
    options: [
      { id: 313, name: 'หวานน้อย (50%)', extra_price: 0 },
      { id: 314, name: 'ไม่หวาน (0%)', extra_price: 0 },
      { id: 315, name: 'หวานปกติ (100%)', extra_price: 0 },
      { id: 316, name: 'เพิ่มไข่มุกหนึบ', extra_price: 10 },
    ],
  },
];

type MenuListener = (items: MenuItem[]) => void;
type OptionGroupListener = (groups: StoreOptionGroup[]) => void;

const menuListeners = new Set<MenuListener>();
const groupListeners = new Set<OptionGroupListener>();

export const MenuService = {
  subscribe(listener: MenuListener) {
    menuListeners.add(listener);
    return () => {
      menuListeners.delete(listener);
    };
  },

  notify(items: MenuItem[]) {
    menuListeners.forEach((fn) => {
      try {
        fn(items);
      } catch (e) {
        console.warn('MenuService notify error:', e);
      }
    });
  },

  subscribeOptionGroups(listener: OptionGroupListener) {
    groupListeners.add(listener);
    return () => {
      groupListeners.delete(listener);
    };
  },

  notifyOptionGroups(groups: StoreOptionGroup[]) {
    groupListeners.forEach((fn) => {
      try {
        fn(groups);
      } catch (e) {
        console.warn('MenuService notifyOptionGroups error:', e);
      }
    });
  },

  // ----------------------------------------------------
  // Option Groups Management (แบบ Grab / LINE MAN)
  // ----------------------------------------------------
  async getOptionGroups(merchantId: number = 2): Promise<StoreOptionGroup[]> {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY_OPTION_GROUPS);
      if (stored) {
        const parsed = JSON.parse(stored) as StoreOptionGroup[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }

      // Default groups
      await AsyncStorage.setItem(
        STORAGE_KEY_OPTION_GROUPS,
        JSON.stringify(DEFAULT_STORE_OPTION_GROUPS)
      );
      return DEFAULT_STORE_OPTION_GROUPS;
    } catch {
      return DEFAULT_STORE_OPTION_GROUPS;
    }
  },

  async saveOptionGroup(
    groupData: {
      id?: number;
      name: string;
      is_required?: boolean;
      min_select?: number;
      max_select?: number;
      options: MenuItemOption[];
    },
    merchantId: number = 2
  ): Promise<StoreOptionGroup> {
    const currentGroups = await this.getOptionGroups(merchantId);
    let updatedGroup: StoreOptionGroup;

    if (groupData.id) {
      const index = currentGroups.findIndex((g) => g.id === groupData.id);
      if (index >= 0) {
        updatedGroup = {
          ...currentGroups[index],
          name: groupData.name.trim(),
          is_required: !!groupData.is_required,
          min_select: groupData.min_select ?? 0,
          max_select: groupData.max_select ?? 10,
          options: groupData.options,
        };
        currentGroups[index] = updatedGroup;
      } else {
        updatedGroup = {
          id: groupData.id,
          merchant_id: merchantId,
          name: groupData.name.trim(),
          is_required: !!groupData.is_required,
          min_select: groupData.min_select ?? 0,
          max_select: groupData.max_select ?? 10,
          options: groupData.options,
        };
        currentGroups.push(updatedGroup);
      }
    } else {
      const nextId =
        currentGroups.length > 0 ? Math.max(...currentGroups.map((g) => g.id)) + 1 : 1;
      updatedGroup = {
        id: nextId,
        merchant_id: merchantId,
        name: groupData.name.trim(),
        is_required: !!groupData.is_required,
        min_select: groupData.min_select ?? 0,
        max_select: groupData.max_select ?? 10,
        options: groupData.options,
      };
      currentGroups.push(updatedGroup);
    }

    await AsyncStorage.setItem(STORAGE_KEY_OPTION_GROUPS, JSON.stringify(currentGroups));
    this.notifyOptionGroups(currentGroups);

    // Also update any menu items that are linked to this group
    await this.refreshMenuItemsAttachedToGroup(updatedGroup, merchantId);

    return updatedGroup;
  },

  async deleteOptionGroup(groupId: number, merchantId: number = 2): Promise<void> {
    const currentGroups = await this.getOptionGroups(merchantId);
    const filtered = currentGroups.filter((g) => g.id !== groupId);
    await AsyncStorage.setItem(STORAGE_KEY_OPTION_GROUPS, JSON.stringify(filtered));
    this.notifyOptionGroups(filtered);

    // Remove group id from any menu items
    const menuItems = await this.getMenuItems(merchantId);
    let hasChanges = false;
    const updatedItems = menuItems.map((item) => {
      if (item.option_group_ids && item.option_group_ids.includes(groupId)) {
        hasChanges = true;
        const newGroupIds = item.option_group_ids.filter((id) => id !== groupId);
        return {
          ...item,
          option_group_ids: newGroupIds,
        };
      }
      return item;
    });

    if (hasChanges) {
      await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(updatedItems));
      this.notify(updatedItems);
    }
  },

  async refreshMenuItemsAttachedToGroup(group: StoreOptionGroup, merchantId: number) {
    const menuItems = await this.getMenuItems(merchantId);
    const groups = await this.getOptionGroups(merchantId);
    let hasChanges = false;

    const updatedItems = menuItems.map((item) => {
      if (item.option_group_ids && item.option_group_ids.includes(group.id)) {
        hasChanges = true;
        // Re-compose options from all attached groups
        const attachedGroups = groups.filter((g) => item.option_group_ids?.includes(g.id));
        const mergedOptions: MenuItemOption[] = [];
        attachedGroups.forEach((g) => {
          g.options.forEach((opt) => {
            if (!mergedOptions.some((existing) => existing.name === opt.name)) {
              mergedOptions.push(opt);
            }
          });
        });
        return {
          ...item,
          options: mergedOptions,
        };
      }
      return item;
    });

    if (hasChanges) {
      await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(updatedItems));
      this.notify(updatedItems);
    }
  },

  // ----------------------------------------------------
  // Menu Items Management
  // ----------------------------------------------------
  async getMenuItems(merchantId: number = 2): Promise<MenuItem[]> {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY_MENU);
      if (stored) {
        const parsed = JSON.parse(stored) as MenuItem[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }

      // Try Supabase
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
              option_group_ids: [1],
              options: opts.length > 0 ? opts : undefined,
            };
          });

          await AsyncStorage.setItem(STORAGE_KEY_MENU, JSON.stringify(mapped));
          return mapped;
        }
      } catch (sbErr) {
        console.warn('Supabase menu fetch fallback:', sbErr);
      }

      // Fallback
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
      option_group_ids?: number[];
      options?: MenuItemOption[];
    },
    merchantId: number = 2
  ): Promise<MenuItem> {
    const currentItems = await this.getMenuItems(merchantId);
    const groups = await this.getOptionGroups(merchantId);

    // Resolve options from attached groups if option_group_ids are provided
    let finalOptions: MenuItemOption[] = itemData.options || [];
    if (itemData.option_group_ids && itemData.option_group_ids.length > 0) {
      const selectedGroups = groups.filter((g) =>
        itemData.option_group_ids?.includes(g.id)
      );
      const groupOptions: MenuItemOption[] = [];
      selectedGroups.forEach((g) => {
        g.options.forEach((opt) => {
          if (!groupOptions.some((o) => o.name === opt.name)) {
            groupOptions.push(opt);
          }
        });
      });

      // Combine group options + any custom options
      finalOptions = groupOptions;
    }

    let updatedItem: MenuItem;

    if (itemData.id) {
      const index = currentItems.findIndex((it) => it.id === itemData.id);
      if (index >= 0) {
        updatedItem = {
          ...currentItems[index],
          name: itemData.name.trim(),
          price: itemData.price,
          description: itemData.description?.trim() || null,
          image_url:
            itemData.image_url !== undefined
              ? itemData.image_url
              : currentItems[index].image_url,
          is_available:
            itemData.is_available !== undefined
              ? itemData.is_available
              : currentItems[index].is_available,
          option_group_ids: itemData.option_group_ids || currentItems[index].option_group_ids,
          options: finalOptions,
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
          option_group_ids: itemData.option_group_ids || [],
          options: finalOptions,
        };
        currentItems.push(updatedItem);
      }
    } else {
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
        option_group_ids: itemData.option_group_ids || [],
        options: finalOptions,
      };
      currentItems.push(updatedItem);
    }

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

      if (item.options && item.options.length > 0) {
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
