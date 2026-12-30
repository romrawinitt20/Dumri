import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import { StorageUploadService } from './storageUploadService';
import type { MenuItem, MenuItemOption, MenuItemOptionGroup, StoreOptionGroup } from '../types/database.types';
import {
  matchesOptionGroupOnMenuItem,
  normalizeItemOptionGroups,
} from '../utils/menuOptionGroups';
import {
  normalizeMenuStock,
  validateOrderItemsStock,
  applyLocalStockDeduction,
  isMenuItemLowStock,
  isMenuItemSoldOut,
  type StockOrderLine,
} from '../utils/menuStock';

const STORAGE_KEY_MENU_PREFIX = 'dumri_merchant_menu_items_v3_';
const STORAGE_KEY_OPTION_GROUPS_PREFIX = 'dumri_merchant_option_groups_v3_';
const STORAGE_KEY_CATEGORIES_PREFIX = 'dumri_merchant_menu_categories_v1_';

export interface MerchantMenuCategory {
  id: number;
  merchant_id: number;
  name: string;
  sort_order: number;
}

function isValidMerchantId(merchantId: number): boolean {
  return Number.isFinite(merchantId) && merchantId > 0;
}

export function getMenuStorageKey(merchantId: number): string {
  const safeId = isValidMerchantId(merchantId) ? Math.floor(merchantId) : 0;
  return `${STORAGE_KEY_MENU_PREFIX}${safeId}`;
}

export function getOptionGroupsStorageKey(merchantId: number): string {
  const safeId = isValidMerchantId(merchantId) ? Math.floor(merchantId) : 0;
  return `${STORAGE_KEY_OPTION_GROUPS_PREFIX}${safeId}`;
}

export function getCategoriesStorageKey(merchantId: number): string {
  const safeId = isValidMerchantId(merchantId) ? Math.floor(merchantId) : 0;
  return `${STORAGE_KEY_CATEGORIES_PREFIX}${safeId}`;
}

type MenuListener = (items: MenuItem[], merchantId?: number) => void;
type OptionGroupListener = (groups: StoreOptionGroup[], merchantId?: number) => void;
type CategoryListener = (categories: MerchantMenuCategory[], merchantId?: number) => void;

const menuListeners = new Set<MenuListener>();
const groupListeners = new Set<OptionGroupListener>();
const categoryListeners = new Set<CategoryListener>();

const MENU_CACHE_TTL_MS = 30_000;
const MENU_STOCK_ALERT_STALE_TTL_MS = 60_000;

const menuItemsCache = new Map<number, { items: MenuItem[]; fetchedAt: number }>();
const categoriesCache = new Map<number, { items: MerchantMenuCategory[]; fetchedAt: number }>();
const optionGroupsCache = new Map<number, { items: StoreOptionGroup[]; fetchedAt: number }>();

const inFlightMenuItems = new Map<number, Promise<MenuItem[]>>();
const inFlightCategories = new Map<number, Promise<MerchantMenuCategory[]>>();
const inFlightOptionGroups = new Map<number, Promise<StoreOptionGroup[]>>();

const menuItemsEpoch = new Map<number, number>();
const categoriesEpoch = new Map<number, number>();
const optionGroupsEpoch = new Map<number, number>();

function bumpEpoch(map: Map<number, number>, merchantId: number): number {
  const next = (map.get(merchantId) || 0) + 1;
  map.set(merchantId, next);
  return next;
}

function inferCategoryMeta(item: MenuItem): MenuItem {
  const copy = { ...item };
  if (!copy.category_name) {
    if (copy.category_id === 2 || copy.name.includes('ต้ม') || copy.name.includes('ซุป') || copy.name.includes('แกง')) {
      copy.category_name = 'ต้มยำ & ซุป';
    } else if (copy.category_id === 3 || copy.name.includes('ชา') || copy.name.includes('น้ำ') || copy.name.includes('กาแฟ')) {
      copy.category_name = 'เครื่องดื่ม';
    } else if (copy.category_id === 4 || copy.name.includes('ทอด') || copy.name.includes('เกี๊ยว')) {
      copy.category_name = 'ของทานเล่น';
    } else {
      copy.category_name = 'อาหารจานหลัก';
    }
  }
  if (!copy.category_id) {
    if (copy.category_name === 'ต้มยำ & ซุป') copy.category_id = 2;
    else if (copy.category_name === 'เครื่องดื่ม') copy.category_id = 3;
    else if (copy.category_name === 'ของทานเล่น') copy.category_id = 4;
    else copy.category_id = 1;
  }
  return copy;
}

export const MenuService = {
  getCachedMenuItemsSync(merchantId: number): MenuItem[] | null {
    if (!isValidMerchantId(merchantId)) return null;
    return menuItemsCache.get(merchantId)?.items ?? null;
  },

  getCachedCategoriesSync(merchantId: number): MerchantMenuCategory[] | null {
    if (!isValidMerchantId(merchantId)) return null;
    return categoriesCache.get(merchantId)?.items ?? null;
  },

  getCachedOptionGroupsSync(merchantId: number): StoreOptionGroup[] | null {
    if (!isValidMerchantId(merchantId)) return null;
    return optionGroupsCache.get(merchantId)?.items ?? null;
  },

  clearMemoryCache(): void {
    for (const id of new Set([
      ...menuItemsCache.keys(),
      ...inFlightMenuItems.keys(),
      ...menuItemsEpoch.keys(),
    ])) {
      bumpEpoch(menuItemsEpoch, id);
    }
    for (const id of new Set([
      ...categoriesCache.keys(),
      ...inFlightCategories.keys(),
      ...categoriesEpoch.keys(),
    ])) {
      bumpEpoch(categoriesEpoch, id);
    }
    for (const id of new Set([
      ...optionGroupsCache.keys(),
      ...inFlightOptionGroups.keys(),
      ...optionGroupsEpoch.keys(),
    ])) {
      bumpEpoch(optionGroupsEpoch, id);
    }
    menuItemsCache.clear();
    categoriesCache.clear();
    optionGroupsCache.clear();
    inFlightMenuItems.clear();
    inFlightCategories.clear();
    inFlightOptionGroups.clear();
  },

  async getMenuStockAlertCounts(
    merchantId: number
  ): Promise<{ lowStockCount: number; outOfStockCount: number }> {
    if (!isValidMerchantId(merchantId)) {
      return { lowStockCount: 0, outOfStockCount: 0 };
    }
    const computeCounts = (
      list: ReadonlyArray<{
        is_available?: boolean;
        track_stock?: boolean | null;
        stock_quantity?: number | null;
      }>
    ) => {
      let lowStockCount = 0;
      let outOfStockCount = 0;
      for (const item of list) {
        if (isMenuItemSoldOut(item)) {
          outOfStockCount += 1;
        } else if (isMenuItemLowStock(item)) {
          lowStockCount += 1;
        }
      }
      return { lowStockCount, outOfStockCount };
    };

    const cached = menuItemsCache.get(merchantId);
    if (cached && Date.now() - cached.fetchedAt < MENU_STOCK_ALERT_STALE_TTL_MS) {
      return computeCounts(cached.items);
    }

    try {
      const { data, error } = await supabase
        .from('menu_items')
        .select('id, is_available, track_stock, stock_quantity')
        .eq('merchant_id', merchantId);
      if (!error && Array.isArray(data)) {
        return computeCounts(data);
      }
    } catch (e) {
      console.warn('MenuService getMenuStockAlertCounts warning:', e);
    }
    return { lowStockCount: 0, outOfStockCount: 0 };
  },

  subscribe(listener: MenuListener) {
    menuListeners.add(listener);
    return () => {
      menuListeners.delete(listener);
    };
  },

  notify(items: MenuItem[], merchantId?: number) {
    if (merchantId !== undefined && isValidMerchantId(merchantId)) {
      bumpEpoch(menuItemsEpoch, merchantId);
      menuItemsCache.set(merchantId, { items, fetchedAt: Date.now() });
      inFlightMenuItems.delete(merchantId);
    }
    menuListeners.forEach((fn) => {
      try {
        fn(items, merchantId);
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

  notifyOptionGroups(groups: StoreOptionGroup[], merchantId?: number) {
    if (merchantId !== undefined && isValidMerchantId(merchantId)) {
      bumpEpoch(optionGroupsEpoch, merchantId);
      optionGroupsCache.set(merchantId, { items: groups, fetchedAt: Date.now() });
      inFlightOptionGroups.delete(merchantId);
    }
    groupListeners.forEach((fn) => {
      try {
        fn(groups, merchantId);
      } catch (e) {
        console.warn('MenuService notifyOptionGroups error:', e);
      }
    });
  },

  subscribeCategories(listener: CategoryListener) {
    categoryListeners.add(listener);
    return () => {
      categoryListeners.delete(listener);
    };
  },

  notifyCategories(categories: MerchantMenuCategory[], merchantId?: number) {
    if (merchantId !== undefined && isValidMerchantId(merchantId)) {
      bumpEpoch(categoriesEpoch, merchantId);
      categoriesCache.set(merchantId, { items: categories, fetchedAt: Date.now() });
      inFlightCategories.delete(merchantId);
    }
    categoryListeners.forEach((fn) => {
      try {
        fn(categories, merchantId);
      } catch (e) {
        console.warn('MenuService notifyCategories error:', e);
      }
    });
  },

  // ----------------------------------------------------
  // Menu Categories Management (Live Supabase public.menu_categories + Local Cache)
  // ----------------------------------------------------
  async getCategories(merchantId: number): Promise<MerchantMenuCategory[]> {
    if (!isValidMerchantId(merchantId)) return [];
    const cached = categoriesCache.get(merchantId);
    if (cached && Date.now() - cached.fetchedAt < MENU_CACHE_TTL_MS) {
      return cached.items;
    }
    const inFlight = inFlightCategories.get(merchantId);
    if (inFlight) {
      return inFlight;
    }

    const catKey = getCategoriesStorageKey(merchantId);
    const startEpoch = categoriesEpoch.get(merchantId) || 0;
    const flight = (async (): Promise<MerchantMenuCategory[]> => {
      try {
        const { data, error } = await supabase
          .from('menu_categories')
          .select('id, merchant_id, name, sort_order')
          .eq('merchant_id', merchantId)
          .order('sort_order', { ascending: true })
          .order('id', { ascending: true });

        if (!error && Array.isArray(data)) {
          const mapped: MerchantMenuCategory[] = data
            .filter((c: any) => c?.name && String(c.name).trim())
            .map((c: any, idx: number) => ({
              id: Number(c.id),
              merchant_id: Number(c.merchant_id),
              name: String(c.name).trim(),
              sort_order: Number(c.sort_order ?? idx + 1),
            }));
          if ((categoriesEpoch.get(merchantId) || 0) === startEpoch) {
            categoriesCache.set(merchantId, { items: mapped, fetchedAt: Date.now() });
          }
          AsyncStorage.setItem(catKey, JSON.stringify(mapped)).catch(() => {});
          return mapped;
        }
      } catch (e) {
        console.warn('Supabase menu_categories fetch warning:', e);
      }

      try {
        const stored = await AsyncStorage.getItem(catKey);
        if (stored) {
          const parsed = JSON.parse(stored) as MerchantMenuCategory[];
          if (Array.isArray(parsed)) return parsed;
        }
      } catch {}
      return [];
    })().finally(() => {
      if (inFlightCategories.get(merchantId) === flight) {
        inFlightCategories.delete(merchantId);
      }
    });
    inFlightCategories.set(merchantId, flight);
    return flight;
  },

  async createCategory(merchantId: number, name: string): Promise<MerchantMenuCategory> {
    if (!isValidMerchantId(merchantId)) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    const cleanName = String(name || '').trim();
    if (!cleanName) {
      throw new Error('กรุณากรอกชื่อหมวดหมู่');
    }
    const catKey = getCategoriesStorageKey(merchantId);
    const current = await this.getCategories(merchantId);
    const existing = current.find(
      (c) => c.name.trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (existing) {
      return existing;
    }

    const nextSort =
      current.length > 0 ? Math.max(...current.map((c) => Number(c.sort_order || 0))) + 1 : 1;
    let created: MerchantMenuCategory = {
      id: Date.now(),
      merchant_id: merchantId,
      name: cleanName,
      sort_order: nextSort,
    };

    try {
      const { data, error } = await supabase
        .from('menu_categories')
        .insert({
          merchant_id: merchantId,
          name: cleanName,
          sort_order: nextSort,
        })
        .select('id, merchant_id, name, sort_order')
        .single();

      if (!error && data?.id) {
        created = {
          id: Number(data.id),
          merchant_id: Number(data.merchant_id),
          name: String(data.name).trim(),
          sort_order: Number(data.sort_order ?? nextSort),
        };
      }
    } catch (e) {
      console.warn('Supabase createCategory warning:', e);
    }

    const updated = [...current, created];
    await AsyncStorage.setItem(catKey, JSON.stringify(updated)).catch(() => {});
    this.notifyCategories(updated, merchantId);
    return created;
  },

  async renameCategory(
    merchantId: number,
    oldName: string,
    newName: string
  ): Promise<MerchantMenuCategory[]> {
    if (!isValidMerchantId(merchantId)) return [];
    const fromClean = String(oldName || '').trim();
    const toClean = String(newName || '').trim();
    if (!fromClean || !toClean) {
      throw new Error('กรุณากรอกชื่อหมวดหมู่ใหม่');
    }

    const catKey = getCategoriesStorageKey(merchantId);
    const current = await this.getCategories(merchantId);
    const target = current.find(
      (c) => c.name.trim().toLowerCase() === fromClean.toLowerCase()
    );

    if (target) {
      try {
        await supabase
          .from('menu_categories')
          .update({ name: toClean })
          .eq('id', target.id)
          .eq('merchant_id', merchantId);
      } catch (e) {
        console.warn('Supabase renameCategory warning:', e);
      }
    } else {
      await this.createCategory(merchantId, toClean);
    }

    const updatedCats = target
      ? current.map((c) => (c.id === target.id ? { ...c, name: toClean } : c))
      : await this.getCategories(merchantId);
    await AsyncStorage.setItem(catKey, JSON.stringify(updatedCats)).catch(() => {});
    this.notifyCategories(updatedCats, merchantId);

    // Update cached menu items in this category
    const items = await this.getMenuItems(merchantId);
    let changed = false;
    const nextItems = items.map((it) => {
      if ((it.category_name?.trim() || 'อาหารจานหลัก') === fromClean) {
        changed = true;
        return { ...it, category_name: toClean };
      }
      return it;
    });
    if (changed) {
      await AsyncStorage.setItem(getMenuStorageKey(merchantId), JSON.stringify(nextItems)).catch(() => {});
      this.notify(nextItems, merchantId);
    }

    return updatedCats;
  },

  async deleteCategory(merchantId: number, categoryName: string): Promise<MerchantMenuCategory[]> {
    if (!isValidMerchantId(merchantId)) return [];
    const clean = String(categoryName || '').trim();
    const catKey = getCategoriesStorageKey(merchantId);
    const current = await this.getCategories(merchantId);
    const target = current.find((c) => c.name.trim().toLowerCase() === clean.toLowerCase());

    if (target) {
      try {
        await supabase
          .from('menu_categories')
          .delete()
          .eq('id', target.id)
          .eq('merchant_id', merchantId);
      } catch (e) {
        console.warn('Supabase deleteCategory warning:', e);
      }
    }

    const remaining = current.filter(
      (c) => c.name.trim().toLowerCase() !== clean.toLowerCase()
    );
    await AsyncStorage.setItem(catKey, JSON.stringify(remaining)).catch(() => {});
    this.notifyCategories(remaining, merchantId);
    return remaining;
  },

  // ----------------------------------------------------
  // Option Groups Management (Synced online-first with merchant_profiles.option_group_templates)
  // ----------------------------------------------------
  async syncOptionGroupTemplatesToSupabase(
    merchantId: number,
    groups: StoreOptionGroup[]
  ): Promise<void> {
    if (!isValidMerchantId(merchantId)) return;
    try {
      await supabase
        .from('merchant_profiles')
        .update({ option_group_templates: groups })
        .eq('user_id', merchantId);
    } catch (e) {
      console.warn('Supabase option_group_templates sync warning:', e);
    }
  },

  async getOptionGroups(merchantId: number): Promise<StoreOptionGroup[]> {
    if (!isValidMerchantId(merchantId)) return [];
    const cached = optionGroupsCache.get(merchantId);
    if (cached && Date.now() - cached.fetchedAt < MENU_CACHE_TTL_MS) {
      return cached.items;
    }
    const inFlight = inFlightOptionGroups.get(merchantId);
    if (inFlight) {
      return inFlight;
    }

    const key = getOptionGroupsStorageKey(merchantId);
    const startEpoch = optionGroupsEpoch.get(merchantId) || 0;
    const flight = (async (): Promise<StoreOptionGroup[]> => {
      // 1. Online-first: check merchant_profiles.option_group_templates so standalone templates persist across devices
      try {
        const { data: mpRow, error: mpErr } = await supabase
          .from('merchant_profiles')
          .select('option_group_templates')
          .eq('user_id', merchantId)
          .maybeSingle();
        if (
          !mpErr &&
          mpRow &&
          Array.isArray((mpRow as any).option_group_templates) &&
          (mpRow as any).option_group_templates.length > 0
        ) {
          const templates = (mpRow as any).option_group_templates as StoreOptionGroup[];
          if ((optionGroupsEpoch.get(merchantId) || 0) === startEpoch) {
            optionGroupsCache.set(merchantId, { items: templates, fetchedAt: Date.now() });
          }
          AsyncStorage.setItem(key, JSON.stringify(templates)).catch(() => {});
          return templates;
        }
      } catch {}

      try {
        const stored = await AsyncStorage.getItem(key);
        if (stored) {
          const parsed = JSON.parse(stored) as StoreOptionGroup[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            if ((optionGroupsEpoch.get(merchantId) || 0) === startEpoch) {
              optionGroupsCache.set(merchantId, { items: parsed, fetchedAt: Date.now() });
            }
            void this.syncOptionGroupTemplatesToSupabase(merchantId, parsed);
            return parsed;
          }
        }
      } catch {}

      // Hydrate from live Supabase `menu_items -> option_groups -> options` if local cache is empty
      try {
        const { data, error } = await supabase
          .from('menu_items')
          .select('id, option_groups(*, options(*))')
          .eq('merchant_id', merchantId);

        if (!error && Array.isArray(data)) {
          const byName = new Map<string, StoreOptionGroup>();
          data.forEach((mi: any) => {
            const normalized = normalizeItemOptionGroups(mi?.option_groups);
            normalized.forEach((g) => {
              const normKey = g.name.trim().toLowerCase();
              if (!byName.has(normKey)) {
                byName.set(normKey, {
                  id: g.id,
                  merchant_id: merchantId,
                  name: g.name,
                  is_required: g.is_required,
                  min_select: g.min_select,
                  max_select: g.max_select,
                  options: g.options,
                });
              }
            });
          });
          const hydrated = Array.from(byName.values());
          if ((optionGroupsEpoch.get(merchantId) || 0) === startEpoch) {
            optionGroupsCache.set(merchantId, { items: hydrated, fetchedAt: Date.now() });
          }
          AsyncStorage.setItem(key, JSON.stringify(hydrated)).catch(() => {});
          return hydrated;
        }
      } catch (e) {
        console.warn('Supabase getOptionGroups hydrate warning:', e);
      }
      return [];
    })().finally(() => {
      if (inFlightOptionGroups.get(merchantId) === flight) {
        inFlightOptionGroups.delete(merchantId);
      }
    });
    inFlightOptionGroups.set(merchantId, flight);
    return flight;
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
    merchantId: number
  ): Promise<StoreOptionGroup> {
    if (!isValidMerchantId(merchantId)) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    const key = getOptionGroupsStorageKey(merchantId);
    const currentGroups = [...(await this.getOptionGroups(merchantId))];
    let updatedGroup: StoreOptionGroup;
    let previousName: string | undefined;

    if (groupData.id) {
      const index = currentGroups.findIndex((g) => g.id === groupData.id);
      if (index >= 0) {
        previousName = currentGroups[index].name;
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

    await AsyncStorage.setItem(key, JSON.stringify(currentGroups));
    await this.syncOptionGroupTemplatesToSupabase(merchantId, currentGroups);
    this.notifyOptionGroups(currentGroups, merchantId);

    await this.refreshMenuItemsAttachedToGroup(updatedGroup, merchantId, previousName);
    return updatedGroup;
  },

  async deleteOptionGroup(groupId: number, merchantId: number): Promise<void> {
    if (!isValidMerchantId(merchantId)) return;
    const groupKey = getOptionGroupsStorageKey(merchantId);
    const menuKey = getMenuStorageKey(merchantId);
    const currentGroups = await this.getOptionGroups(merchantId);
    const targetGroup = currentGroups.find((g) => g.id === groupId);
    const targetNameLower = targetGroup?.name.trim().toLowerCase() || '';
    const filtered = currentGroups.filter((g) => g.id !== groupId);
    await AsyncStorage.setItem(groupKey, JSON.stringify(filtered));
    await this.syncOptionGroupTemplatesToSupabase(merchantId, filtered);
    this.notifyOptionGroups(filtered, merchantId);

    const menuItems = await this.getMenuItems(merchantId);
    let hasChanges = false;
    const affectedItems: MenuItem[] = [];
    const updatedItems = menuItems.map((item) => {
      const matchesById = Boolean(item.option_group_ids && item.option_group_ids.includes(groupId));
      const matchesByName = Boolean(
        targetNameLower &&
          item.option_groups?.some((g) => g.name.trim().toLowerCase() === targetNameLower)
      );
      if (matchesById || matchesByName) {
        hasChanges = true;
        const newGroupIds = (item.option_group_ids || []).filter((id) => id !== groupId);
        const remainingGroups = filtered.filter((g) => newGroupIds.includes(g.id));
        const mergedOptions: MenuItemOption[] = [];
        const attachedGroupsMeta: MenuItemOptionGroup[] = remainingGroups.map((g) => {
          g.options.forEach((opt) => {
            if (!mergedOptions.some((existing) => existing.name === opt.name)) {
              mergedOptions.push(opt);
            }
          });
          return {
            id: g.id,
            name: g.name,
            is_required: g.is_required,
            min_select: g.min_select,
            max_select: g.max_select,
            options: g.options,
          };
        });
        const nextItem: MenuItem = {
          ...item,
          option_group_ids: newGroupIds,
          option_groups: attachedGroupsMeta,
          options: mergedOptions,
        };
        affectedItems.push(nextItem);
        return nextItem;
      }
      return item;
    });

    if (hasChanges) {
      await AsyncStorage.setItem(menuKey, JSON.stringify(updatedItems));
      this.notify(updatedItems, merchantId);
      await Promise.allSettled(
        affectedItems.map((it) => this.syncToSupabase(it, merchantId, false))
      );
    }
  },

  async refreshMenuItemsAttachedToGroup(
    group: StoreOptionGroup,
    merchantId: number,
    previousName?: string
  ) {
    if (!isValidMerchantId(merchantId)) return;
    const menuKey = getMenuStorageKey(merchantId);
    const menuItems = await this.getMenuItems(merchantId);
    const groups = await this.getOptionGroups(merchantId);
    const validGroupIdSet = new Set(groups.map((g) => g.id));
    let hasChanges = false;
    const affectedItems: MenuItem[] = [];

    const updatedItems = menuItems.map((item) => {
      if (matchesOptionGroupOnMenuItem(item, group.id, group.name, previousName)) {
        hasChanges = true;
        const nextGroupIds = Array.from(
          new Set([
            ...(item.option_group_ids || []).filter((id) => validGroupIdSet.has(id)),
            group.id,
          ])
        );
        const attachedGroups = groups.filter((g) => nextGroupIds.includes(g.id));
        const mergedOptions: MenuItemOption[] = [];
        const attachedGroupsMeta: MenuItemOptionGroup[] = attachedGroups.map((g) => {
          g.options.forEach((opt) => {
            if (!mergedOptions.some((existing) => existing.name === opt.name)) {
              mergedOptions.push(opt);
            }
          });
          return {
            id: g.id,
            name: g.name,
            is_required: g.is_required,
            min_select: g.min_select,
            max_select: g.max_select,
            options: g.options,
          };
        });
        const nextItem: MenuItem = {
          ...item,
          option_group_ids: nextGroupIds,
          option_groups: attachedGroupsMeta,
          options: mergedOptions,
        };
        affectedItems.push(nextItem);
        return nextItem;
      }
      return item;
    });

    if (hasChanges) {
      await AsyncStorage.setItem(menuKey, JSON.stringify(updatedItems));
      this.notify(updatedItems, merchantId);
      await Promise.allSettled(
        affectedItems.map((it) => this.syncToSupabase(it, merchantId, false))
      );
    }
  },

  // ----------------------------------------------------
  // Menu Items Management (Online-First Supabase + Per-Merchant Scoped Cache)
  // ----------------------------------------------------
  async getMenuItems(merchantId: number): Promise<MenuItem[]> {
    if (!isValidMerchantId(merchantId)) return [];
    const cached = menuItemsCache.get(merchantId);
    if (cached && Date.now() - cached.fetchedAt < MENU_CACHE_TTL_MS) {
      return cached.items;
    }
    const inFlight = inFlightMenuItems.get(merchantId);
    if (inFlight) {
      return inFlight;
    }

    const menuKey = getMenuStorageKey(merchantId);
    const startEpoch = menuItemsEpoch.get(merchantId) || 0;
    const flight = (async (): Promise<MenuItem[]> => {
      // 1. Online-first: Fetch real menu items, categories & options from live Supabase DB
      try {
        const [itemsRes, cats, storeGroups] = await Promise.all([
          supabase
            .from('menu_items')
            .select('*, option_groups(*, options(*))')
            .eq('merchant_id', merchantId)
            .order('sort_order', { ascending: true })
            .order('id', { ascending: true }),
          this.getCategories(merchantId),
          this.getOptionGroups(merchantId),
        ]);

        const { data, error } = itemsRes;
        const catNameById = new Map<number, string>(cats.map((c) => [c.id, c.name]));

        if (!error && Array.isArray(data)) {
          if (data.length > 0) {
            const mapped: MenuItem[] = data.map((item: any) => {
              const opts: MenuItemOption[] = [];
              const groupIds: number[] = [];
              const normalizedGroups = normalizeItemOptionGroups(item.option_groups);
              normalizedGroups.forEach((g) => {
                const matchedStoreGroup = storeGroups.find(
                  (sg) =>
                    sg.id === g.id ||
                    sg.name.trim().toLowerCase() === g.name.trim().toLowerCase()
                );
                groupIds.push(matchedStoreGroup ? matchedStoreGroup.id : g.id);
                g.options.forEach((o) => {
                  opts.push(o);
                });
              });
              const stockNorm = normalizeMenuStock(item.track_stock, item.stock_quantity);
              const resolvedCatName =
                (item.category_id && catNameById.get(Number(item.category_id))) ||
                item.category_name ||
                undefined;
              return inferCategoryMeta({
                id: Number(item.id),
                merchant_id: Number(item.merchant_id),
                category_id: item.category_id ?? 1,
                category_name: resolvedCatName,
                name: item.name,
                description: item.description,
                price: Number(item.price),
                image_url: item.image_url,
                is_available: item.is_available !== false,
                track_stock: stockNorm.track_stock,
                stock_quantity: stockNorm.stock_quantity,
                sort_order: item.sort_order || 1,
                option_group_ids: groupIds,
                option_groups: normalizedGroups,
                options: opts.length > 0 ? opts : undefined,
              });
            });

            if ((menuItemsEpoch.get(merchantId) || 0) === startEpoch) {
              menuItemsCache.set(merchantId, { items: mapped, fetchedAt: Date.now() });
            }
            AsyncStorage.setItem(menuKey, JSON.stringify(mapped)).catch(() => {});
            return mapped;
          }

          // Live query succeeded with 0 rows: return [] honestly (zero mock seeding)
          if ((menuItemsEpoch.get(merchantId) || 0) === startEpoch) {
            menuItemsCache.set(merchantId, { items: [], fetchedAt: Date.now() });
          }
          AsyncStorage.setItem(menuKey, JSON.stringify([])).catch(() => {});
          return [];
        }
      } catch (sbErr) {
        console.warn('Supabase menu fetch warning:', sbErr);
      }

      // 2. Scoped cache fallback (strictly isolated per merchantId)
      try {
        const stored = await AsyncStorage.getItem(menuKey);
        if (stored) {
          const parsed = JSON.parse(stored) as MenuItem[];
          if (Array.isArray(parsed)) {
            return parsed.map(inferCategoryMeta);
          }
        }
      } catch {}

      return [];
    })().finally(() => {
      if (inFlightMenuItems.get(merchantId) === flight) {
        inFlightMenuItems.delete(merchantId);
      }
    });
    inFlightMenuItems.set(merchantId, flight);
    return flight;
  },

  async saveMenuItem(
    itemData: {
      id?: number;
      name: string;
      price: number;
      category_id?: number | null;
      category_name?: string | null;
      description?: string | null;
      image_url?: string | null;
      is_available?: boolean;
      track_stock?: boolean;
      stock_quantity?: number | null;
      option_group_ids?: number[];
      options?: MenuItemOption[];
    },
    merchantId: number
  ): Promise<MenuItem> {
    if (!isValidMerchantId(merchantId)) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    const menuKey = getMenuStorageKey(merchantId);
    const currentItems = [...(await this.getMenuItems(merchantId))];
    const groups = await this.getOptionGroups(merchantId);

    let finalOptions: MenuItemOption[] = itemData.options || [];
    let finalOptionGroups: MenuItemOptionGroup[] = [];
    if (itemData.option_group_ids && itemData.option_group_ids.length > 0) {
      const selectedGroups = groups.filter((g) => itemData.option_group_ids?.includes(g.id));
      const groupOptions: MenuItemOption[] = [];
      finalOptionGroups = selectedGroups.map((g) => {
        g.options.forEach((opt) => {
          if (!groupOptions.some((o) => o.name === opt.name)) {
            groupOptions.push(opt);
          }
        });
        return {
          id: g.id,
          name: g.name,
          is_required: g.is_required,
          min_select: g.min_select,
          max_select: g.max_select,
          options: g.options,
        };
      });
      finalOptions = groupOptions;
    }

    let updatedItem: MenuItem;
    const isEditing = Boolean(itemData.id);

    if (isEditing && itemData.id) {
      const index = currentItems.findIndex((it) => it.id === itemData.id);
      if (index >= 0) {
        const nextTrack =
          itemData.track_stock !== undefined
            ? Boolean(itemData.track_stock)
            : Boolean(currentItems[index].track_stock);
        const nextStockRaw =
          itemData.stock_quantity !== undefined
            ? itemData.stock_quantity
            : currentItems[index].stock_quantity;
        const stockNorm = normalizeMenuStock(nextTrack, nextStockRaw);
        const nextAvailable =
          itemData.is_available !== undefined
            ? itemData.is_available
            : stockNorm.track_stock && (stockNorm.stock_quantity ?? 0) === 0
              ? false
              : stockNorm.track_stock &&
                  (currentItems[index].stock_quantity ?? 0) === 0 &&
                  (stockNorm.stock_quantity ?? 0) > 0
                ? true
                : currentItems[index].is_available;

        updatedItem = {
          ...currentItems[index],
          name: itemData.name.trim(),
          price: itemData.price,
          category_id:
            itemData.category_id !== undefined
              ? itemData.category_id
              : currentItems[index].category_id || 1,
          category_name:
            itemData.category_name !== undefined
              ? itemData.category_name
              : currentItems[index].category_name || 'อาหารจานหลัก',
          description: itemData.description?.trim() || null,
          image_url:
            itemData.image_url !== undefined
              ? itemData.image_url
              : currentItems[index].image_url,
          is_available: nextAvailable,
          track_stock: stockNorm.track_stock,
          stock_quantity: stockNorm.stock_quantity,
          option_group_ids: itemData.option_group_ids ?? currentItems[index].option_group_ids,
          option_groups:
            itemData.option_group_ids !== undefined
              ? finalOptionGroups
              : currentItems[index].option_groups,
          options: finalOptions,
        };
        currentItems[index] = updatedItem;
      } else {
        const stockNorm = normalizeMenuStock(itemData.track_stock, itemData.stock_quantity);
        const nextAvailable =
          itemData.is_available !== undefined
            ? itemData.is_available
            : !(stockNorm.track_stock && (stockNorm.stock_quantity ?? 0) === 0);
        updatedItem = {
          id: itemData.id,
          merchant_id: merchantId,
          category_id: itemData.category_id ?? 1,
          category_name: itemData.category_name ?? 'อาหารจานหลัก',
          name: itemData.name.trim(),
          price: itemData.price,
          description: itemData.description?.trim() || null,
          image_url: itemData.image_url || null,
          is_available: nextAvailable,
          track_stock: stockNorm.track_stock,
          stock_quantity: stockNorm.stock_quantity,
          sort_order: currentItems.length + 1,
          option_group_ids: itemData.option_group_ids || [],
          option_groups: finalOptionGroups,
          options: finalOptions,
        };
        currentItems.push(updatedItem);
      }
    } else {
      const nextId =
        currentItems.length > 0 ? Math.max(...currentItems.map((i) => i.id)) + 1 : 1;
      const stockNorm = normalizeMenuStock(itemData.track_stock, itemData.stock_quantity);
      const nextAvailable =
        itemData.is_available !== undefined
          ? itemData.is_available
          : !(stockNorm.track_stock && (stockNorm.stock_quantity ?? 0) === 0);
      updatedItem = {
        id: nextId,
        merchant_id: merchantId,
        category_id: itemData.category_id ?? 1,
        category_name: itemData.category_name ?? 'อาหารจานหลัก',
        name: itemData.name.trim(),
        price: itemData.price,
        description: itemData.description?.trim() || null,
        image_url: itemData.image_url || null,
        is_available: nextAvailable,
        track_stock: stockNorm.track_stock,
        stock_quantity: stockNorm.stock_quantity,
        sort_order: currentItems.length + 1,
        option_group_ids: itemData.option_group_ids || [],
        option_groups: finalOptionGroups,
        options: finalOptions,
      };
      currentItems.push(updatedItem);
    }

    // Sync to Supabase first and reconcile real DB-assigned ID when inserting a new menu item.
    // Never mutate local cache or AsyncStorage if the DB write fails.
    const syncedItem = await this.syncToSupabase(updatedItem, merchantId, !isEditing);
    if (!syncedItem) {
      throw new Error('ไม่สามารถบันทึกเมนูลงเซิร์ฟเวอร์ได้ กรุณาลองใหม่อีกครั้ง');
    }
    const idx = currentItems.findIndex((it) => it.id === updatedItem.id);
    if (idx >= 0) currentItems[idx] = syncedItem;
    updatedItem = syncedItem;

    await AsyncStorage.setItem(menuKey, JSON.stringify(currentItems));
    this.notify(currentItems, merchantId);

    return updatedItem;
  },

  async deleteMenuItem(itemId: number, merchantId: number): Promise<void> {
    if (!isValidMerchantId(merchantId)) return;
    const menuKey = getMenuStorageKey(merchantId);
    const currentItems = [...(await this.getMenuItems(merchantId))];

    const { error } = await supabase
      .from('menu_items')
      .delete()
      .eq('id', itemId)
      .eq('merchant_id', merchantId);
    if (error) {
      throw new Error(`ลบเมนูไม่สำเร็จ: ${error.message}`);
    }

    const filtered = currentItems.filter((it) => it.id !== itemId);
    await AsyncStorage.setItem(menuKey, JSON.stringify(filtered));
    this.notify(filtered, merchantId);
  },

  async toggleAvailability(
    itemId: number,
    isAvailable: boolean,
    merchantId: number
  ): Promise<void> {
    if (!isValidMerchantId(merchantId)) return;
    const menuKey = getMenuStorageKey(merchantId);
    const currentItems = [...(await this.getMenuItems(merchantId))];

    const { error } = await supabase
      .from('menu_items')
      .update({ is_available: isAvailable })
      .eq('id', itemId)
      .eq('merchant_id', merchantId);
    if (error) {
      throw new Error(`เปลี่ยนสถานะพร้อมขายไม่สำเร็จ: ${error.message}`);
    }

    const updated = currentItems.map((it) =>
      it.id === itemId ? { ...it, is_available: isAvailable } : it
    );
    await AsyncStorage.setItem(menuKey, JSON.stringify(updated));
    this.notify(updated, merchantId);
  },

  async adjustStock(
    itemId: number,
    delta: number,
    merchantId: number
  ): Promise<MenuItem | null> {
    if (!isValidMerchantId(merchantId)) return null;
    const menuKey = getMenuStorageKey(merchantId);
    const currentItems = [...(await this.getMenuItems(merchantId))];
    const idx = currentItems.findIndex((it) => it.id === itemId);
    if (idx < 0) return null;

    const target = currentItems[idx];
    const prevQty = target.track_stock ? Math.max(0, Math.floor(Number(target.stock_quantity ?? 0))) : 0;
    const nextQty = Math.max(0, prevQty + Math.trunc(delta));
    const nextAvailable =
      nextQty === 0 ? false : prevQty === 0 && nextQty > 0 ? true : target.is_available;

    const { error } = await supabase
      .from('menu_items')
      .update({
        track_stock: true,
        stock_quantity: nextQty,
        is_available: nextAvailable,
      })
      .eq('id', itemId)
      .eq('merchant_id', merchantId);
    if (error) {
      throw new Error(`อัปเดตจำนวนสต็อกไม่สำเร็จ: ${error.message}`);
    }

    const updatedItem: MenuItem = {
      ...target,
      track_stock: true,
      stock_quantity: nextQty,
      is_available: nextAvailable,
    };
    const nextList = [...currentItems];
    nextList[idx] = updatedItem;

    await AsyncStorage.setItem(menuKey, JSON.stringify(nextList));
    this.notify(nextList, merchantId);

    return updatedItem;
  },

  async reorderMenuItems(orderedIds: number[], merchantId: number): Promise<MenuItem[]> {
    if (!isValidMerchantId(merchantId)) return [];
    const menuKey = getMenuStorageKey(merchantId);
    const currentItems = [...(await this.getMenuItems(merchantId))];
    const rankMap = new Map<number, number>();
    orderedIds.forEach((id, i) => rankMap.set(id, i + 1));
    const nextItems = currentItems
      .map((item) => ({
        ...item,
        sort_order: rankMap.get(item.id) ?? item.sort_order ?? 999,
      }))
      .sort((a, b) => (a.sort_order || 999) - (b.sort_order || 999));

    const results = await Promise.all(
      nextItems.map((it) =>
        supabase
          .from('menu_items')
          .update({ sort_order: it.sort_order })
          .eq('id', it.id)
          .eq('merchant_id', merchantId)
      )
    );
    const firstErr = results.find((r) => r?.error)?.error;
    if (firstErr) {
      throw new Error(`จัดลำดับเมนูไม่สำเร็จ: ${firstErr.message}`);
    }

    await AsyncStorage.setItem(menuKey, JSON.stringify(nextItems));
    this.notify(nextItems, merchantId);
    return nextItems;
  },

  /**
   * Validates tracked stock against live merchant menu and updates local cache optimistically.
   * Authoritative atomic stock deduction is executed server-side inside `fn_place_food_order_v2`
   * (`fn_deduct_menu_item_stock` is revoked from client `authenticated` role).
   */
  async deductStockForOrder(
    merchantId: number,
    items: StockOrderLine[]
  ): Promise<{ ok: boolean; message?: string }> {
    if (!isValidMerchantId(merchantId) || !Array.isArray(items) || items.length === 0) {
      return { ok: true };
    }

    const currentItems = await this.getMenuItems(merchantId);
    const localValidation = validateOrderItemsStock(currentItems, items);
    if (!localValidation.ok) {
      return { ok: false, message: localValidation.message };
    }

    const updatedItems = applyLocalStockDeduction(currentItems, items);
    const menuKey = getMenuStorageKey(merchantId);
    await AsyncStorage.setItem(menuKey, JSON.stringify(updatedItems)).catch(() => {});
    this.notify(updatedItems, merchantId);
    return { ok: true };
  },

  /**
   * Refreshes local menu cache after order cancellation/rejection.
   * Authoritative atomic stock restoration is executed server-side inside
   * `fn_cancel_order_by_customer` and `fn_merchant_set_order_status`
   * (`fn_restore_menu_item_stock` is revoked from client `authenticated` role).
   */
  async restoreStockForOrder(merchantId: number, items: StockOrderLine[]): Promise<void> {
    if (!isValidMerchantId(merchantId) || !Array.isArray(items) || items.length === 0) return;

    try {
      bumpEpoch(menuItemsEpoch, merchantId);
      menuItemsCache.delete(merchantId);
      inFlightMenuItems.delete(merchantId);
      const refreshedItems = await this.getMenuItems(merchantId);
      this.notify(refreshedItems, merchantId);
    } catch (e) {
      console.warn('MenuService restoreStockForOrder cache refresh note:', e);
    }
  },

  /**
   * Uploads menu photo to live Supabase Storage bucket `menu-items/<merchantId>/menu_<ts>.jpg`
   * matching live Storage RLS `(storage.foldername(name))[1] = fn_my_user_id()::text`.
   */
  async uploadMenuImage(
    fileUri: string,
    merchantId: number,
    base64?: string | null,
    replaceOldUrl?: string | null
  ): Promise<string> {
    if (!isValidMerchantId(merchantId)) {
      throw new Error('รหัสร้านค้าไม่ถูกต้อง');
    }
    const result = await StorageUploadService.uploadMerchantMedia(
      merchantId,
      'menu',
      fileUri,
      base64,
      replaceOldUrl
    );
    return result.url;
  },

  async syncToSupabase(
    item: MenuItem,
    merchantId: number,
    isInsert: boolean = false
  ): Promise<MenuItem | null> {
    if (!isValidMerchantId(merchantId)) return null;
    try {
      const stockNorm = normalizeMenuStock(item.track_stock, item.stock_quantity);

      // Ensure real menu_categories row exists in Supabase and link its category_id
      let resolvedCategoryId: number | null = null;
      const desiredCatName = item.category_name?.trim();
      if (desiredCatName) {
        try {
          const catRecord = await this.createCategory(merchantId, desiredCatName);
          if (catRecord && Number.isFinite(catRecord.id) && catRecord.id < 1_000_000_000) {
            resolvedCategoryId = catRecord.id;
          }
        } catch {}
      }

      const payload: Record<string, any> = {
        merchant_id: merchantId,
        category_id: resolvedCategoryId,
        name: item.name,
        description: item.description,
        price: item.price,
        image_url: item.image_url,
        is_available: item.is_available,
        track_stock: stockNorm.track_stock,
        stock_quantity: stockNorm.stock_quantity,
        sort_order: item.sort_order,
      };
      if (!isInsert && item.id) {
        payload.id = item.id;
      }

      const query = isInsert
        ? supabase.from('menu_items').insert(payload).select().single()
        : supabase.from('menu_items').upsert(payload, { onConflict: 'id' }).select().single();

      const { data: upsertedItem, error: itemError } = await query;
      if (itemError || !upsertedItem) {
        const msg = itemError?.message || 'ไม่พบข้อมูลเมนูที่บันทึก';
        console.warn('Supabase menu_items sync error:', msg);
        throw new Error(`บันทึกเมนูไม่สำเร็จ: ${msg}`);
      }

      const realItemId = Number(upsertedItem.id);
      let attachedGroups: MenuItemOptionGroup[] = [];
      if (Array.isArray(item.option_group_ids)) {
        if (item.option_group_ids.length > 0) {
          const storeGroups = await this.getOptionGroups(merchantId);
          const matched = storeGroups.filter((g) => item.option_group_ids?.includes(g.id));
          if (matched.length > 0) {
            attachedGroups = matched.map((g) => ({
              id: g.id,
              name: g.name,
              is_required: g.is_required,
              min_select: g.min_select,
              max_select: g.max_select,
              options: g.options,
            }));
          } else if (Array.isArray(item.option_groups) && item.option_groups.length > 0) {
            attachedGroups = item.option_groups;
          }
        }
      } else if (Array.isArray(item.option_groups) && item.option_groups.length > 0) {
        attachedGroups = item.option_groups;
      } else if (Array.isArray(item.options) && item.options.length > 0) {
        attachedGroups = [
          {
            id: 0,
            name: 'ตัวเลือกเพิ่มเติม',
            is_required: false,
            min_select: 0,
            max_select: 10,
            options: item.options,
          },
        ];
      }

      const { data: existingGroups } = await supabase
        .from('option_groups')
        .select('id')
        .eq('item_id', realItemId);

      const existingIds = Array.isArray(existingGroups)
        ? existingGroups.map((g: any) => Number(g.id)).filter((id) => Number.isFinite(id) && id > 0)
        : [];

      if (existingIds.length > 0) {
        await supabase.from('options').delete().in('group_id', existingIds);
        await supabase.from('option_groups').delete().eq('item_id', realItemId);
      }

      for (const grp of attachedGroups) {
        if (!Array.isArray(grp.options) || grp.options.length === 0) continue;
        const { data: newGroup } = await supabase
          .from('option_groups')
          .insert({
            item_id: realItemId,
            name: grp.name.trim() || 'ตัวเลือกเพิ่มเติม',
            is_required: Boolean(grp.is_required),
            min_select: Number(grp.min_select ?? (grp.is_required ? 1 : 0)),
            max_select: Number(grp.max_select ?? (grp.is_required ? 1 : 10)),
          })
          .select()
          .single();

        if (newGroup?.id) {
          const optionRows = grp.options.map((opt) => ({
            group_id: Number(newGroup.id),
            name: opt.name,
            extra_price: Number(opt.extra_price || 0),
          }));
          if (optionRows.length > 0) {
            await supabase.from('options').insert(optionRows);
          }
        }
      }

      return {
        ...item,
        id: realItemId,
        merchant_id: merchantId,
      };
    } catch (err: any) {
      console.warn('Supabase syncToSupabase error:', err);
      if (err instanceof Error) throw err;
      throw new Error(`บันทึกเมนูไม่สำเร็จ: ${String(err || 'เกิดข้อผิดพลาดในการเชื่อมต่อ')}`);
    }
  },
};
