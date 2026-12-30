import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Pressable,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Modal,
  TextInput,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { supabase } from '../../src/lib/supabase';
import { useAuth } from '../../src/context/AuthContext';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { MenuService, type MerchantMenuCategory } from '../../src/services/menuService';
import {
  PromotionService,
  getPromotionSummaryText,
  getPromotionTypeLabel,
  isPromotionWithinWindow,
} from '../../src/services/promotionService';
import { TabIcon } from '../../src/components/TabIcon';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { SafeRemoteImage } from '../../src/components/SafeRemoteImage';
import { useMerchantStaffSession } from '../../src/hooks/useMerchantStaffSession';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import {
  filterOptionGroupsByQuery,
  updateOptionInList,
} from '../../src/utils/menuOptionGroups';
import {
  CRITICAL_STOCK_THRESHOLD,
  isMenuItemLowStock,
  isMenuItemSoldOut,
} from '../../src/utils/menuStock';
import { makeFontStyle } from '../../src/theme/typography';
import { MERCHANT_COLORS, MERCHANT_RADIUS } from '../../src/constants/merchantTheme';
import { showAlert } from '../../src/utils/alert';
import { switchModalSafely } from '../../src/utils/modalTransition';
import {
  compressImageIfPossible,
  IMAGE_UPLOAD_SPECS,
} from '../../src/utils/imageCompression';
import type {
  MenuItem,
  MenuItemOption,
  PromoDiscountUnit,
  PromotionType,
  StoreOptionGroup,
  StorePromotion,
} from '../../src/types/database.types';

const STOCK_QUICK_PRESETS = [5, 10, 20, 30, 50];

const PRESET_GROUP_TEMPLATES = [
  {
    name: 'ระดับความหวาน',
    is_required: true,
    options: [
      { name: 'หวานปกติ (100%)', extra_price: 0 },
      { name: 'หวานน้อย (50%)', extra_price: 0 },
      { name: 'หวานน้อยมาก (25%)', extra_price: 0 },
      { name: 'ไม่หวาน (0%)', extra_price: 0 },
    ],
  },
  {
    name: 'เลือกชนิดนม',
    is_required: false,
    options: [
      { name: 'นมสด', extra_price: 0 },
      { name: 'นมโอ๊ต', extra_price: 15 },
      { name: 'นมอัลมอนด์', extra_price: 15 },
    ],
  },
  {
    name: 'ระดับความเผ็ด',
    is_required: false,
    options: [
      { name: 'เผ็ดปกติ', extra_price: 0 },
      { name: 'เผ็ดน้อย', extra_price: 0 },
      { name: 'ไม่เผ็ด', extra_price: 0 },
      { name: 'เผ็ดมาก', extra_price: 0 },
    ],
  },
  {
    name: 'ท็อปปิ้ง / เพิ่มเติม',
    is_required: false,
    options: [
      { name: 'ไข่ดาว', extra_price: 10 },
      { name: 'ไข่เจียว', extra_price: 15 },
      { name: 'พิเศษเพิ่มเนื้อ', extra_price: 20 },
    ],
  },
];

type MainTab = 'items' | 'options' | 'promotions';
type StockFilter = 'all' | 'out_of_stock' | 'low_stock';

const PROMO_DURATION_OPTIONS = [
  { value: 'unlimited', label: 'ไม่จำกัดเวลา (เปิดตลอดจนกว่าจะปิดเอง)' },
  { value: '3', label: '3 วัน' },
  { value: '7', label: '7 วัน' },
  { value: '14', label: '14 วัน' },
  { value: '30', label: '30 วัน' },
  { value: '60', label: '60 วัน' },
];

const PROMO_TYPE_CHOICES: Array<{ key: PromotionType; label: string; sub: string }> = [
  { key: 'item_special_price', label: 'ลดราคาเมนู', sub: 'ลดบาท หรือ %' },
  { key: 'min_spend_discount', label: 'สั่งครบลดทันที', sub: 'ลดเป็นบาท' },
  { key: 'percent_discount', label: 'สั่งครบลด %', sub: 'ลดเปอร์เซ็นต์' },
  { key: 'buy_x_get_free', label: 'สั่งครบแถมฟรี', sub: 'แถมเมนู/ของกิน' },
];

export default function MerchantMenuScreen() {
  const router = useRouter();
  const { profile } = useAuth();
  const { can, isOwner } = useMerchantStaffSession();
  const canEditCatalog = can('can_edit_menu_catalog');
  const sheetBottomPad = useSafeSheetPadding(18);
  const merchantId = Number(profile?.id || 0);
  const initialMenu = merchantId ? MenuService.getCachedMenuItemsSync(merchantId) : null;
  const initialCats = merchantId ? MenuService.getCachedCategoriesSync(merchantId) : null;
  const initialGroups = merchantId ? MenuService.getCachedOptionGroupsSync(merchantId) : null;
  const hasWarmMenu = initialMenu !== null;
  const mountedMerchantRef = useRef<number>(merchantId);
  mountedMerchantRef.current = merchantId;
  const lastHydratedMerchantRef = useRef<number>(merchantId);
  const promotionsLoadedForRef = useRef<number>(0);

  const [activeTab, setActiveTab] = useState<MainTab>('items');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [reorderMode, setReorderMode] = useState(false);

  useEffect(() => {
    if (!canEditCatalog && reorderMode) {
      setReorderMode(false);
    }
  }, [canEditCatalog, reorderMode]);

  const [menuItems, setMenuItems] = useState<MenuItem[]>(initialMenu ?? []);
  const [savedCategories, setSavedCategories] = useState<MerchantMenuCategory[]>(initialCats ?? []);
  const [optionGroups, setOptionGroups] = useState<StoreOptionGroup[]>(initialGroups ?? []);
  const [promotions, setPromotions] = useState<StorePromotion[]>([]);
  const [promotionsLoading, setPromotionsLoading] = useState(false);
  const [loading, setLoading] = useState(!hasWarmMenu);
  const [isLaundryStore, setIsLaundryStore] = useState(false);

  // Add/Edit Menu Item Modal State
  const [itemModalVisible, setItemModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState('');
  const [itemDesc, setItemDesc] = useState('');
  const [itemCategory, setItemCategory] = useState('อาหารจานเดียว');
  const [customCategory, setCustomCategory] = useState('');
  const [quickAddCatOpen, setQuickAddCatOpen] = useState(false);
  const [quickAddCatName, setQuickAddCatName] = useState('');
  const [itemImageUrl, setItemImageUrl] = useState('');
  const [itemOptionGroupIds, setItemOptionGroupIds] = useState<number[]>([]);
  const [itemTrackStock, setItemTrackStock] = useState(false);
  const [itemStockQty, setItemStockQty] = useState('10');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [savingItem, setSavingItem] = useState(false);

  // Option Group Modal State
  const [groupModalVisible, setGroupModalVisible] = useState(false);
  const [editingGroup, setEditingGroup] = useState<StoreOptionGroup | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupRequired, setGroupRequired] = useState(false);
  const [groupOptions, setGroupOptions] = useState<MenuItemOption[]>([]);
  const [newOptName, setNewOptName] = useState('');
  const [newOptPrice, setNewOptPrice] = useState('0');
  const [editingOptId, setEditingOptId] = useState<number | null>(null);
  const [editingOptName, setEditingOptName] = useState('');
  const [editingOptPrice, setEditingOptPrice] = useState('0');
  const [savingGroup, setSavingGroup] = useState(false);

  // Category Management Modal (Create + Rename + Delete — GrabMerchant / LINE MAN style)
  const [categoryModalVisible, setCategoryModalVisible] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [renamingCategory, setRenamingCategory] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Merchant-Funded Promotion Modal State
  const [promoModalVisible, setPromoModalVisible] = useState(false);
  const [editingPromo, setEditingPromo] = useState<StorePromotion | null>(null);
  const [promoType, setPromoType] = useState<PromotionType>('min_spend_discount');
  const [promoDiscountUnit, setPromoDiscountUnit] = useState<PromoDiscountUnit>('baht');
  const [promoTitle, setPromoTitle] = useState('');
  const [promoDesc, setPromoDesc] = useState('');
  const [promoDiscountText, setPromoDiscountText] = useState('');
  const [promoMinSpendText, setPromoMinSpendText] = useState('100');
  const [promoFreeItem, setPromoFreeItem] = useState('');
  const [promoTargetMenuIds, setPromoTargetMenuIds] = useState<number[]>([]);
  const [promoDurationDays, setPromoDurationDays] = useState<string>('unlimited');
  const [promoIsActive, setPromoIsActive] = useState(true);
  const [promoMenuPickerOpen, setPromoMenuPickerOpen] = useState(false);
  const [promoMenuSearch, setPromoMenuSearch] = useState('');
  const [savingPromo, setSavingPromo] = useState(false);

  const loadData = useCallback(async () => {
    if (!merchantId) {
      setMenuItems([]);
      setSavedCategories([]);
      setOptionGroups([]);
      setLoading(false);
      return;
    }
    const cachedNow = MenuService.getCachedMenuItemsSync(merchantId);
    if (cachedNow === null) {
      setLoading(true);
    }
    try {
      // Fetch business_type in parallel with menu catalog loads instead of sequentially gating them
      const [bizRes, items, groups, cats] = await Promise.all([
        supabase
          .from('merchant_profiles')
          .select('business_type')
          .eq('user_id', merchantId)
          .maybeSingle(),
        MenuService.getMenuItems(merchantId),
        MenuService.getOptionGroups(merchantId),
        MenuService.getCategories(merchantId),
      ]);
      if (mountedMerchantRef.current !== merchantId) return;
      if (bizRes?.data?.business_type === 'laundry') {
        setIsLaundryStore(true);
        setLoading(false);
        router.replace('/(merchant)' as any);
        return;
      }
      setIsLaundryStore(false);
      setMenuItems(items);
      setOptionGroups(groups);
      setSavedCategories(cats);
    } catch (e) {
      console.warn('Menu load warning:', e);
    } finally {
      if (mountedMerchantRef.current === merchantId) {
        setLoading(false);
      }
    }
  }, [merchantId, router]);

  useEffect(() => {
    if (lastHydratedMerchantRef.current !== merchantId) {
      lastHydratedMerchantRef.current = merchantId;
      promotionsLoadedForRef.current = 0;
      const cItems = merchantId ? MenuService.getCachedMenuItemsSync(merchantId) : null;
      const cCats = merchantId ? MenuService.getCachedCategoriesSync(merchantId) : null;
      const cGroups = merchantId ? MenuService.getCachedOptionGroupsSync(merchantId) : null;
      setMenuItems(cItems ?? []);
      setSavedCategories(cCats ?? []);
      setOptionGroups(cGroups ?? []);
      setPromotions([]);
      setLoading(cItems === null);
    }
    loadData();
    if (!merchantId) return;
    const unsubMenu = MenuService.subscribe((items, mId) => {
      if (!mId || mId === merchantId) setMenuItems(items);
    });
    const unsubGroups = MenuService.subscribeOptionGroups((groups, mId) => {
      if (!mId || mId === merchantId) setOptionGroups(groups);
    });
    const unsubCats = MenuService.subscribeCategories((cats, mId) => {
      if (!mId || mId === merchantId) setSavedCategories(cats);
    });
    const unsubPromos = PromotionService.subscribe((list, mId) => {
      if (!mId || mId === merchantId) setPromotions(list);
    });
    return () => {
      unsubMenu();
      unsubGroups();
      unsubCats();
      unsubPromos();
    };
  }, [loadData, merchantId]);

  // Lazy-load promotions only when merchant switches to the Promotions tab
  useEffect(() => {
    if (!merchantId || isLaundryStore || activeTab !== 'promotions') return;
    if (promotionsLoadedForRef.current === merchantId) return;
    promotionsLoadedForRef.current = merchantId;
    setPromotionsLoading(true);
    PromotionService.getPromotions(merchantId)
      .then((promos) => {
        if (mountedMerchantRef.current === merchantId) {
          setPromotions(promos);
        }
      })
      .catch(() => {
        if (mountedMerchantRef.current === merchantId) {
          promotionsLoadedForRef.current = 0;
        }
      })
      .finally(() => {
        if (mountedMerchantRef.current === merchantId) {
          setPromotionsLoading(false);
        }
      });
  }, [activeTab, merchantId, isLaundryStore]);

  // Stock filter counts
  const counts = useMemo(() => {
    const outOfStock = menuItems.filter((it) => isMenuItemSoldOut(it)).length;
    const lowStock = menuItems.filter((it) => isMenuItemLowStock(it)).length;
    return {
      all: menuItems.length,
      outOfStock,
      lowStock,
    };
  }, [menuItems]);

  const filteredItems = useMemo(() => {
    return menuItems.filter((item) => {
      if (stockFilter === 'out_of_stock' && !isMenuItemSoldOut(item)) return false;
      if (stockFilter === 'low_stock' && !isMenuItemLowStock(item)) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchName = item.name.toLowerCase().includes(q);
        const matchCat = (item.category_name || '').toLowerCase().includes(q);
        if (!matchName && !matchCat) return false;
      }
      return true;
    });
  }, [menuItems, stockFilter, searchQuery]);

  const filteredOptionGroups = useMemo(() => {
    return filterOptionGroupsByQuery(optionGroups, searchQuery);
  }, [optionGroups, searchQuery]);

  const filteredPromotions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return promotions;
    return promotions.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        (p.free_item_name || '').toLowerCase().includes(q)
    );
  }, [promotions, searchQuery]);

  const promoAnalytics = useMemo(() => {
    let activeCount = 0;
    let totalViews = 0;
    let totalUniques = 0;
    let totalOrders = 0;
    const nowMs = Date.now();
    for (const p of promotions) {
      if (isPromotionWithinWindow(p, nowMs)) activeCount += 1;
      totalViews += Number(p.view_count || 0);
      totalUniques += Number(p.unique_viewer_count || 0);
      totalOrders += Number(p.order_used_count || 0);
    }
    return { activeCount, totalViews, totalUniques, totalOrders };
  }, [promotions]);

  const filteredPromoPickerItems = useMemo(() => {
    const q = promoMenuSearch.trim().toLowerCase();
    if (!q) return menuItems;
    return menuItems.filter((it) => it.name.toLowerCase().includes(q));
  }, [menuItems, promoMenuSearch]);

  const openCreatePromoModal = () => {
    if (!can('can_edit_menu_catalog')) {
      showAlert('ไม่มีสิทธิ์จัดการโปรโมชั่น', 'เฉพาะเจ้าของร้านหรือพนักงานที่มีสิทธิ์แก้ไขเมนูเท่านั้น');
      return;
    }
    setEditingPromo(null);
    setPromoType('min_spend_discount');
    setPromoDiscountUnit('baht');
    setPromoTitle('');
    setPromoDesc('');
    setPromoDiscountText('20');
    setPromoMinSpendText('150');
    setPromoFreeItem('');
    setPromoTargetMenuIds([]);
    setPromoDurationDays('unlimited');
    setPromoIsActive(true);
    setPromoModalVisible(true);
  };

  const openEditPromoModal = (p: StorePromotion) => {
    if (!can('can_edit_menu_catalog')) {
      showAlert('ไม่มีสิทธิ์แก้ไขโปรโมชั่น', 'เฉพาะเจ้าของร้านหรือพนักงานที่มีสิทธิ์แก้ไขเมนูเท่านั้น');
      return;
    }
    setEditingPromo(p);
    setPromoType(p.promo_type === 'fixed_discount' ? 'min_spend_discount' : p.promo_type);
    setPromoDiscountUnit(p.discount_unit === 'percent' ? 'percent' : 'baht');
    setPromoTitle(p.title);
    setPromoDesc(p.description || '');
    setPromoDiscountText(p.discount_value > 0 ? String(p.discount_value) : '');
    setPromoMinSpendText(p.min_order_amount > 0 ? String(p.min_order_amount) : '0');
    setPromoFreeItem(p.free_item_name || '');
    setPromoTargetMenuIds(Array.isArray(p.target_menu_ids) ? [...p.target_menu_ids] : []);
    if (p.ends_at) {
      const daysLeft = Math.max(1, Math.ceil((Date.parse(p.ends_at) - Date.now()) / 86400000));
      const nearest = ['3', '7', '14', '30', '60'].find((d) => Number(d) >= daysLeft) || '60';
      setPromoDurationDays(nearest);
    } else {
      setPromoDurationDays('unlimited');
    }
    setPromoIsActive(p.is_active);
    setPromoModalVisible(true);
  };

  const handleSavePromo = async () => {
    if (!can('can_edit_menu_catalog')) return;
    if (!merchantId || savingPromoRef.current || savingPromo) return;
    if (!promoTitle.trim()) {
      showAlert('กรุณากรอกชื่อโปรโมชั่น', 'เช่น ลดทันที 20฿ เมื่อสั่งครบ 150฿');
      return;
    }
    if (promoType === 'item_special_price' && promoTargetMenuIds.length === 0) {
      showAlert('กรุณาเลือกเมนูร่วมรายการ', 'เลือกอย่างน้อย 1 เมนูที่ต้องการลดราคา');
      return;
    }
    if (promoType === 'buy_x_get_free' && !promoFreeItem.trim()) {
      showAlert('กรุณาระบุชื่อของแถม', 'เช่น น้ำดื่มฟรี 1 ขวด หรือ ไข่ดาวฟรี 1 ฟอง');
      return;
    }
    const discVal = Number(promoDiscountText || 0);
    if (promoType !== 'buy_x_get_free' && (!Number.isFinite(discVal) || discVal <= 0)) {
      showAlert('ส่วนลดไม่ถูกต้อง', 'กรุณากรอกตัวเลขส่วนลดมากกว่า 0');
      return;
    }
    if (
      (promoType === 'percent_discount' ||
        (promoType === 'item_special_price' && promoDiscountUnit === 'percent')) &&
      discVal > 80
    ) {
      showAlert('ตรวจสอบส่วนลด %', 'แนะนำกำหนดส่วนลดไม่เกิน 80% เพื่อป้องกันขาดทุนครับ');
      return;
    }

    const now = new Date();
    const startsAt = editingPromo?.starts_at ?? null;
    const endsAt =
      promoDurationDays === 'unlimited'
        ? null
        : new Date(now.getTime() + Number(promoDurationDays) * 86400000).toISOString();

    savingPromoRef.current = true;
    try {
      setSavingPromo(true);
      await PromotionService.savePromotion(
        {
          id: editingPromo?.id,
          merchant_id: merchantId,
          title: promoTitle.trim(),
          description: promoDesc.trim(),
          promo_type: promoType,
          discount_value: promoType === 'buy_x_get_free' ? 0 : discVal,
          discount_unit:
            promoType === 'percent_discount'
              ? 'percent'
              : promoType === 'item_special_price'
              ? promoDiscountUnit
              : 'baht',
          min_order_amount: promoType === 'item_special_price' ? 0 : Math.max(0, Number(promoMinSpendText || 0)),
          target_menu_ids: promoType === 'item_special_price' ? promoTargetMenuIds : [],
          free_item_name: promoType === 'buy_x_get_free' ? promoFreeItem.trim() : undefined,
          is_active: promoIsActive,
          starts_at: startsAt,
          ends_at: endsAt,
        },
        merchantId
      );
      setPromoModalVisible(false);
      showAlert(
        editingPromo ? 'แก้ไขโปรโมชั่นสำเร็จ ✅' : 'สร้างโปรโมชั่นสำเร็จ ✅',
        'ลูกค้าที่เข้ามาหน้าร้านค้าจะเห็นและระบบจะนับยอดกดดูให้อัตโนมัติทันที'
      );
    } catch (e: any) {
      showAlert('บันทึกโปรโมชั่นไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingPromoRef.current = false;
      setSavingPromo(false);
    }
  };

  const handleDeletePromo = (p: StorePromotion) => {
    if (!can('can_edit_menu_catalog')) return;
    if (!merchantId || deletingPromoRef.current) return;
    showAlert('ยืนยันการลบโปรโมชั่น', `ต้องการลบโปรโมชั่น "${p.title}" ถาวรหรือไม่?`, [
      { text: 'ยกเลิก', style: 'cancel' },
      {
        text: 'ลบโปรโมชั่น',
        style: 'destructive',
        onPress: async () => {
          if (deletingPromoRef.current) return;
          deletingPromoRef.current = true;
          try {
            await PromotionService.deletePromotion(p.id, merchantId);
          } catch (e: any) {
            showAlert('ลบไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
          } finally {
            deletingPromoRef.current = false;
          }
        },
      },
    ]);
  };

  // Group items by category_name cleanly
  const groupedSections = useMemo(() => {
    const map = new Map<string, MenuItem[]>();
    filteredItems.forEach((it) => {
      const cat = it.category_name?.trim() || 'อาหารจานหลัก';
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(it);
    });
    return Array.from(map.entries()).map(([category, items]) => ({
      category,
      items,
      availableCount: items.filter((i) => !isMenuItemSoldOut(i)).length,
    }));
  }, [filteredItems]);

  const allCategories = useMemo(() => {
    const set = new Set<string>();
    savedCategories.forEach((c) => {
      if (c.name?.trim()) set.add(c.name.trim());
    });
    menuItems.forEach((it) => {
      if (it.category_name?.trim()) set.add(it.category_name.trim());
    });
    return Array.from(set);
  }, [savedCategories, menuItems]);

  // Categories actively belonging to this merchant (saved custom categories + categories used by menu items)
  const managedCategories = useMemo(() => {
    const countMap = new Map<string, number>();
    savedCategories.forEach((c) => {
      const n = c.name?.trim();
      if (n && !countMap.has(n)) countMap.set(n, 0);
    });
    menuItems.forEach((it) => {
      const n = it.category_name?.trim() || 'อาหารจานหลัก';
      countMap.set(n, (countMap.get(n) || 0) + 1);
    });
    return Array.from(countMap.entries()).map(([name, itemCount]) => ({
      name,
      itemCount,
    }));
  }, [savedCategories, menuItems]);

  // Open Add/Edit Item Modal
  const openAddItemModal = () => {
    if (!can('can_edit_menu_catalog')) {
      showAlert('ไม่มีสิทธิ์เพิ่มเมนู', 'บัญชีพนักงานของคุณได้รับสิทธิ์เฉพาะเปิด-ปิดและปรับสต็อกเมนูเท่านั้น');
      return;
    }
    setEditingItem(null);
    setItemName('');
    setItemPrice('');
    setItemDesc('');
    setItemCategory(
      savedCategories[0]?.name || groupedSections[0]?.category || '__custom__'
    );
    setCustomCategory('');
    setQuickAddCatOpen(false);
    setQuickAddCatName('');
    setItemImageUrl('');
    setItemOptionGroupIds([]);
    setItemTrackStock(false); // Optional by default
    setItemStockQty('10');
    setItemModalVisible(true);
  };

  const openEditItemModal = (item: MenuItem) => {
    if (!can('can_edit_menu_catalog')) {
      showAlert('ไม่มีสิทธิ์แก้ไขราคา/รายละเอียดเมนู', 'บัญชีพนักงานของคุณสามารถปรับสต็อก (−/+) หรือเปิด-ปิดเมนูจากหน้ารายการได้เท่านั้น');
      return;
    }
    setEditingItem(item);
    setItemName(item.name);
    setItemPrice(String(item.price));
    setItemDesc(item.description || '');
    setItemCategory(item.category_name || 'อาหารจานหลัก');
    setCustomCategory('');
    setQuickAddCatOpen(false);
    setQuickAddCatName('');
    setItemImageUrl(item.image_url || '');
    setItemOptionGroupIds(item.option_group_ids || []);
    setItemTrackStock(item.track_stock === true);
    setItemStockQty(
      item.track_stock === true ? String(Math.max(0, Number(item.stock_quantity ?? 0))) : '10'
    );
    setItemModalVisible(true);
  };

  const uploadSelectedAsset = async (asset: ImagePicker.ImagePickerAsset) => {
    if (!merchantId) return;
    setUploadingPhoto(true);
    try {
      const compressed = await compressImageIfPossible({
        uri: asset.uri,
        base64: asset.base64,
        preset: 'menu',
      });
      const uploadedUrl = await MenuService.uploadMenuImage(
        compressed.uri,
        merchantId,
        compressed.base64 ?? asset.base64,
        itemImageUrl || null
      );
      setItemImageUrl(uploadedUrl);
    } catch (e: any) {
      showAlert('อัปโหลดรูปไม่สำเร็จ', e?.message || 'กรุณาตรวจสอบการเชื่อมต่อแล้วลองใหม่อีกครั้ง');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleTakePhoto = async () => {
    if (!merchantId) return;
    if (Platform.OS === 'web') {
      await handlePickPhoto();
      return;
    }
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        showAlert('ต้องอนุญาตใช้กล้อง', 'กรุณาเปิดสิทธิ์เข้าถึงกล้องเพื่อถ่ายรูปเมนูอาหาร');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.58,
        base64: true,
      });
      if (res.canceled || !res.assets?.[0]) return;
      await uploadSelectedAsset(res.assets[0]);
    } catch (e: any) {
      showAlert('ไม่สามารถเปิดกล้องได้', e?.message || 'กรุณาลองเลือกจากคลังภาพแทน');
    }
  };

  const handlePickPhoto = async () => {
    if (!merchantId) return;
    try {
      if (Platform.OS !== 'web') {
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          showAlert('ต้องอนุญาตการเข้าถึงรูปภาพ', 'กรุณาเปิดสิทธิ์คลังรูปภาพเพื่ออัปโหลดภาพเมนู');
          return;
        }
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.58,
        base64: true,
      });
      if (res.canceled || !res.assets?.[0]) return;
      await uploadSelectedAsset(res.assets[0]);
    } catch (e: any) {
      showAlert('อัปโหลดรูปไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    }
  };

  const handleQuickCreateCategory = async () => {
    if (!can('can_edit_menu_catalog')) return;
    if (!merchantId || savingCategoryRef.current) return;
    const clean = quickAddCatName.trim();
    if (!clean) {
      showAlert('กรุณากรอกชื่อหมวดหมู่', 'เช่น กาแฟเย็น, เมนูแนะนำ, ของทานเล่น');
      return;
    }
    savingCategoryRef.current = true;
    try {
      const created = await MenuService.createCategory(merchantId, clean);
      setItemCategory(created.name);
      setQuickAddCatName('');
      setQuickAddCatOpen(false);
    } catch (e: any) {
      showAlert('เพิ่มหมวดหมู่ไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingCategoryRef.current = false;
    }
  };

  const handleCreateCategory = async (overrideName?: string) => {
    if (!can('can_edit_menu_catalog')) return;
    if (!merchantId || savingCategoryRef.current) return;
    const clean = String(overrideName ?? newCategoryName).trim();
    if (!clean) {
      showAlert('กรุณากรอกชื่อหมวดหมู่', 'เช่น กาแฟเย็น, ชา & โซดา, อาหารจานเดียว');
      return;
    }
    savingCategoryRef.current = true;
    setSavingCategory(true);
    try {
      await MenuService.createCategory(merchantId, clean);
      if (!overrideName) setNewCategoryName('');
    } catch (e: any) {
      showAlert('เพิ่มหมวดหมู่ไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingCategoryRef.current = false;
      setSavingCategory(false);
    }
  };

  const handleDeleteCategory = async (catName: string, itemCount: number) => {
    if (!merchantId) return;
    if (!isOwner && !can('can_edit_menu_catalog')) {
      showAlert('ไม่มีสิทธิ์ดำเนินการ', 'เฉพาะเจ้าของร้านหรือผู้มีสิทธิ์แก้ไขเมนูเท่านั้นที่ลบหมวดหมู่ได้');
      return;
    }
    if (itemCount > 0) {
      showAlert(
        'ยังมีเมนูอยู่ในหมวดหมู่นี้',
        `หมวด "${catName}" มีอยู่ ${itemCount} เมนู กรุณาย้ายหรือแก้ไขหมวดของเมนูก่อนลบ หรือกด "เปลี่ยนชื่อ" แทนครับ`
      );
      return;
    }
    showAlert(
      'ยืนยันลบหมวดหมู่',
      `ต้องการลบหมวดหมู่ "${catName}" ใช่หรือไม่?`,
      [
        { text: 'ยกเลิก', style: 'cancel' },
        {
          text: 'ยืนยันลบ',
          style: 'destructive',
          onPress: async () => {
            try {
              await MenuService.deleteCategory(merchantId, catName);
              if (renamingCategory === catName) {
                setRenamingCategory(null);
                setRenameValue('');
              }
            } catch (e: any) {
              showAlert('ลบหมวดหมู่ไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
            }
          },
        },
      ]
    );
  };

  const savingItemRef = useRef(false);
  const savingGroupRef = useRef(false);
  const savingPromoRef = useRef(false);
  const savingCategoryRef = useRef(false);
  const deletingItemRef = useRef(false);
  const deletingPromoRef = useRef(false);
  const deletingGroupRef = useRef(false);
  const busyItemStockIdsRef = useRef<Set<number>>(new Set());

  const handleSaveItem = async () => {
    if (!can('can_edit_menu_catalog')) return;
    if (!merchantId || savingItemRef.current) return;
    const cleanName = itemName.trim();
    const numericPrice = Number(itemPrice);
    if (!cleanName) {
      showAlert('กรุณากรอกชื่อเมนู', 'โปรดระบุชื่อรายการอาหารหรือเครื่องดื่ม');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      showAlert('กรุณากรอกราคาให้ถูกต้อง', 'ราคาขายต้องมากกว่า 0 บาท');
      return;
    }
    let parsedStock: number | null = null;
    if (itemTrackStock) {
      const qty = Math.floor(Number(itemStockQty));
      if (!Number.isFinite(qty) || qty < 0) {
        showAlert('จำนวนสต็อกไม่ถูกต้อง', 'กรุณากรอกตัวเลขตั้งแต่ 0 ขึ้นไป');
        return;
      }
      parsedStock = qty;
    }

    const finalCat =
      itemCategory === '__custom__' ? customCategory.trim() || 'อาหารจานหลัก' : itemCategory;

    savingItemRef.current = true;
    setSavingItem(true);
    try {
      await MenuService.saveMenuItem(
        {
          id: editingItem?.id,
          name: cleanName,
          price: numericPrice,
          category_name: finalCat,
          description: itemDesc.trim() || null,
          image_url: itemImageUrl.trim() || null,
          is_available: itemTrackStock ? (parsedStock ?? 0) > 0 : editingItem?.is_available ?? true,
          track_stock: itemTrackStock,
          stock_quantity: parsedStock,
          option_group_ids: itemOptionGroupIds,
        },
        merchantId
      );
      setItemModalVisible(false);
    } catch (e: any) {
      showAlert('บันทึกเมนูไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingItemRef.current = false;
      setSavingItem(false);
    }
  };

  const handleDeleteItem = async () => {
    if (!can('can_edit_menu_catalog')) return;
    if (!editingItem || !merchantId || deletingItemRef.current) return;
    showAlert(
      'ยืนยันลบเมนู',
      `ต้องการลบเมนู "${editingItem.name}" ออกจากร้านใช่หรือไม่?`,
      [
        { text: 'ยกเลิก', style: 'cancel' },
        {
          text: 'ยืนยันลบ',
          style: 'destructive',
          onPress: async () => {
            if (deletingItemRef.current) return;
            deletingItemRef.current = true;
            try {
              await MenuService.deleteMenuItem(editingItem.id, merchantId);
              setItemModalVisible(false);
            } catch (e: any) {
              showAlert('ลบเมนูไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
            } finally {
              deletingItemRef.current = false;
            }
          },
        },
      ]
    );
  };

  const handleQuickStockStep = async (item: MenuItem, delta: number) => {
    if (!merchantId) return;
    if (!can('can_toggle_menu_stock')) {
      showAlert('ไม่มีสิทธิ์ปรับสต็อก', 'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้ปรับสต็อกสินค้า');
      return;
    }
    await MenuService.adjustStock(item.id, delta, merchantId);
  };

  const handleToggleItemAvailability = async (item: MenuItem, nextVal: boolean) => {
    if (!merchantId) return;
    if (!can('can_toggle_menu_stock')) {
      showAlert(
        'ไม่มีสิทธิ์เปิด-ปิดเมนู',
        'บัญชีพนักงานของคุณไม่ได้รับอนุญาตให้เปิด-ปิดหรือปรับสต็อกสินค้า'
      );
      return;
    }
    if (busyItemStockIdsRef.current.has(item.id)) return;
    busyItemStockIdsRef.current.add(item.id);
    try {
      const isTrackedOutOfStock =
        nextVal && Boolean(item.track_stock) && Number(item.stock_quantity || 0) <= 0;
      if (isTrackedOutOfStock) {
        const restockQty = Math.max(10, Number((item as any).daily_quota || 10));
        await MenuService.adjustStock(item.id, restockQty, merchantId);
        await MenuService.toggleAvailability(item.id, true, merchantId);
        showAlert(
          'เติมสต็อกอัตโนมัติและเปิดขายแล้ว',
          `เมนู "${item.name}" เดิมมีสต็อก 0 ระบบจึงเติมสต็อกให้อัตโนมัติเป็น ${restockQty} รายการ และเปิดขายเรียบร้อยแล้วครับ`
        );
        return;
      }
      await MenuService.toggleAvailability(item.id, nextVal, merchantId);
    } catch (e: any) {
      showAlert('อัปเดตสถานะเมนูไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      busyItemStockIdsRef.current.delete(item.id);
    }
  };

  const handleMoveItem = async (itemId: number, direction: -1 | 1) => {
    if (!can('can_edit_menu_catalog')) return;
    if (!merchantId) return;
    const idx = menuItems.findIndex((i) => i.id === itemId);
    const nextIdx = idx + direction;
    if (idx < 0 || nextIdx < 0 || nextIdx >= menuItems.length) return;
    const copy = [...menuItems];
    const [moved] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, moved);
    setMenuItems(copy);
    await MenuService.reorderMenuItems(
      copy.map((i) => i.id),
      merchantId
    );
  };

  const handleRenameCategory = async () => {
    if (!can('can_edit_menu_catalog')) return;
    if (!renamingCategory || !renameValue.trim() || !merchantId || savingCategoryRef.current) return;
    const targetName = renameValue.trim();
    savingCategoryRef.current = true;
    try {
      await MenuService.renameCategory(merchantId, renamingCategory, targetName);
      setRenamingCategory(null);
      setRenameValue('');
      showAlert('บันทึกสำเร็จ', `เปลี่ยนชื่อหมวดหมู่เป็น "${targetName}" เรียบร้อยแล้ว`);
    } catch (e: any) {
      showAlert('เปลี่ยนชื่อไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingCategoryRef.current = false;
    }
  };

  // Option Groups Handlers
  const resetOptionRowEdit = () => {
    setEditingOptId(null);
    setEditingOptName('');
    setEditingOptPrice('0');
  };

  const openAddGroupModal = (preset?: (typeof PRESET_GROUP_TEMPLATES)[number]) => {
    if (!can('can_edit_menu_catalog')) {
      showAlert(
        'ไม่มีสิทธิ์แก้ไขตัวเลือกเสริม',
        'บัญชีพนักงานของคุณได้รับสิทธิ์เฉพาะเปิด-ปิดและปรับสต็อกเมนูเท่านั้น'
      );
      return;
    }
    setEditingGroup(null);
    setGroupName(preset?.name || '');
    setGroupRequired(Boolean(preset?.is_required));
    setGroupOptions(
      preset
        ? preset.options.map((o, i) => ({
            id: Date.now() + i,
            name: o.name,
            extra_price: o.extra_price,
          }))
        : []
    );
    setNewOptName('');
    setNewOptPrice('0');
    resetOptionRowEdit();
    setGroupModalVisible(true);
  };

  const openEditGroupModal = (group: StoreOptionGroup) => {
    if (!can('can_edit_menu_catalog')) {
      showAlert(
        'ไม่มีสิทธิ์แก้ไขตัวเลือกเสริม',
        'บัญชีพนักงานของคุณได้รับสิทธิ์เฉพาะเปิด-ปิดและปรับสต็อกเมนูเท่านั้น'
      );
      return;
    }
    setEditingGroup(group);
    setGroupName(group.name);
    setGroupRequired(group.is_required);
    setGroupOptions([...group.options]);
    setNewOptName('');
    setNewOptPrice('0');
    resetOptionRowEdit();
    setGroupModalVisible(true);
  };

  const startEditOptionRow = (opt: MenuItemOption) => {
    setEditingOptId(opt.id);
    setEditingOptName(opt.name);
    setEditingOptPrice(String(Number(opt.extra_price || 0)));
  };

  const cancelEditOptionRow = () => {
    resetOptionRowEdit();
  };

  const commitEditOptionRow = () => {
    if (editingOptId === null) return;
    if (!editingOptName.trim()) {
      showAlert('กรุณากรอกชื่อตัวเลือก', 'เช่น หวานปกติ, ไข่ดาว, แยกน้ำแข็ง');
      return;
    }
    setGroupOptions((prev) =>
      updateOptionInList(prev, editingOptId, {
        name: editingOptName,
        extra_price: editingOptPrice,
      })
    );
    resetOptionRowEdit();
  };

  const handleAddOptionRow = () => {
    const clean = newOptName.trim();
    if (!clean) return;
    const extra = Math.max(0, Number(newOptPrice) || 0);
    setGroupOptions((prev) => [
      ...prev,
      { id: Date.now() + Math.floor(Math.random() * 999), name: clean, extra_price: extra },
    ]);
    setNewOptName('');
    setNewOptPrice('0');
  };

  const handleSaveGroup = async () => {
    if (!can('can_edit_menu_catalog')) return;
    if (!merchantId || savingGroupRef.current) return;
    if (!groupName.trim()) {
      showAlert('กรุณากรอกชื่อกลุ่มตัวเลือก', 'เช่น ระดับความหวาน, ท็อปปิ้งเสริม');
      return;
    }

    let finalOptions = [...groupOptions];
    if (editingOptId !== null && editingOptName.trim()) {
      finalOptions = updateOptionInList(finalOptions, editingOptId, {
        name: editingOptName,
        extra_price: editingOptPrice,
      });
    }
    if (newOptName.trim()) {
      finalOptions = [
        ...finalOptions,
        {
          id: Date.now() + Math.floor(Math.random() * 999),
          name: newOptName.trim(),
          extra_price: Math.max(0, Number(newOptPrice) || 0),
        },
      ];
    }

    if (finalOptions.length === 0) {
      showAlert('กรุณาเพิ่มตัวเลือกอย่างน้อย 1 รายการ', 'กด "+ เพิ่ม" ก่อนบันทึก');
      return;
    }

    savingGroupRef.current = true;
    setSavingGroup(true);
    try {
      await MenuService.saveOptionGroup(
        {
          id: editingGroup?.id,
          name: groupName.trim(),
          is_required: groupRequired,
          min_select: groupRequired ? 1 : 0,
          max_select: groupRequired ? 1 : 10,
          options: finalOptions,
        },
        merchantId
      );
      resetOptionRowEdit();
      setNewOptName('');
      setNewOptPrice('0');
      setGroupModalVisible(false);
    } catch (e: any) {
      showAlert('บันทึกกลุ่มตัวเลือกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
    } finally {
      savingGroupRef.current = false;
      setSavingGroup(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={styles.topHeader}>
          <View style={styles.topHeaderLeft}>
            <TouchableOpacity
              style={styles.backBtn}
              onPress={() => router.push('/(merchant)' as any)}
            >
              <Text style={styles.backArrow}>←</Text>
            </TouchableOpacity>
            <Text style={styles.headerTitle}>เมนู</Text>
          </View>
          <ScreenGuideHelpButton app="merchant" topic="merchant_menu_stock" compact />
        </View>
        <View style={styles.emptyBox}>
          <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
          <Text style={[styles.emptySub, { marginTop: 12 }]}>กำลังโหลดรายการเมนู...</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (isLaundryStore) {
    return (
      <SafeAreaView style={styles.safeContainer}>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 10 }}>
          <Text style={{ fontSize: 38 }}>🧺</Text>
          <Text style={{ fontSize: 16, color: '#0F172A', ...makeFontStyle('800'), textAlign: 'center' }}>
            บัญชีนี้เป็นร้านซัก-อบผ้า (ไม่มีเมนูอาหาร)
          </Text>
          <TouchableOpacity
            onPress={() => router.replace('/(merchant)/laundry' as any)}
            style={{ backgroundColor: '#0F172A', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10 }}
          >
            <Text style={{ color: '#FACC15', ...makeFontStyle('800') }}>ไปหน้างานซัก-อบผ้า</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Clean Header matching Screenshot 15 */}
      <View style={styles.topHeader}>
        <View style={styles.topHeaderLeft}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => router.push('/(merchant)' as any)}
          >
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>เมนู</Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <ScreenGuideHelpButton app="merchant" topic="merchant_menu_stock" compact />
          <TouchableOpacity
            style={styles.searchBtn}
            onPress={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setSearchQuery('');
            }}
            accessibilityLabel="ค้นหาเมนู"
          >
            <TabIcon name="search" size={20} color={MERCHANT_COLORS.goldDark} />
          </TouchableOpacity>
        </View>
      </View>

      {searchOpen && (
        <View style={styles.searchWrap}>
          <TabIcon name="search" size={16} color={MERCHANT_COLORS.textSubtle} />
          <TextInput
            style={styles.searchInput}
            placeholder={
              activeTab === 'options'
                ? 'ค้นหากลุ่มตัวเลือก หรือชื่อตัวเลือก...'
                : activeTab === 'promotions'
                  ? 'ค้นหาชื่อโปรโมชั่น หรือรายละเอียด...'
                  : 'ค้นหาชื่อเมนู หรือหมวดหมู่...'
            }
            placeholderTextColor={MERCHANT_COLORS.textSubtle}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoFocus
          />
          {searchQuery ? (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Text style={styles.searchClear}>✕</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}

      {/* 3 Clean Underline Tabs: เมนูหลัก | ตัวเลือกเสริม | โปรโมชั่น */}
      <View style={styles.tabsBar}>
        {[
          { key: 'items' as MainTab, label: 'เมนูหลัก' },
          { key: 'options' as MainTab, label: 'ตัวเลือกเสริม' },
          {
            key: 'promotions' as MainTab,
            label:
              promoAnalytics.activeCount > 0
                ? `โปรโมชั่น (${promoAnalytics.activeCount})`
                : 'โปรโมชั่น',
          },
        ].map((t) => {
          const active = activeTab === t.key;
          return (
            <TouchableOpacity
              key={t.key}
              style={styles.tabBtn}
              onPress={() => setActiveTab(t.key)}
            >
              <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{t.label}</Text>
              {active && <View style={styles.tabUnderline} />}
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Main Items Tab */}
      {activeTab === 'items' && (
        <>
          {/* 3 Clean Filter Chips (Screenshot 15) */}
          <View style={styles.filterBar}>
            {[
              { key: 'all' as StockFilter, label: `ทั้งหมด (${counts.all})` },
              { key: 'out_of_stock' as StockFilter, label: `หมดสต็อก (${counts.outOfStock})` },
              { key: 'low_stock' as StockFilter, label: `สต็อกใกล้หมด (${counts.lowStock})` },
            ].map((chip) => {
              const active = stockFilter === chip.key;
              return (
                <TouchableOpacity
                  key={chip.key}
                  style={[styles.filterChip, active && styles.filterChipActive]}
                  onPress={() => setStockFilter(chip.key)}
                >
                  <Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                    {chip.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {reorderMode && (
            <View style={styles.reorderBanner}>
              <Text style={styles.reorderBannerText}>
                โหมดจัดลำดับเมนู • กด ▲ / ▼ เพื่อสลับตำแหน่ง
              </Text>
              <TouchableOpacity
                style={styles.reorderDoneBtn}
                onPress={() => setReorderMode(false)}
              >
                <Text style={styles.reorderDoneText}>เสร็จสิ้น</Text>
              </TouchableOpacity>
            </View>
          )}

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {loading ? (
              <View style={styles.emptyBox}>
                <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
              </View>
            ) : groupedSections.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>
                  {stockFilter === 'all' ? 'ยังไม่มีรายการเมนู' : 'ไม่พบเมนูในตัวกรองนี้'}
                </Text>
                <Text style={styles.emptySub}>
                  {stockFilter === 'all'
                    ? 'กดปุ่ม "+ เพิ่ม" ด้านล่างเพื่อสร้างรายการอาหารหรือเครื่องดื่มแรกของคุณ'
                    : 'ลองเลือกตัวกรอง "ทั้งหมด" เพื่อดูเมนูทุกรายการ'}
                </Text>
              </View>
            ) : (
              groupedSections.map((section) => {
                const isCollapsed = Boolean(collapsedCategories[section.category]);
                return (
                  <View key={section.category} style={styles.categoryBlock}>
                    <TouchableOpacity
                      style={styles.categoryHeaderRow}
                      onPress={() =>
                        setCollapsedCategories((prev) => ({
                          ...prev,
                          [section.category]: !prev[section.category],
                        }))
                      }
                      activeOpacity={0.75}
                    >
                      <Text style={styles.categoryTitle}>{section.category}</Text>
                      <Text style={styles.categoryCountText}>
                        {section.availableCount}/{section.items.length} {isCollapsed ? '⌄' : '⌃'}
                      </Text>
                    </TouchableOpacity>

                    {!isCollapsed &&
                      section.items.map((item) => {
                        const tracked = item.track_stock === true;
                        const stockQty = Math.max(0, Math.floor(Number(item.stock_quantity ?? 0)));
                        const isCritical = tracked && stockQty <= CRITICAL_STOCK_THRESHOLD;
                        const soldOut = isMenuItemSoldOut(item);

                        return (
                          <View key={item.id} style={styles.menuRow}>
                            <View style={styles.menuRowMain}>
                              <TouchableOpacity
                                onPress={() => openEditItemModal(item)}
                                activeOpacity={0.78}
                              >
                                <SafeRemoteImage
                                  uri={item.image_url}
                                  style={[styles.menuThumb, soldOut && { opacity: 0.45 }]}
                                  fallbackStyle={[
                                    styles.menuThumbEmpty,
                                    soldOut && { opacity: 0.45 },
                                  ]}
                                  fallbackBg="#F8FAFC"
                                  fallbackNode={
                                    <TabIcon name="menu" size={22} color={MERCHANT_COLORS.textSubtle} />
                                  }
                                />
                              </TouchableOpacity>

                              <View style={styles.menuMiddle}>
                                <TouchableOpacity
                                  onPress={() => openEditItemModal(item)}
                                  activeOpacity={0.78}
                                >
                                  <Text style={styles.menuItemName} numberOfLines={1}>
                                    {item.name} ›
                                  </Text>
                                  <Text style={styles.menuItemPrice}>
                                    ฿{Number(item.price || 0).toFixed(2)}
                                  </Text>
                                </TouchableOpacity>

                                {tracked ? (
                                  <View style={styles.stockInlineRow}>
                                    <Text
                                      style={[
                                        styles.stockInlineText,
                                        isCritical && styles.stockInlineTextCritical,
                                      ]}
                                    >
                                      {stockQty === 0
                                        ? 'สต็อกหมด (0)'
                                        : `สต็อกคงเหลือ ${stockQty}`}
                                    </Text>
                                    <View style={styles.quickStockControls}>
                                      <TouchableOpacity
                                        style={[
                                          styles.quickStockBtn,
                                          !can('can_toggle_menu_stock') && { opacity: 0.45 },
                                        ]}
                                        onPress={() => handleQuickStockStep(item, -1)}
                                      >
                                        <Text style={styles.quickStockBtnText}>−</Text>
                                      </TouchableOpacity>
                                      <TouchableOpacity
                                        style={[
                                          styles.quickStockBtn,
                                          !can('can_toggle_menu_stock') && { opacity: 0.45 },
                                        ]}
                                        onPress={() => handleQuickStockStep(item, 1)}
                                      >
                                        <Text style={styles.quickStockBtnText}>+</Text>
                                      </TouchableOpacity>
                                    </View>
                                  </View>
                                ) : null}
                              </View>
                            </View>

                            {reorderMode ? (
                              <View style={styles.reorderArrows}>
                                <TouchableOpacity
                                  style={styles.arrowBtn}
                                  onPress={() => handleMoveItem(item.id, -1)}
                                >
                                  <Text style={styles.arrowText}>▲</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                  style={styles.arrowBtn}
                                  onPress={() => handleMoveItem(item.id, 1)}
                                >
                                  <Text style={styles.arrowText}>▼</Text>
                                </TouchableOpacity>
                              </View>
                            ) : can('can_toggle_menu_stock') ? (
                              <DumriSwitch
                                value={item.is_available && !soldOut}
                                onValueChange={(val) => {
                                  void handleToggleItemAvailability(item, val);
                                }}
                              />
                            ) : (
                              <TouchableOpacity
                                style={{ opacity: 0.45 }}
                                activeOpacity={0.7}
                                onPress={() => {
                                  void handleToggleItemAvailability(item, !(item.is_available && !soldOut));
                                }}
                              >
                                <View pointerEvents="none">
                                  <DumriSwitch
                                    value={item.is_available && !soldOut}
                                    disabled
                                  />
                                </View>
                              </TouchableOpacity>
                            )}
                          </View>
                        );
                      })}
                  </View>
                );
              })
            )}
          </ScrollView>

          {/* Clean Sticky Bottom Toolbar matching Screenshot 15 (Only when staff/owner can edit catalog) */}
          {can('can_edit_menu_catalog') && (
            <View style={styles.stickyToolbar}>
              <TouchableOpacity
                style={[styles.toolbarBtn, reorderMode && styles.toolbarBtnActive]}
                onPress={() => setReorderMode((v) => !v)}
              >
                <Text style={styles.toolbarIcon}>☰</Text>
                <Text style={styles.toolbarLabel}>จัดลำดับ</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.toolbarBtn}
                onPress={() => setCategoryModalVisible(true)}
              >
                <TabIcon name="edit" size={16} color={MERCHANT_COLORS.textSecondary} />
                <Text style={styles.toolbarLabel}>แก้ไขหมวดหมู่</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.toolbarBtn, styles.toolbarAddBtn]}
                onPress={openAddItemModal}
              >
                <Text style={styles.toolbarAddIcon}>+</Text>
                <Text style={styles.toolbarAddLabel}>เพิ่ม</Text>
              </TouchableOpacity>
            </View>
          )}
        </>
      )}

      {/* Option Groups Tab */}
      {activeTab === 'options' && (
        <>
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Quick Templates Dropdown (Clean & Clutter-Free) */}
            <View style={styles.templateStrip}>
              <CompactSelectDropdown
                label="สร้างกลุ่มตัวเลือกจากเทมเพลตด่วน"
                title="เลือกเทมเพลตกลุ่มตัวเลือก"
                placeholder="เลือกเทมเพลตสำเร็จรูป..."
                value=""
                options={[
                  { label: 'เลือกเทมเพลตสำเร็จรูป...', value: '' },
                  ...PRESET_GROUP_TEMPLATES.map((tpl) => ({
                    label: `+ ${tpl.name}`,
                    sublabel: `${tpl.options.length} ตัวเลือก (${tpl.is_required ? 'บังคับเลือก' : 'ไม่บังคับ'})`,
                    value: tpl.name,
                  })),
                ]}
                onSelect={(val) => {
                  const found = PRESET_GROUP_TEMPLATES.find((t) => t.name === val);
                  if (found) openAddGroupModal(found);
                }}
              />
            </View>

            {loading ? (
              <View style={styles.emptyBox}>
                <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
              </View>
            ) : filteredOptionGroups.length === 0 ? (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyTitle}>
                  {optionGroups.length > 0 && searchQuery.trim()
                    ? 'ไม่พบกลุ่มตัวเลือกที่ค้นหา'
                    : 'ยังไม่มีกลุ่มตัวเลือกเสริม'}
                </Text>
                <Text style={styles.emptySub}>
                  {optionGroups.length > 0 && searchQuery.trim()
                    ? 'ลองค้นหาด้วยคำอื่น หรือล้างช่องค้นหาด้านบน'
                    : 'เช่น ระดับความหวาน, ชนิดนม, ท็อปปิ้งเพิ่มเติม เพื่อให้ลูกค้าเลือกตอนสั่งเมนู'}
                </Text>
              </View>
            ) : (
              filteredOptionGroups.map((group) => (
                <View key={group.id} style={styles.optionGroupCard}>
                  <View style={styles.optionGroupTop}>
                    <TouchableOpacity
                      style={{ flex: 1, flexDirection: 'row', alignItems: 'center', marginRight: 8, gap: 6 }}
                      onPress={() => openEditGroupModal(group)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.optionGroupTitle, { flex: 1 }]} numberOfLines={1}>
                        {group.name}
                      </Text>
                      <View
                        style={[
                          styles.reqBadge,
                          group.is_required ? styles.reqBadgeOn : styles.reqBadgeOff,
                        ]}
                      >
                        <Text
                          style={[
                            styles.reqBadgeText,
                            group.is_required ? styles.reqBadgeTextOn : styles.reqBadgeTextOff,
                          ]}
                        >
                          {group.is_required ? 'บังคับเลือก' : 'ไม่บังคับ'} • {group.options.length} รายการ
                        </Text>
                      </View>
                    </TouchableOpacity>
                    {can('can_edit_menu_catalog') && (
                      <TouchableOpacity
                        style={styles.optionCardEditBadge}
                        onPress={() => openEditGroupModal(group)}
                        activeOpacity={0.8}
                      >
                        <TabIcon name="edit" size={13} color={MERCHANT_COLORS.navy} />
                        <Text style={styles.optionCardEditBadgeText}>แก้ไข</Text>
                      </TouchableOpacity>
                    )}
                  </View>
                  <TouchableOpacity
                    style={styles.optionPillsWrap}
                    onPress={() => openEditGroupModal(group)}
                    activeOpacity={0.8}
                  >
                    {group.options.map((opt) => (
                      <View key={opt.id} style={styles.optionMiniPill}>
                        <Text style={styles.optionMiniText}>
                          {opt.name}
                          {opt.extra_price > 0 ? ` (+฿${opt.extra_price})` : ''}
                        </Text>
                      </View>
                    ))}
                  </TouchableOpacity>
                </View>
              ))
            )}
          </ScrollView>

          {can('can_edit_menu_catalog') && (
            <View style={styles.stickyToolbar}>
              <TouchableOpacity
                style={[styles.toolbarBtn, styles.toolbarAddBtn, { flex: 1 }]}
                onPress={() => openAddGroupModal()}
              >
                <Text style={styles.toolbarAddIcon}>+</Text>
                <Text style={styles.toolbarAddLabel}>เพิ่มกลุ่มตัวเลือกเสริม</Text>
              </TouchableOpacity>
            </View>
          )}
        </>
      )}

      {/* Merchant-Funded Promotions Tab + View Analytics */}
      {activeTab === 'promotions' && (
        <>
          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={{ padding: 14, paddingBottom: 110, gap: 12 }}
          >
            <View style={styles.promoInfoBanner}>
              <Text style={styles.promoInfoTitle}>🎁 โปรโมชั่นร้านค้าจัดเอง (หักอัตโนมัติตอนเช็กเอาต์)</Text>
              <Text style={styles.promoInfoSub}>
                ร้านออกส่วนลดหรือของแถมเอง • ไม่คิด GP บนยอดที่ร้านลดให้ลูกค้า • ค่าส่งไรเดอร์เต็ม 100%
              </Text>
            </View>

            {/* 3 Real Analytics KPI Cards */}
            <View style={styles.promoKpiRow}>
              <View style={styles.promoKpiCard}>
                <Text style={styles.promoKpiNum}>
                  {promoAnalytics.totalViews.toLocaleString('en-US')}
                </Text>
                <Text style={styles.promoKpiLabel}>👁️ กดดู (ครั้ง)</Text>
              </View>
              <View style={styles.promoKpiCard}>
                <Text style={[styles.promoKpiNum, { color: '#1D4ED8' }]}>
                  {promoAnalytics.totalUniques.toLocaleString('en-US')}
                </Text>
                <Text style={styles.promoKpiLabel}>👤 คนดูไม่ซ้ำ</Text>
              </View>
              <View style={styles.promoKpiCard}>
                <Text style={[styles.promoKpiNum, { color: '#047857' }]}>
                  {promoAnalytics.totalOrders.toLocaleString('en-US')}
                </Text>
                <Text style={styles.promoKpiLabel}>🛒 ออเดอร์ใช้โปร</Text>
              </View>
            </View>

            {promotionsLoading && filteredPromotions.length === 0 ? (
              <View style={styles.emptyBox}>
                <ActivityIndicator size="large" color={MERCHANT_COLORS.goldDark} />
              </View>
            ) : filteredPromotions.length === 0 ? (
              <View style={styles.promoEmptyCard}>
                <Text style={{ fontSize: 32 }}>🏷️</Text>
                <Text style={styles.promoEmptyTitle}>ยังไม่มีโปรโมชั่นของร้าน</Text>
                <Text style={styles.promoEmptySub}>
                  กดปุ่ม "+ สร้างโปรโมชั่น" ด้านล่าง เพื่อดึงดูดลูกค้าและดูยอดคนกดดูแบบเรียลไทม์
                </Text>
              </View>
            ) : (
              filteredPromotions.map((p) => {
                const expired = Boolean(p.ends_at && Date.parse(p.ends_at) < Date.now());
                const inWindow = isPromotionWithinWindow(p);
                return (
                  <View
                    key={p.id}
                    style={[styles.promoCard, !inWindow && { opacity: 0.72 }]}
                  >
                    <View style={styles.promoCardTop}>
                      <View style={{ flex: 1, gap: 3 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <View style={styles.promoTypeBadge}>
                            <Text style={styles.promoTypeBadgeText}>
                              {getPromotionTypeLabel(p.promo_type)}
                            </Text>
                          </View>
                          {expired && (
                            <View style={styles.promoExpiredBadge}>
                              <Text style={styles.promoExpiredBadgeText}>หมดอายุแล้ว</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.promoCardTitle}>{p.title}</Text>
                        <Text style={styles.promoCardRule}>{getPromotionSummaryText(p)}</Text>
                        {p.description ? (
                          <Text style={styles.promoCardDesc}>{p.description}</Text>
                        ) : null}
                        <Text style={styles.promoCardDate}>
                          {p.ends_at
                            ? `📅 หมดเขต ${new Date(p.ends_at).toLocaleDateString('th-TH')}`
                            : '📅 ไม่จำกัดเวลา'}
                        </Text>
                      </View>
                      {can('can_edit_menu_catalog') && (
                        <DumriSwitch
                          value={p.is_active}
                          onValueChange={(val) => {
                            if (!merchantId) return;
                            PromotionService.toggleActive(p.id, val, merchantId).catch((e: any) => {
                              showAlert('เปลี่ยนสถานะไม่สำเร็จ', e?.message);
                            });
                          }}
                        />
                      )}
                    </View>

                    {/* Per-promotion real view stats */}
                    <View style={styles.promoStatsBar}>
                      <Text style={styles.promoStatText}>
                        👁️ กดดู {Number(p.view_count || 0).toLocaleString('en-US')} ครั้ง
                      </Text>
                      <Text style={styles.promoStatDot}>•</Text>
                      <Text style={styles.promoStatText}>
                        👤 {Number(p.unique_viewer_count || 0).toLocaleString('en-US')} คน
                      </Text>
                      <Text style={styles.promoStatDot}>•</Text>
                      <Text style={[styles.promoStatText, { color: '#047857' }]}>
                        🛒 {Number(p.order_used_count || 0).toLocaleString('en-US')} ออเดอร์
                      </Text>
                    </View>

                    {can('can_edit_menu_catalog') && (
                      <View style={styles.promoCardActions}>
                        <TouchableOpacity
                          style={styles.promoEditBtn}
                          onPress={() => openEditPromoModal(p)}
                        >
                          <Text style={styles.promoEditBtnText}>✏️ แก้ไข</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.promoDelBtn}
                          onPress={() => handleDeletePromo(p)}
                        >
                          <Text style={styles.promoDelBtnText}>🗑️ ลบ</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                );
              })
            )}
          </ScrollView>

          {can('can_edit_menu_catalog') && (
            <View style={styles.stickyToolbar}>
              <TouchableOpacity
                style={[styles.toolbarBtn, styles.toolbarAddBtn, { flex: 1 }]}
                onPress={openCreatePromoModal}
              >
                <Text style={styles.toolbarAddIcon}>+</Text>
                <Text style={styles.toolbarAddLabel}>สร้างโปรโมชั่น</Text>
              </TouchableOpacity>
            </View>
          )}
        </>
      )}

      {/* Add / Edit Menu Item Modal (with Optional Stock Tracking) */}
      <Modal
        visible={itemModalVisible}
        animationType="slide"
        onRequestClose={() => setItemModalVisible(false)}
      >
        <SafeAreaView style={styles.modalSafe}>
          <View style={styles.modalTopBar}>
            <TouchableOpacity onPress={() => setItemModalVisible(false)} style={styles.backBtn}>
              <Text style={styles.backArrow}>✕</Text>
            </TouchableOpacity>
            <Text style={styles.modalTopTitle}>
              {editingItem ? 'แก้ไขรายการอาหาร' : 'เพิ่มรายการอาหารใหม่'}
            </Text>
            <View style={{ width: 38 }} />
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            showsVerticalScrollIndicator={false}
          >
            {/* Easy GrabMerchant / LINE MAN Photo Upload Card */}
            <Text style={styles.fieldLabel}>รูปภาพเมนู (ไม่บังคับ)</Text>
            <View style={styles.photoCardBox}>
              {itemImageUrl ? (
                <Image source={{ uri: itemImageUrl }} style={styles.photoPreviewLarge} />
              ) : (
                <TouchableOpacity
                  style={styles.photoPlaceholderBox}
                  onPress={handlePickPhoto}
                  disabled={uploadingPhoto}
                  activeOpacity={0.8}
                >
                  <TabIcon name="camera" size={26} color={MERCHANT_COLORS.goldDark} />
                  <Text style={styles.photoPlaceholderText}>ยังไม่มีรูป</Text>
                </TouchableOpacity>
              )}

              <View style={{ flex: 1, gap: 8 }}>
                <Text style={styles.photoCardTitle}>
                  {itemImageUrl ? 'รูปเมนูพร้อมใช้งานแล้ว' : 'เพิ่มรูปอาหารจริงของคุณ'}
                </Text>
                <Text style={styles.photoCardSub}>
                  {IMAGE_UPLOAD_SPECS.menu.label}
                </Text>

                <View style={styles.photoActionsRow}>
                  {Platform.OS !== 'web' && (
                    <TouchableOpacity
                      style={styles.photoActionBtnPrimary}
                      onPress={handleTakePhoto}
                      disabled={uploadingPhoto}
                      activeOpacity={0.8}
                    >
                      <TabIcon name="camera" size={14} color={MERCHANT_COLORS.navy} />
                      <Text style={styles.photoActionBtnPrimaryText}>
                        {uploadingPhoto ? 'กำลังอัปโหลด...' : 'ถ่ายรูป'}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={styles.photoActionBtnSecondary}
                    onPress={handlePickPhoto}
                    disabled={uploadingPhoto}
                    activeOpacity={0.8}
                  >
                    <TabIcon name="image" size={14} color={MERCHANT_COLORS.gold} />
                    <Text style={styles.photoActionBtnSecondaryText}>
                      {uploadingPhoto ? 'กำลังอัปโหลด...' : 'เลือกจากคลังภาพ'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {itemImageUrl ? (
                  <TouchableOpacity
                    onPress={() => setItemImageUrl('')}
                    style={{ alignSelf: 'flex-start', paddingVertical: 2 }}
                  >
                    <Text style={styles.removePhotoLink}>✕ ลบรูปภาพนี้</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {/* Category Dropdown + Quick Add New Category (GrabMerchant / LINE MAN style) */}
            <View style={styles.catLabelHeaderRow}>
              <Text style={[styles.fieldLabel, { marginTop: 8, marginBottom: 0 }]}>หมวดหมู่ *</Text>
              <TouchableOpacity
                onPress={() => setQuickAddCatOpen((v) => !v)}
                activeOpacity={0.75}
              >
                <Text style={styles.addGroupInlineLink}>
                  {quickAddCatOpen ? 'ปิดช่องเพิ่มหมวด' : '+ เพิ่มหมวดหมู่ใหม่'}
                </Text>
              </TouchableOpacity>
            </View>

            {quickAddCatOpen && (
              <View style={styles.quickCatAddBox}>
                <TextInput
                  style={[styles.textInput, { flex: 1, marginBottom: 0 }]}
                  placeholder="พิมพ์ชื่อหมวดหมู่ใหม่ เช่น กาแฟสเปเชียลตี้..."
                  placeholderTextColor={MERCHANT_COLORS.textSubtle}
                  value={quickAddCatName}
                  onChangeText={setQuickAddCatName}
                  returnKeyType="done"
                  onSubmitEditing={handleQuickCreateCategory}
                />
                <TouchableOpacity
                  style={styles.addOptMiniBtn}
                  onPress={handleQuickCreateCategory}
                  activeOpacity={0.8}
                >
                  <Text style={styles.addOptMiniText}>+ เพิ่ม</Text>
                </TouchableOpacity>
              </View>
            )}

            <CompactSelectDropdown
              inlineMode
              title="เลือกหมวดหมู่เมนู"
              value={itemCategory}
              options={[
                ...allCategories.map((cat) => ({ label: cat, value: cat })),
                { label: '+ กำหนดหมวดหมู่เอง', value: '__custom__' },
              ]}
              onSelect={(val) => setItemCategory(String(val))}
              style={{ marginTop: 6, marginBottom: 10 }}
            />
            {itemCategory === '__custom__' && (
              <TextInput
                style={styles.textInput}
                placeholder="พิมพ์ชื่อหมวดหมู่ใหม่ เช่น กาแฟสเปเชียลตี้..."
                placeholderTextColor={MERCHANT_COLORS.textSubtle}
                value={customCategory}
                onChangeText={setCustomCategory}
              />
            )}

            {/* Name & Price */}
            <Text style={styles.fieldLabel}>ชื่อเมนูอาหาร *</Text>
            <TextInput
              style={styles.textInput}
              placeholder="เช่น อเมริกาโน่เย็น (คั่วกลางเข้ม)"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              value={itemName}
              onChangeText={setItemName}
            />

            <Text style={styles.fieldLabel}>ราคาขาย (บาท) *</Text>
            <TextInput
              style={styles.textInput}
              placeholder="เช่น 65"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              keyboardType="numeric"
              value={itemPrice}
              onChangeText={setItemPrice}
            />

            <Text style={styles.fieldLabel}>คำอธิบายเมนู (ไม่บังคับ)</Text>
            <TextInput
              style={[styles.textInput, { minHeight: 70, textAlignVertical: 'top' }]}
              placeholder="เช่น เมล็ดคั่วสด หอมเข้มข้น..."
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              multiline
              value={itemDesc}
              onChangeText={setItemDesc}
            />

            {/* Optional Stock Tracking Card (Founder Explicit Request) */}
            <View style={styles.stockBox}>
              <Text style={styles.stockBoxTitle}>สต็อกสินค้า (ไม่บังคับ)</Text>
              <Text style={styles.stockBoxSub}>
                เลือกเปิดการนับสต็อกเฉพาะเมนูที่ทำจำนวนจำกัด หรือปล่อยไว้เป็น "ไม่กำหนดสต็อก" เพื่อขายได้ตลอด
              </Text>

              <View style={styles.stockModeRow}>
                <TouchableOpacity
                  style={[styles.stockModeBtn, !itemTrackStock && styles.stockModeBtnActive]}
                  onPress={() => setItemTrackStock(false)}
                >
                  <Text
                    style={[
                      styles.stockModeBtnText,
                      !itemTrackStock && styles.stockModeBtnTextActive,
                    ]}
                  >
                    ∞ ไม่กำหนดสต็อก
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.stockModeBtn, itemTrackStock && styles.stockModeBtnActive]}
                  onPress={() => setItemTrackStock(true)}
                >
                  <Text
                    style={[
                      styles.stockModeBtnText,
                      itemTrackStock && styles.stockModeBtnTextActive,
                    ]}
                  >
                    กำหนดจำนวนสต็อก
                  </Text>
                </TouchableOpacity>
              </View>

              {itemTrackStock && (
                <View style={styles.stockInputArea}>
                  <Text style={styles.stockInputLabel}>จำนวนคงเหลือ (ชิ้น / แก้ว / จาน)</Text>
                  <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginBottom: 8 }}>
                    <View style={{ flex: 1 }}>
                      <CompactSelectDropdown
                        inlineMode
                        title="เลือกจำนวนสต็อกด่วน"
                        placeholder="เลือกจำนวนด่วน..."
                        value={
                          STOCK_QUICK_PRESETS.includes(Number(itemStockQty))
                            ? Number(itemStockQty)
                            : ''
                        }
                        options={[
                          { label: 'เลือกจำนวนด่วน...', value: '' },
                          ...STOCK_QUICK_PRESETS.map((n) => ({
                            label: `${n} รายการ`,
                            value: n,
                          })),
                        ]}
                        onSelect={(val) => {
                          if (val !== '') setItemStockQty(String(val));
                        }}
                      />
                    </View>
                    <TextInput
                      style={[styles.textInput, { flex: 1, marginBottom: 0 }]}
                      placeholder="หรือพิมพ์จำนวนเอง"
                      placeholderTextColor={MERCHANT_COLORS.textSubtle}
                      keyboardType="number-pad"
                      value={itemStockQty}
                      onChangeText={(v) => setItemStockQty(v.replace(/[^0-9]/g, ''))}
                    />
                  </View>
                  <Text style={styles.stockHintNote}>
                    ระบบจะตัดสต็อกอัตโนมัติทุกครั้งที่ลูกค้าสั่ง ปิดขายทันทีเมื่อเหลือ 0 และคืนสต็อกให้อัตโนมัติหากออเดอร์ถูกยกเลิก
                  </Text>
                </View>
              )}
            </View>

            {/* Option Groups Attachment */}
            <View style={styles.optionAttachHeader}>
              <Text style={styles.fieldLabel}>กลุ่มตัวเลือกเสริมสำหรับเมนูนี้</Text>
              <TouchableOpacity
                onPress={() => {
                  if (!can('can_edit_menu_catalog')) {
                    showAlert(
                      'ไม่มีสิทธิ์แก้ไขตัวเลือกเสริม',
                      'บัญชีพนักงานของคุณได้รับสิทธิ์เฉพาะเปิด-ปิดและปรับสต็อกเมนูเท่านั้น'
                    );
                    return;
                  }
                  switchModalSafely(
                    () => setItemModalVisible(false),
                    () => {
                      setActiveTab('options');
                      openAddGroupModal();
                    }
                  );
                }}
              >
                <Text style={styles.addGroupInlineLink}>+ สร้างกลุ่มใหม่</Text>
              </TouchableOpacity>
            </View>

            {optionGroups.map((g) => {
              const selected = itemOptionGroupIds.includes(g.id);
              return (
                <TouchableOpacity
                  key={g.id}
                  style={[styles.attachRow, selected && styles.attachRowSelected]}
                  onPress={() =>
                    setItemOptionGroupIds((prev) =>
                      prev.includes(g.id) ? prev.filter((id) => id !== g.id) : [...prev, g.id]
                    )
                  }
                >
                  <View style={[styles.checkBox, selected && styles.checkBoxSelected]}>
                    {selected && <Text style={styles.checkTick}>✓</Text>}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.attachTitle}>{g.name}</Text>
                    <Text style={styles.attachSub}>
                      {g.is_required ? 'บังคับเลือก' : 'ไม่บังคับ'} • {g.options.length} ตัวเลือก
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <View style={[styles.modalBottomBar, { paddingBottom: sheetBottomPad }]}>
            {editingItem && (
              <TouchableOpacity style={styles.deleteBtn} onPress={handleDeleteItem}>
                <Text style={styles.deleteBtnText}>ลบเมนู</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={styles.cancelModalBtn}
              onPress={() => setItemModalVisible(false)}
            >
              <Text style={styles.cancelModalText}>ยกเลิก</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.saveModalBtn}
              onPress={handleSaveItem}
              disabled={savingItem}
            >
              <Text style={styles.saveModalText}>
                {savingItem ? 'กำลังบันทึก...' : editingItem ? 'บันทึกการแก้ไข' : '+ เพิ่มเมนู'}
              </Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </Modal>

      {/* Add / Edit Option Group Modal */}
      <Modal
        visible={groupModalVisible}
        animationType="slide"
        onRequestClose={() => setGroupModalVisible(false)}
      >
        <SafeAreaView style={styles.modalSafe}>
          <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            <View style={styles.modalTopBar}>
              <TouchableOpacity onPress={() => setGroupModalVisible(false)} style={styles.backBtn}>
                <Text style={styles.backArrow}>✕</Text>
              </TouchableOpacity>
              <Text style={styles.modalTopTitle}>
                {editingGroup ? 'แก้ไขกลุ่มตัวเลือกเสริม' : 'สร้างกลุ่มตัวเลือกเสริม'}
              </Text>
              <View style={{ width: 38 }} />
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
            >
              <Text style={styles.fieldLabel}>ชื่อกลุ่มตัวเลือก *</Text>
              <TextInput
                style={styles.textInput}
                placeholder="เช่น ระดับความหวาน, ท็อปปิ้งเสริม"
                placeholderTextColor={MERCHANT_COLORS.textSubtle}
                value={groupName}
                onChangeText={setGroupName}
              />

              <View style={styles.switchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.switchTitle}>บังคับให้ลูกค้าเลือก</Text>
                  <Text style={styles.switchSub}>ลูกค้าต้องเลือกอย่างน้อย 1 รายการก่อนสั่ง</Text>
                </View>
                <DumriSwitch value={groupRequired} onValueChange={setGroupRequired} />
              </View>

              <Text style={styles.fieldLabel}>รายการตัวเลือก ({groupOptions.length})</Text>
              {groupOptions.map((opt) =>
                editingOptId === opt.id ? (
                  <View key={opt.id} style={styles.optionInlineEditBox}>
                    <View style={styles.addOptionRow}>
                      <TextInput
                        style={[styles.textInput, { flex: 1.6, marginBottom: 0 }]}
                        placeholder="ชื่อตัวเลือก"
                        placeholderTextColor={MERCHANT_COLORS.textSubtle}
                        value={editingOptName}
                        onChangeText={setEditingOptName}
                        autoFocus
                      />
                      <TextInput
                        style={[styles.textInput, { flex: 0.75, marginBottom: 0 }]}
                        placeholder="+฿0"
                        placeholderTextColor={MERCHANT_COLORS.textSubtle}
                        keyboardType="numeric"
                        value={editingOptPrice}
                        onChangeText={setEditingOptPrice}
                      />
                    </View>
                    <View style={styles.optionInlineActionsRow}>
                      <TouchableOpacity
                        style={styles.optionInlineCancelBtn}
                        onPress={cancelEditOptionRow}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.optionInlineCancelText}>ยกเลิก</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.addOptMiniBtn}
                        onPress={commitEditOptionRow}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.addOptMiniText}>บันทึก</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <View key={opt.id} style={styles.optionEditRow}>
                    <TouchableOpacity
                      style={styles.optionEditMainTouch}
                      onPress={() => startEditOptionRow(opt)}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.optionEditName} numberOfLines={1}>
                        {opt.name}
                      </Text>
                      <Text style={styles.optionEditPrice}>+฿{opt.extra_price}</Text>
                    </TouchableOpacity>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <TouchableOpacity
                        style={styles.optionRowEditBtn}
                        onPress={() => startEditOptionRow(opt)}
                        activeOpacity={0.8}
                      >
                        <Text style={styles.optionRowEditBtnText}>แก้ไข</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => {
                          setGroupOptions((prev) => prev.filter((o) => o.id !== opt.id));
                          if (editingOptId === opt.id) resetOptionRowEdit();
                        }}
                      >
                        <Text style={{ color: MERCHANT_COLORS.red, ...makeFontStyle('800') }}>
                          ลบ
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                )
              )}

              <View style={styles.addOptionRow}>
                <TextInput
                  style={[styles.textInput, { flex: 1.6, marginBottom: 0 }]}
                  placeholder="ชื่อตัวเลือก เช่น หวานน้อย"
                  placeholderTextColor={MERCHANT_COLORS.textSubtle}
                  value={newOptName}
                  onChangeText={setNewOptName}
                />
                <TextInput
                  style={[styles.textInput, { flex: 0.8, marginBottom: 0 }]}
                  placeholder="+฿0"
                  placeholderTextColor={MERCHANT_COLORS.textSubtle}
                  keyboardType="numeric"
                  value={newOptPrice}
                  onChangeText={setNewOptPrice}
                />
                <TouchableOpacity style={styles.addOptMiniBtn} onPress={handleAddOptionRow}>
                  <Text style={styles.addOptMiniText}>+ เพิ่ม</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>

            <View style={[styles.modalBottomBar, { paddingBottom: sheetBottomPad }]}>
              {editingGroup && (
                <TouchableOpacity
                  style={styles.deleteBtn}
                  onPress={() => {
                    if (!can('can_edit_menu_catalog')) return;
                    if (!merchantId || deletingGroupRef.current) return;
                    showAlert(
                      'ยืนยันลบกลุ่มตัวเลือก',
                      `ต้องการลบกลุ่มตัวเลือก "${editingGroup.name}" ใช่หรือไม่?`,
                      [
                        { text: 'ยกเลิก', style: 'cancel' },
                        {
                          text: 'ยืนยันลบ',
                          style: 'destructive',
                          onPress: async () => {
                            if (deletingGroupRef.current) return;
                            deletingGroupRef.current = true;
                            try {
                              await MenuService.deleteOptionGroup(editingGroup.id, merchantId);
                              resetOptionRowEdit();
                              setGroupModalVisible(false);
                            } catch (e: any) {
                              showAlert('ลบกลุ่มตัวเลือกไม่สำเร็จ', e?.message || 'กรุณาลองใหม่อีกครั้ง');
                            } finally {
                              deletingGroupRef.current = false;
                            }
                          },
                        },
                      ]
                    );
                  }}
                >
                  <Text style={styles.deleteBtnText}>ลบกลุ่ม</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={styles.cancelModalBtn}
                onPress={() => {
                  resetOptionRowEdit();
                  setGroupModalVisible(false);
                }}
              >
                <Text style={styles.cancelModalText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveModalBtn}
                onPress={handleSaveGroup}
                disabled={savingGroup}
              >
                <Text style={styles.saveModalText}>
                  {savingGroup ? 'กำลังบันทึก...' : 'บันทึกกลุ่มตัวเลือก'}
                </Text>
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>

      {/* Category Management Modal (Create + Rename + Delete — Clears Android Taskbar & Keyboard!) */}
      <Modal
        visible={categoryModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCategoryModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.sheetBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setCategoryModalVisible(false)}
          />
          <View style={[styles.sheetCard, { paddingBottom: sheetBottomPad }]}>
            <View style={styles.sheetHandle} />
            <View style={styles.sheetHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.sheetTitle}>จัดการหมวดหมู่เมนู</Text>
                <Text style={styles.sheetSub}>
                  เพิ่ม แก้ไข หรือลบหมวดหมู่เพื่อให้ลูกค้าเลือกดูเมนูได้ง่าย
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setCategoryModalVisible(false)}
                style={styles.sheetCloseBtn}
              >
                <Text style={styles.sheetClose}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Add New Category Bar */}
            <View style={styles.addCategoryBar}>
              <TextInput
                style={[styles.textInput, { flex: 1, marginBottom: 0 }]}
                placeholder="พิมพ์ชื่อหมวดหมู่ใหม่ เช่น กาแฟเย็น, อาหารจานเดียว..."
                placeholderTextColor={MERCHANT_COLORS.textSubtle}
                value={newCategoryName}
                onChangeText={setNewCategoryName}
                returnKeyType="done"
                onSubmitEditing={() => handleCreateCategory()}
              />
              <TouchableOpacity
                style={styles.addOptMiniBtn}
                onPress={() => handleCreateCategory()}
                disabled={savingCategory}
                activeOpacity={0.8}
              >
                <Text style={styles.addOptMiniText}>
                  {savingCategory ? 'กำลังเพิ่ม...' : '+ เพิ่มหมวด'}
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              style={{ maxHeight: 340, flexGrow: 0 }}
              showsVerticalScrollIndicator={true}
              keyboardShouldPersistTaps="handled"
            >
              {managedCategories.length === 0 ? (
                <View style={styles.emptyCatBox}>
                  <Text style={styles.emptyCatTitle}>ยังไม่มีหมวดหมู่ของร้าน</Text>
                  <Text style={styles.emptyCatSub}>
                    พิมพ์ชื่อหมวดหมู่ในช่องด้านบนแล้วกด "+ เพิ่มหมวด" เพื่อสร้างหมวดหมู่แรกของร้านคุณเองได้เลยครับ
                  </Text>
                </View>
              ) : (
                managedCategories.map((cat) => (
                  <View key={cat.name} style={styles.catManageRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.catManageName}>{cat.name}</Text>
                      <Text style={styles.catManageCount}>{cat.itemCount} เมนู</Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <TouchableOpacity
                        style={styles.catRenameBtn}
                        onPress={() => {
                          setRenamingCategory(cat.name);
                          setRenameValue(cat.name);
                        }}
                      >
                        <Text style={styles.catRenameText}>เปลี่ยนชื่อ</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.catDeleteBtn}
                        onPress={() => handleDeleteCategory(cat.name, cat.itemCount)}
                      >
                        <Text style={styles.catDeleteText}>ลบ</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>

            {renamingCategory && (
              <View style={styles.renameBox}>
                <Text style={styles.fieldLabel}>เปลี่ยนชื่อหมวด "{renamingCategory}" เป็น:</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    style={[styles.textInput, { flex: 1, marginBottom: 0 }]}
                    value={renameValue}
                    onChangeText={setRenameValue}
                  />
                  <TouchableOpacity style={styles.addOptMiniBtn} onPress={handleRenameCategory}>
                    <Text style={styles.addOptMiniText}>บันทึก</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Create / Edit Merchant Promotion Modal */}
      <Modal
        visible={promoModalVisible}
        animationType="slide"
        onRequestClose={() => setPromoModalVisible(false)}
      >
        <SafeAreaView style={styles.modalSafe}>
          <View style={styles.modalTopBar}>
            <TouchableOpacity onPress={() => setPromoModalVisible(false)} style={styles.backBtn}>
              <Text style={styles.backArrow}>✕</Text>
            </TouchableOpacity>
            <Text style={styles.modalTopTitle}>
              {editingPromo ? 'แก้ไขโปรโมชั่น' : 'สร้างโปรโมชั่นร้านค้า'}
            </Text>
            <View style={{ width: 38 }} />
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={[styles.modalScrollContent, { paddingBottom: sheetBottomPad + 28, gap: 10 }]}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={styles.fieldLabel}>รูปแบบโปรโมชั่น</Text>
            <View style={styles.promoTypeGrid}>
              {PROMO_TYPE_CHOICES.map((c) => {
                const active = promoType === c.key;
                return (
                  <TouchableOpacity
                    key={c.key}
                    style={[styles.promoTypeCell, active && styles.promoTypeCellActive]}
                    onPress={() => setPromoType(c.key)}
                  >
                    <Text style={[styles.promoTypeCellTitle, active && styles.promoTypeCellTitleActive]}>
                      {c.label}
                    </Text>
                    <Text style={styles.promoTypeCellSub}>{c.sub}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>ชื่อโปรโมชั่น *</Text>
            <TextInput
              style={styles.textInput}
              placeholder="เช่น สั่งครบ 150฿ ลดทันที 20฿"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              value={promoTitle}
              onChangeText={setPromoTitle}
              maxLength={80}
            />

            <Text style={styles.fieldLabel}>รายละเอียดเพิ่มเติม (ไม่บังคับ)</Text>
            <TextInput
              style={[styles.textInput, { minHeight: 64, textAlignVertical: 'top' }]}
              placeholder="เช่น เฉพาะออเดอร์สั่งผ่านแอป DUMRI"
              placeholderTextColor={MERCHANT_COLORS.textSubtle}
              value={promoDesc}
              onChangeText={setPromoDesc}
              multiline
              maxLength={200}
            />

            {promoType === 'item_special_price' && (
              <>
                <Text style={styles.fieldLabel}>รูปแบบส่วนลดต่อชิ้น *</Text>
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 8 }}>
                  <TouchableOpacity
                    style={[
                      styles.promoTypeCell,
                      { flex: 1, paddingVertical: 9, alignItems: 'center' },
                      promoDiscountUnit === 'baht' && styles.promoTypeCellActive,
                    ]}
                    onPress={() => setPromoDiscountUnit('baht')}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.promoTypeCellTitle,
                        promoDiscountUnit === 'baht' && styles.promoTypeCellTitleActive,
                      ]}
                    >
                      ลดเป็นบาท (฿)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.promoTypeCell,
                      { flex: 1, paddingVertical: 9, alignItems: 'center' },
                      promoDiscountUnit === 'percent' && styles.promoTypeCellActive,
                    ]}
                    onPress={() => setPromoDiscountUnit('percent')}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.promoTypeCellTitle,
                        promoDiscountUnit === 'percent' && styles.promoTypeCellTitleActive,
                      ]}
                    >
                      ลดเป็นเปอร์เซ็นต์ (%)
                    </Text>
                  </TouchableOpacity>
                </View>
                <Text style={styles.fieldLabel}>
                  {promoDiscountUnit === 'percent'
                    ? 'เปอร์เซ็นต์ส่วนลดต่อชิ้น (%) *'
                    : 'ลดราคาต่อชิ้น (บาท) *'}
                </Text>
                <TextInput
                  style={styles.textInput}
                  keyboardType="decimal-pad"
                  placeholder={promoDiscountUnit === 'percent' ? 'เช่น 15' : 'เช่น 10'}
                  value={promoDiscountText}
                  onChangeText={setPromoDiscountText}
                />
                <Text style={styles.fieldLabel}>
                  เมนูที่ร่วมรายการ ({promoTargetMenuIds.length} เมนู) *
                </Text>
                <TouchableOpacity
                  style={styles.promoSelectBtn}
                  onPress={() => {
                    setPromoMenuSearch('');
                    setPromoMenuPickerOpen(true);
                  }}
                >
                  <Text style={styles.promoSelectBtnText} numberOfLines={2}>
                    {promoTargetMenuIds.length === 0
                      ? 'แตะเพื่อเลือกเมนู (ค้นหาได้)'
                      : menuItems
                          .filter((m) => promoTargetMenuIds.includes(m.id))
                          .map((m) => m.name)
                          .join(', ')}
                  </Text>
                  <Text style={{ color: MERCHANT_COLORS.navy, fontWeight: '800' }}>▾</Text>
                </TouchableOpacity>
              </>
            )}

            {(promoType === 'min_spend_discount' || promoType === 'fixed_discount') && (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>ยอดสั่งขั้นต่ำ (บาท)</Text>
                  <TextInput
                    style={styles.textInput}
                    keyboardType="decimal-pad"
                    value={promoMinSpendText}
                    onChangeText={setPromoMinSpendText}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>ส่วนลด (บาท) *</Text>
                  <TextInput
                    style={styles.textInput}
                    keyboardType="decimal-pad"
                    value={promoDiscountText}
                    onChangeText={setPromoDiscountText}
                  />
                </View>
              </View>
            )}

            {promoType === 'percent_discount' && (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>ยอดสั่งขั้นต่ำ (บาท)</Text>
                  <TextInput
                    style={styles.textInput}
                    keyboardType="decimal-pad"
                    value={promoMinSpendText}
                    onChangeText={setPromoMinSpendText}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.fieldLabel}>ส่วนลด (%) *</Text>
                  <TextInput
                    style={styles.textInput}
                    keyboardType="decimal-pad"
                    value={promoDiscountText}
                    onChangeText={setPromoDiscountText}
                  />
                </View>
              </View>
            )}

            {promoType === 'buy_x_get_free' && (
              <>
                <Text style={styles.fieldLabel}>ยอดสั่งขั้นต่ำ (บาท)</Text>
                <TextInput
                  style={styles.textInput}
                  keyboardType="decimal-pad"
                  value={promoMinSpendText}
                  onChangeText={setPromoMinSpendText}
                />
                <Text style={styles.fieldLabel}>รายการของแถมฟรี *</Text>
                <TextInput
                  style={styles.textInput}
                  placeholder="เช่น น้ำเปล่าเย็น 1 ขวด หรือ ไข่ดาว 1 ฟอง"
                  placeholderTextColor={MERCHANT_COLORS.textSubtle}
                  value={promoFreeItem}
                  onChangeText={setPromoFreeItem}
                />
              </>
            )}

            <CompactSelectDropdown
              inlineMode
              label="ระยะเวลาโปรโมชั่น"
              title="เลือกระยะเวลาโปรโมชั่น"
              options={PROMO_DURATION_OPTIONS}
              value={promoDurationDays}
              onSelect={(v) => setPromoDurationDays(String(v))}
            />

            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8 }}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={styles.fieldLabel}>เปิดแสดงให้ลูกค้าเห็นทันที</Text>
              </View>
              <DumriSwitch value={promoIsActive} onValueChange={setPromoIsActive} />
            </View>

            <TouchableOpacity
              style={[styles.toolbarBtn, styles.toolbarAddBtn, { paddingVertical: 14, marginTop: 6 }]}
              onPress={handleSavePromo}
              disabled={savingPromo}
            >
              {savingPromo ? (
                <ActivityIndicator color={MERCHANT_COLORS.navy} />
              ) : (
                <Text style={styles.toolbarAddLabel}>
                  {editingPromo ? '💾 บันทึกการแก้ไขโปรโมชั่น' : '✓ บันทึกและเปิดโปรโมชั่น'}
                </Text>
              )}
            </TouchableOpacity>
          </ScrollView>

          {/* Searchable Menu Picker In-Modal Overlay (avoids nested iOS UIKit Modal deadlock) */}
          {promoMenuPickerOpen ? (
            <View style={[styles.promoPickerOverlay, StyleSheet.absoluteFill, { zIndex: 9999 }]}>
              <Pressable style={StyleSheet.absoluteFill} onPress={() => setPromoMenuPickerOpen(false)} />
              <View style={[styles.promoPickerSheet, { paddingBottom: sheetBottomPad }]}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                  <Text style={{ fontSize: 16, color: MERCHANT_COLORS.navy, ...makeFontStyle('800') }}>
                    เลือกเมนูร่วมโปร ({promoTargetMenuIds.length})
                  </Text>
                  <TouchableOpacity onPress={() => setPromoMenuPickerOpen(false)}>
                    <Text style={{ fontSize: 18, color: MERCHANT_COLORS.textSubtle, ...makeFontStyle('800') }}>✕</Text>
                  </TouchableOpacity>
                </View>
                <TextInput
                  style={[styles.textInput, { marginBottom: 8 }]}
                  placeholder="ค้นหาชื่อเมนู..."
                  placeholderTextColor={MERCHANT_COLORS.textSubtle}
                  value={promoMenuSearch}
                  onChangeText={setPromoMenuSearch}
                />
                <ScrollView style={{ maxHeight: 320 }}>
                  {filteredPromoPickerItems.map((it) => {
                    const selected = promoTargetMenuIds.includes(it.id);
                    return (
                      <TouchableOpacity
                        key={it.id}
                        style={[styles.promoPickerRow, selected && styles.promoPickerRowActive]}
                        onPress={() => {
                          setPromoTargetMenuIds((prev) =>
                            prev.includes(it.id) ? prev.filter((id) => id !== it.id) : [...prev, it.id]
                          );
                        }}
                      >
                        <Text style={{ flex: 1, color: MERCHANT_COLORS.textPrimary, fontSize: 14, ...makeFontStyle('700') }}>
                          {it.name}
                        </Text>
                        <Text style={{ color: MERCHANT_COLORS.textSecondary, fontSize: 13, marginRight: 10 }}>
                          ฿{it.price}
                        </Text>
                        <Text style={{ color: selected ? '#047857' : '#94A3B8', fontSize: 16, ...makeFontStyle('900') }}>
                          {selected ? '☑' : '☐'}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <TouchableOpacity
                  style={[styles.toolbarBtn, styles.toolbarAddBtn, { marginTop: 10, paddingVertical: 12 }]}
                  onPress={() => setPromoMenuPickerOpen(false)}
                >
                  <Text style={styles.toolbarAddLabel}>ตกลง ({promoTargetMenuIds.length} เมนู)</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  topHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? 38 : 10,
    paddingBottom: 10,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  topHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  backBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 22,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  headerTitle: {
    fontSize: 19,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  searchBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: MERCHANT_COLORS.goldTint,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
    borderRadius: MERCHANT_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
  },
  searchClear: {
    fontSize: 14,
    color: MERCHANT_COLORS.textMuted,
    paddingHorizontal: 6,
  },
  tabsBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 12,
    position: 'relative',
  },
  tabLabel: {
    fontSize: 14,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('700'),
  },
  tabLabelActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  tabUnderline: {
    position: 'absolute',
    bottom: 0,
    left: '14%',
    right: '14%',
    height: 3,
    backgroundColor: MERCHANT_COLORS.goldDeep,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  filterBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: MERCHANT_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.canvas,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  filterChipActive: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  filterChipText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  filterChipTextActive: {
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  reorderBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: MERCHANT_COLORS.navy,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  reorderBannerText: {
    fontSize: 12,
    color: '#FFFFFF',
    ...makeFontStyle('600'),
  },
  reorderDoneBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  reorderDoneText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  scrollView: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  scrollContent: {
    paddingBottom: 28,
  },
  categoryBlock: {
    backgroundColor: MERCHANT_COLORS.surface,
    marginBottom: 8,
  },
  categoryHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  categoryTitle: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  categoryCountText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('600'),
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
    gap: 10,
  },
  menuRowMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  menuThumb: {
    width: 56,
    height: 56,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  menuThumbEmpty: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  menuMiddle: {
    flex: 1,
    gap: 3,
  },
  menuItemName: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  menuItemPrice: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  stockInlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 2,
  },
  stockInlineText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    ...makeFontStyle('600'),
  },
  stockInlineTextCritical: {
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('800'),
  },
  quickStockControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  quickStockBtn: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.borderStrong,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickStockBtnText: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  reorderArrows: {
    flexDirection: 'row',
    gap: 6,
  },
  arrowBtn: {
    width: 30,
    height: 30,
    borderRadius: 6,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowText: {
    fontSize: 11,
    color: MERCHANT_COLORS.navy,
  },
  stickyToolbar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  toolbarBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    backgroundColor: MERCHANT_COLORS.surface,
    gap: 3,
  },
  toolbarBtnActive: {
    backgroundColor: MERCHANT_COLORS.goldSoft,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  toolbarIcon: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
  },
  toolbarLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  toolbarAddBtn: {
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
  },
  toolbarAddIcon: {
    fontSize: 16,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('900'),
  },
  toolbarAddLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 64,
    paddingHorizontal: 28,
  },
  emptyTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  emptySub: {
    fontSize: 13,
    color: MERCHANT_COLORS.textMuted,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  // Options Tab
  templateStrip: {
    backgroundColor: MERCHANT_COLORS.surface,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  optionGroupCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    marginHorizontal: 12,
    marginBottom: 10,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 14,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  optionGroupTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  optionGroupTitle: {
    fontSize: 15,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  optionCardEditBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.pill,
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  optionCardEditBadgeText: {
    fontSize: 11,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  reqBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: MERCHANT_RADIUS.pill,
  },
  reqBadgeOn: {
    backgroundColor: MERCHANT_COLORS.goldSoft,
  },
  reqBadgeOff: {
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  reqBadgeText: {
    fontSize: 11,
    ...makeFontStyle('700'),
  },
  reqBadgeTextOn: {
    color: MERCHANT_COLORS.navy,
  },
  reqBadgeTextOff: {
    color: MERCHANT_COLORS.textMuted,
  },
  optionPillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  optionMiniPill: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
  },
  optionMiniText: {
    fontSize: 12,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('600'),
  },
  // Modals
  modalSafe: {
    flex: 1,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  modalTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  modalTopTitle: {
    fontSize: 17,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  modalScroll: {
    flex: 1,
  },
  modalScrollContent: {
    padding: 16,
    paddingBottom: 30,
  },
  fieldLabel: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 6,
    marginTop: 8,
    ...makeFontStyle('700'),
  },
  textInput: {
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    backgroundColor: MERCHANT_COLORS.surface,
    marginBottom: 10,
  },
  photoCardBox: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 12,
    marginBottom: 12,
  },
  photoPreviewLarge: {
    width: 88,
    height: 88,
    borderRadius: MERCHANT_RADIUS.md,
    backgroundColor: MERCHANT_COLORS.canvas,
  },
  photoPlaceholderBox: {
    width: 88,
    height: 88,
    borderRadius: MERCHANT_RADIUS.md,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  photoPlaceholderText: {
    fontSize: 11,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('700'),
  },
  photoCardTitle: {
    fontSize: 13.5,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  photoCardSub: {
    fontSize: 11.5,
    color: MERCHANT_COLORS.textMuted,
    lineHeight: 16,
  },
  photoActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  photoActionBtnPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: MERCHANT_COLORS.gold,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  photoActionBtnPrimaryText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  photoActionBtnSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: MERCHANT_COLORS.navy,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  photoActionBtnSecondaryText: {
    fontSize: 12,
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  removePhotoLink: {
    fontSize: 12,
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('700'),
  },
  catLabelHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  quickCatAddBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
    marginBottom: 4,
  },
  stockBox: {
    marginTop: 8,
    marginBottom: 12,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 14,
  },
  stockBoxTitle: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  stockBoxSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 3,
    lineHeight: 17,
  },
  stockModeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  stockModeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    backgroundColor: MERCHANT_COLORS.surface,
    alignItems: 'center',
  },
  stockModeBtnActive: {
    backgroundColor: MERCHANT_COLORS.navy,
    borderColor: MERCHANT_COLORS.navy,
  },
  stockModeBtnText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  stockModeBtnTextActive: {
    color: MERCHANT_COLORS.gold,
    ...makeFontStyle('800'),
  },
  stockInputArea: {
    marginTop: 12,
  },
  stockInputLabel: {
    fontSize: 12,
    color: MERCHANT_COLORS.textPrimary,
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  stockHintNote: {
    fontSize: 11,
    color: MERCHANT_COLORS.textMuted,
    lineHeight: 16,
  },
  optionAttachHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 4,
  },
  addGroupInlineLink: {
    fontSize: 12,
    color: MERCHANT_COLORS.goldDark,
    ...makeFontStyle('800'),
  },
  attachRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    backgroundColor: MERCHANT_COLORS.surface,
    marginBottom: 8,
  },
  attachRowSelected: {
    borderColor: MERCHANT_COLORS.goldDeep,
    backgroundColor: MERCHANT_COLORS.goldTint,
  },
  checkBox: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: MERCHANT_COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBoxSelected: {
    backgroundColor: MERCHANT_COLORS.gold,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  checkTick: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('900'),
  },
  attachTitle: {
    fontSize: 13,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  attachSub: {
    fontSize: 11,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  modalBottomBar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: Platform.OS === 'ios' ? 28 : 14,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  deleteBtn: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.redBorder,
    backgroundColor: MERCHANT_COLORS.redBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteBtnText: {
    fontSize: 13,
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('800'),
  },
  cancelModalBtn: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelModalText: {
    fontSize: 14,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  saveModalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: MERCHANT_RADIUS.sm,
    backgroundColor: MERCHANT_COLORS.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveModalText: {
    fontSize: 14,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
    marginBottom: 8,
  },
  switchTitle: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  switchSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  optionEditRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  optionEditMainTouch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginRight: 10,
    gap: 8,
  },
  optionEditName: {
    flex: 1,
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('600'),
  },
  optionEditPrice: {
    fontSize: 13,
    color: MERCHANT_COLORS.emerald,
    ...makeFontStyle('700'),
  },
  optionRowEditBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
  },
  optionRowEditBtnText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  optionInlineEditBox: {
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldDeep,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 10,
    marginVertical: 6,
    gap: 8,
  },
  optionInlineActionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  optionInlineCancelBtn: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.borderStrong,
    backgroundColor: MERCHANT_COLORS.surface,
  },
  optionInlineCancelText: {
    fontSize: 13,
    color: MERCHANT_COLORS.textSecondary,
    ...makeFontStyle('700'),
  },
  addOptionRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    alignItems: 'center',
  },
  addOptMiniBtn: {
    backgroundColor: MERCHANT_COLORS.gold,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: MERCHANT_RADIUS.sm,
  },
  addOptMiniText: {
    fontSize: 13,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('800'),
  },
  sheetBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    backgroundColor: MERCHANT_COLORS.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 18,
    paddingBottom: Platform.OS === 'ios' ? 32 : 20,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 16,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  sheetClose: {
    fontSize: 16,
    color: MERCHANT_COLORS.textMuted,
    padding: 4,
  },
  catManageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: MERCHANT_COLORS.divider,
  },
  catManageName: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('700'),
  },
  catManageCount: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
  },
  catRenameBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.border,
  },
  catRenameText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: MERCHANT_COLORS.borderStrong,
    alignSelf: 'center',
    marginBottom: 12,
  },
  sheetSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 2,
  },
  sheetCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCategoryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  emptyCatBox: {
    backgroundColor: MERCHANT_COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.divider,
    borderRadius: MERCHANT_RADIUS.md,
    padding: 14,
    marginBottom: 6,
  },
  emptyCatTitle: {
    fontSize: 14,
    color: MERCHANT_COLORS.textPrimary,
    ...makeFontStyle('800'),
  },
  emptyCatSub: {
    fontSize: 12,
    color: MERCHANT_COLORS.textMuted,
    marginTop: 3,
    lineHeight: 17,
  },
  quickSuggestWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  quickSuggestBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.pill,
    backgroundColor: MERCHANT_COLORS.goldTint,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.goldDeep,
  },
  quickSuggestText: {
    fontSize: 12,
    color: MERCHANT_COLORS.navy,
    ...makeFontStyle('700'),
  },
  catDeleteBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: MERCHANT_RADIUS.sm,
    borderWidth: 1,
    borderColor: MERCHANT_COLORS.redBorder,
    backgroundColor: MERCHANT_COLORS.redBg,
  },
  catDeleteText: {
    fontSize: 12,
    color: MERCHANT_COLORS.red,
    ...makeFontStyle('700'),
  },
  renameBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: MERCHANT_COLORS.divider,
  },
  promoInfoBanner: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 12,
    padding: 12,
    gap: 2,
  },
  promoInfoTitle: {
    color: '#854D0E',
    fontSize: 13.5,
    ...makeFontStyle('800'),
  },
  promoInfoSub: {
    color: '#713F12',
    fontSize: 11.5,
    lineHeight: 16,
  },
  promoKpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  promoKpiCard: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
    gap: 2,
  },
  promoKpiNum: {
    fontSize: 19,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  promoKpiLabel: {
    fontSize: 11,
    color: '#64748B',
    ...makeFontStyle('700'),
  },
  promoEmptyCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    padding: 28,
    alignItems: 'center',
    gap: 6,
  },
  promoEmptyTitle: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  promoEmptySub: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
  },
  promoCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    padding: 14,
    gap: 8,
  },
  promoCardTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  promoTypeBadge: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  promoTypeBadgeText: {
    color: '#047857',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  promoExpiredBadge: {
    backgroundColor: '#FEE2E2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  promoExpiredBadgeText: {
    color: '#DC2626',
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  promoCardTitle: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  promoCardRule: {
    fontSize: 13,
    color: '#047857',
    ...makeFontStyle('700'),
  },
  promoCardDesc: {
    fontSize: 12,
    color: '#475569',
  },
  promoCardDate: {
    fontSize: 11.5,
    color: '#64748B',
  },
  promoStatsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  promoStatText: {
    fontSize: 12,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  promoStatDot: {
    color: '#94A3B8',
  },
  promoCardActions: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 4,
  },
  promoEditBtn: {
    flex: 1,
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 9,
    paddingVertical: 8,
    alignItems: 'center',
  },
  promoEditBtnText: {
    color: '#0F172A',
    fontSize: 12.5,
    ...makeFontStyle('800'),
  },
  promoDelBtn: {
    flex: 1,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 9,
    paddingVertical: 8,
    alignItems: 'center',
  },
  promoDelBtnText: {
    color: '#DC2626',
    fontSize: 12.5,
    ...makeFontStyle('800'),
  },
  promoTypeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  promoTypeCell: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    padding: 10,
    gap: 2,
  },
  promoTypeCellActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#EAB308',
  },
  promoTypeCellTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  promoTypeCellTitleActive: {
    color: '#854D0E',
  },
  promoTypeCellSub: {
    fontSize: 11.5,
    color: '#64748B',
  },
  promoSelectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    gap: 8,
  },
  promoSelectBtnText: {
    flex: 1,
    fontSize: 13.5,
    color: '#0F172A',
  },
  promoPickerOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15,23,42,0.45)',
    justifyContent: 'flex-end',
  },
  promoPickerSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
  },
  promoPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  promoPickerRowActive: {
    backgroundColor: '#ECFDF5',
  },
});
