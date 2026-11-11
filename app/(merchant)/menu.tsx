import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Platform,
  ActivityIndicator,
  Alert,
  Modal,
  TextInput,
  Image,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useAuth } from '../../src/context/AuthContext';
import { DumriSwitch } from '../../src/components/DumriSwitch';
import { MenuService } from '../../src/services/menuService';
import type { MenuItem, MenuItemOption, StoreOptionGroup } from '../../src/types/database.types';

// Preset sample images for quick selection
const PRESET_IMAGES = [
  { label: 'ข้าวมันไก่ต้ม', url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400' },
  { label: 'ข้าวมันไก่ทอด', url: 'https://images.unsplash.com/photo-1541544741938-0af808871cc0?q=80&w=400' },
  { label: 'ไก่ผสม', url: 'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=400' },
  { label: 'ต้มยำ', url: 'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=400' },
  { label: 'ชาไทย', url: 'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=400' },
];

// Presets for creating option groups easily
const PRESET_GROUP_TEMPLATES = [
  {
    name: 'ท็อปปิ้ง / เนื้อสัตว์เสริม',
    is_required: false,
    options: [
      { name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
      { name: 'เพิ่มข้าวมัน', extra_price: 15 },
      { name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
      { name: 'เพิ่มตับไก่', extra_price: 15 },
    ],
  },
  {
    name: 'ระดับความหวาน',
    is_required: true,
    options: [
      { name: 'หวานปกติ (100%)', extra_price: 0 },
      { name: 'หวานน้อย (50%)', extra_price: 0 },
      { name: 'ไม่หวานเลย (0%)', extra_price: 0 },
    ],
  },
  {
    name: 'ระดับความเผ็ด',
    is_required: false,
    options: [
      { name: 'เผ็ดมาก (พริก 5 เม็ด)', extra_price: 0 },
      { name: 'เผ็ดปกติ', extra_price: 0 },
      { name: 'เผ็ดน้อย', extra_price: 0 },
      { name: 'ไม่เผ็ดเลย', extra_price: 0 },
    ],
  },
  {
    name: 'ประเภทไข่ / เครื่องเคียง',
    is_required: false,
    options: [
      { name: 'ไข่ดาวไม่สุก', extra_price: 10 },
      { name: 'ไข่ดาวสุก', extra_price: 10 },
      { name: 'ไข่เจียว', extra_price: 15 },
      { name: 'ไข่ต้มยางมะตูม', extra_price: 15 },
    ],
  },
];

export default function MerchantMenuScreen() {
  const { profile } = useAuth();
  const merchantId = profile?.id || 2;

  const [items, setItems] = useState<MenuItem[]>([]);
  const [optionGroups, setOptionGroups] = useState<StoreOptionGroup[]>([]);
  const [loading, setLoading] = useState(true);

  // ----------------------------------------------------
  // Menu Item Modal State
  // ----------------------------------------------------
  const [menuModalVisible, setMenuModalVisible] = useState(false);
  const [menuModalMode, setMenuModalMode] = useState<'add' | 'edit'>('add');
  const [editingItemId, setEditingItemId] = useState<number | null>(null);

  const [formName, setFormName] = useState('');
  const [formPrice, setFormPrice] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formImageUrl, setFormImageUrl] = useState('');
  const [selectedGroupIds, setSelectedGroupIds] = useState<number[]>([]);
  const [savingMenu, setSavingMenu] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);

  // ----------------------------------------------------
  // Store Option Groups List Modal State
  // ----------------------------------------------------
  const [groupsModalVisible, setGroupsModalVisible] = useState(false);

  // ----------------------------------------------------
  // Single Option Group Editor Modal State
  // ----------------------------------------------------
  const [groupEditorVisible, setGroupEditorVisible] = useState(false);
  const [editingGroupId, setEditingGroupId] = useState<number | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupRequired, setGroupRequired] = useState(false);
  const [groupMaxSelect, setGroupMaxSelect] = useState<number>(10);
  const [groupOptions, setGroupOptions] = useState<MenuItemOption[]>([]);
  const [savingGroup, setSavingGroup] = useState(false);

  useEffect(() => {
    loadAllData();

    const unsubMenu = MenuService.subscribe((updatedItems) => {
      setItems(updatedItems);
    });

    const unsubGroups = MenuService.subscribeOptionGroups((updatedGroups) => {
      setOptionGroups(updatedGroups);
    });

    return () => {
      unsubMenu();
      unsubGroups();
    };
  }, [merchantId]);

  const loadAllData = async () => {
    try {
      setLoading(true);
      const [menuData, groupsData] = await Promise.all([
        MenuService.getMenuItems(merchantId),
        MenuService.getOptionGroups(merchantId),
      ]);
      setItems(menuData);
      setOptionGroups(groupsData);
    } catch {
      // Handled by service
    } finally {
      setLoading(false);
    }
  };

  const handleToggleAvailability = async (itemId: number, currentStatus: boolean) => {
    const nextStatus = !currentStatus;
    setItems((prev) =>
      prev.map((it) => (it.id === itemId ? { ...it, is_available: nextStatus } : it))
    );
    await MenuService.toggleAvailability(itemId, nextStatus, merchantId);
  };

  // ----------------------------------------------------
  // Menu Item Actions
  // ----------------------------------------------------
  const openAddMenuModal = () => {
    setMenuModalMode('add');
    setEditingItemId(null);
    setFormName('');
    setFormPrice('');
    setFormDesc('');
    setFormImageUrl('');
    // Default to first option group if available
    setSelectedGroupIds(optionGroups.length > 0 ? [optionGroups[0].id] : []);
    setMenuModalVisible(true);
  };

  const openEditMenuModal = (item: MenuItem) => {
    setMenuModalMode('edit');
    setEditingItemId(item.id);
    setFormName(item.name);
    setFormPrice(String(item.price));
    setFormDesc(item.description || '');
    setFormImageUrl(item.image_url || '');

    // Restore selected group ids or match from existing groups
    if (item.option_group_ids && item.option_group_ids.length > 0) {
      setSelectedGroupIds(item.option_group_ids);
    } else if (item.options && item.options.length > 0) {
      // Find matching groups by option names
      const matchedGroupIds: number[] = [];
      optionGroups.forEach((g) => {
        const hasOverlap = g.options.some((gOpt) =>
          item.options?.some((iOpt) => iOpt.name === gOpt.name)
        );
        if (hasOverlap) matchedGroupIds.push(g.id);
      });
      setSelectedGroupIds(matchedGroupIds.length > 0 ? matchedGroupIds : [1]);
    } else {
      setSelectedGroupIds([]);
    }

    setMenuModalVisible(true);
  };

  const toggleSelectGroup = (groupId: number) => {
    if (selectedGroupIds.includes(groupId)) {
      setSelectedGroupIds(selectedGroupIds.filter((id) => id !== groupId));
    } else {
      setSelectedGroupIds([...selectedGroupIds, groupId]);
    }
  };

  const handlePickImage = async () => {
    try {
      if (Platform.OS !== 'web') {
        const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert('แจ้งเตือน', 'กรุณาอนุญาตการเข้าถึงรูปภาพเพื่อเลือกรูปเมนูอาหาร');
          return;
        }
      }

      setUploadingImage(true);
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [4, 3],
        quality: 0.8,
      });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        const pickedUri = result.assets[0].uri;
        const uploadedUrl = await MenuService.uploadMenuImage(pickedUri, merchantId);
        setFormImageUrl(uploadedUrl);
      }
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSaveMenu = async () => {
    if (!formName.trim() || !formPrice.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณากรอกชื่อเมนูอาหารและราคา');
      return;
    }

    const priceNum = parseFloat(formPrice);
    if (isNaN(priceNum) || priceNum <= 0) {
      Alert.alert('ราคาไม่ถูกต้อง', 'กรุณาระบุราคาเป็นตัวเลขมากกว่า 0');
      return;
    }

    try {
      setSavingMenu(true);

      await MenuService.saveMenuItem(
        {
          id: menuModalMode === 'edit' && editingItemId ? editingItemId : undefined,
          name: formName.trim(),
          price: priceNum,
          description: formDesc.trim() || null,
          image_url: formImageUrl.trim() || null,
          option_group_ids: selectedGroupIds,
        },
        merchantId
      );

      setMenuModalVisible(false);
      Alert.alert(
        'สำเร็จ',
        menuModalMode === 'edit' ? 'แก้ไขรายการอาหารเรียบร้อยแล้ว' : 'เพิ่มเมนูอาหารใหม่สำเร็จ'
      );
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกได้');
    } finally {
      setSavingMenu(false);
    }
  };

  const handleDeleteMenu = () => {
    if (!editingItemId) return;

    const executeDelete = async () => {
      try {
        setSavingMenu(true);
        await MenuService.deleteMenuItem(editingItemId, merchantId);
        setMenuModalVisible(false);
        Alert.alert('ลบเรียบร้อย', 'ลบรายการอาหารออกจากเมนูแล้ว');
      } catch (err: any) {
        Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบรายการได้');
      } finally {
        setSavingMenu(false);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm('คุณแน่ใจหรือไม่ว่าต้องการลบรายการเมนูนี้?')) {
        executeDelete();
      }
    } else {
      Alert.alert('ยืนยันการลบ', 'คุณต้องการลบรายการอาหารนี้ใช่หรือไม่?', [
        { text: 'ยกเลิก', style: 'cancel' },
        { text: 'ลบรายการ', style: 'destructive', onPress: executeDelete },
      ]);
    }
  };

  // ----------------------------------------------------
  // Store Option Group Actions
  // ----------------------------------------------------
  const openCreateGroupModal = () => {
    setEditingGroupId(null);
    setGroupName('');
    setGroupRequired(false);
    setGroupMaxSelect(10);
    setGroupOptions([
      { id: Date.now(), name: '', extra_price: 15 },
      { id: Date.now() + 1, name: '', extra_price: 20 },
    ]);
    setGroupEditorVisible(true);
  };

  const openEditGroupModal = (group: StoreOptionGroup) => {
    setEditingGroupId(group.id);
    setGroupName(group.name);
    setGroupRequired(group.is_required);
    setGroupMaxSelect(group.max_select);
    setGroupOptions(group.options ? [...group.options] : []);
    setGroupEditorVisible(true);
  };

  const applyTemplateToGroup = (tmpl: typeof PRESET_GROUP_TEMPLATES[0]) => {
    setGroupName(tmpl.name);
    setGroupRequired(tmpl.is_required);
    setGroupOptions(
      tmpl.options.map((opt, idx) => ({
        id: Date.now() + idx,
        name: opt.name,
        extra_price: opt.extra_price,
      }))
    );
  };

  const handleAddGroupOptionRow = () => {
    setGroupOptions([
      ...groupOptions,
      { id: Date.now(), name: '', extra_price: 15 },
    ]);
  };

  const handleUpdateGroupOptionName = (index: number, text: string) => {
    const updated = [...groupOptions];
    updated[index].name = text;
    setGroupOptions(updated);
  };

  const handleUpdateGroupOptionPrice = (index: number, text: string) => {
    const updated = [...groupOptions];
    const num = parseFloat(text.replace(/[^0-9.]/g, '')) || 0;
    updated[index].extra_price = num;
    setGroupOptions(updated);
  };

  const handleRemoveGroupOption = (index: number) => {
    setGroupOptions(groupOptions.filter((_, i) => i !== index));
  };

  const handleSaveGroup = async () => {
    if (!groupName.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณาระบุชื่อกลุ่มตัวเลือก');
      return;
    }

    const validOptions = groupOptions
      .map((opt, idx) => ({
        id: opt.id || Date.now() + idx,
        name: opt.name.trim(),
        extra_price: Number(opt.extra_price) || 0,
      }))
      .filter((opt) => opt.name.length > 0);

    if (validOptions.length === 0) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณาเพิ่มตัวเลือกในกลุ่มอย่างน้อย 1 รายการ');
      return;
    }

    try {
      setSavingGroup(true);
      const saved = await MenuService.saveOptionGroup(
        {
          id: editingGroupId || undefined,
          name: groupName.trim(),
          is_required: groupRequired,
          min_select: groupRequired ? 1 : 0,
          max_select: groupMaxSelect,
          options: validOptions,
        },
        merchantId
      );

      // Automatically select this group if we're inside the menu modal
      if (menuModalVisible && !selectedGroupIds.includes(saved.id)) {
        setSelectedGroupIds((prev) => [...prev, saved.id]);
      }

      setGroupEditorVisible(false);
      Alert.alert(
        'สำเร็จ',
        editingGroupId ? 'แก้ไขกลุ่มตัวเลือกเรียบร้อยแล้ว' : 'สร้างกลุ่มตัวเลือกใหม่สำเร็จ'
      );
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกได้');
    } finally {
      setSavingGroup(false);
    }
  };

  const handleDeleteGroup = (groupId: number) => {
    const executeDelete = async () => {
      try {
        await MenuService.deleteOptionGroup(groupId, merchantId);
        setSelectedGroupIds((prev) => prev.filter((id) => id !== groupId));
        Alert.alert('ลบเรียบร้อย', 'ลบกลุ่มตัวเลือกออกจากร้านแล้ว');
      } catch (err: any) {
        Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบได้');
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm('คุณแน่ใจหรือไม่ว่าต้องการลบกลุ่มตัวเลือกนี้?')) {
        executeDelete();
      }
    } else {
      Alert.alert('ยืนยันการลบ', 'คุณต้องการลบกลุ่มตัวเลือกนี้ใช่หรือไม่?', [
        { text: 'ยกเลิก', style: 'cancel' },
        { text: 'ลบกลุ่มตัวเลือก', style: 'destructive', onPress: executeDelete },
      ]);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Top Header with Side-by-Side Action Buttons */}
      <View style={styles.header}>
        <View style={styles.headerTitleBox}>
          <Text style={styles.headerTitle}>จัดการรายการเมนูอาหาร</Text>
          <Text style={styles.headerSubtitle}>
            ทั้งหมด {items.length} รายการ • {optionGroups.length} กลุ่มตัวเลือกเสริม
          </Text>
        </View>

        {/* Side-by-Side: [+ ตัวเลือกเพิ่มเติม] and [+ เพิ่มเมนู] */}
        <View style={styles.headerActionsRow}>
          <TouchableOpacity
            style={styles.optionGroupsBtn}
            onPress={() => setGroupsModalVisible(true)}
            accessibilityLabel="จัดการกลุ่มตัวเลือกเพิ่มเติม"
          >
            <Text style={styles.optionGroupsBtnText}>⚙️ ตัวเลือกเสริม ({optionGroups.length})</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.addMenuBtn}
            onPress={openAddMenuModal}
            accessibilityLabel="เพิ่มเมนูอาหารใหม่"
          >
            <Text style={styles.addMenuBtnText}>+ เพิ่มเมนู</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Menu List */}
      {loading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#FACC15" />
          <Text style={styles.loadingText}>กำลังโหลดเมนู...</Text>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={{ fontSize: 44, marginBottom: 12 }}>📜</Text>
          <Text style={styles.emptyTitle}>ยังไม่มีรายการอาหารในร้าน</Text>
          <Text style={styles.emptySubtitle}>
            กดปุ่ม "+ เพิ่มเมนู" ด้านบนเพื่อเริ่มเพิ่มอาหารจานเด็ดของร้าน
          </Text>
        </View>
      ) : (
        <ScrollView style={styles.container} contentContainerStyle={styles.content}>
          {items.map((it) => (
            <View key={it.id} style={styles.menuCard}>
              {/* Menu Item Thumbnail */}
              <View style={styles.imageWrapper}>
                {it.image_url ? (
                  <Image source={{ uri: it.image_url }} style={styles.itemImage} />
                ) : (
                  <View style={styles.itemImagePlaceholder}>
                    <Text style={{ fontSize: 26 }}>🍲</Text>
                  </View>
                )}
              </View>

              {/* Menu Info */}
              <View style={styles.itemInfo}>
                <Text style={styles.itemName} numberOfLines={1}>
                  {it.name}
                </Text>
                {it.description ? (
                  <Text style={styles.itemDesc} numberOfLines={2}>
                    {it.description}
                  </Text>
                ) : null}
                <Text style={styles.itemPrice}>{it.price} บาท</Text>

                {/* Options Chips Preview */}
                {it.options && it.options.length > 0 && (
                  <View style={styles.optionsPreviewBox}>
                    <Text style={styles.optionsPreviewTitle}>
                      ตัวเลือกเสริม ({it.options.length}):
                    </Text>
                    <View style={styles.optionsChipsRow}>
                      {it.options.slice(0, 3).map((opt, idx) => (
                        <View key={idx} style={styles.optionChip}>
                          <Text style={styles.optionChipText}>
                            +{opt.name} ฿{opt.extra_price}
                          </Text>
                        </View>
                      ))}
                      {it.options.length > 3 && (
                        <View style={styles.optionChipMore}>
                          <Text style={styles.optionChipMoreText}>
                            +{it.options.length - 3} อีก
                          </Text>
                        </View>
                      )}
                    </View>
                  </View>
                )}
              </View>

              {/* Switch and Edit Button */}
              <View style={styles.actionCol}>
                <View style={styles.switchBox}>
                  <Text
                    style={[
                      styles.availText,
                      { color: it.is_available ? '#22C55E' : '#EF4444' },
                    ]}
                  >
                    {it.is_available ? 'พร้อมขาย' : 'หมด'}
                  </Text>
                  <DumriSwitch
                    value={it.is_available}
                    onValueChange={() => handleToggleAvailability(it.id, it.is_available)}
                  />
                </View>

                <TouchableOpacity
                  style={styles.editBtn}
                  onPress={() => openEditMenuModal(it)}
                  accessibilityLabel={`แก้ไขเมนู ${it.name}`}
                >
                  <Text style={styles.editBtnText}>✏️ แก้ไข</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      {/* ==================================================== */}
      {/* 1. Modal: Manage Store Option Groups (เหมือน Grab / LINE MAN) */}
      {/* ==================================================== */}
      <Modal
        visible={groupsModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setGroupsModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxHeight: '92%' }]}>
            <View style={styles.modalHeader}>
              <View>
                <Text style={styles.modalTitle}>⚙️ จัดการกลุ่มตัวเลือกเพิ่มเติม</Text>
                <Text style={styles.modalSubtitle}>
                  สร้างชุดตัวเลือกไว้ล่วงหน้า แล้วนำไปเลือกผูกกับแต่ละเมนูได้ง่ายๆ
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setGroupsModalVisible(false)}
                style={styles.closeIconBtn}
              >
                <Text style={styles.closeIconText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalScrollContent}>
              {/* Button to Create New Option Group */}
              <TouchableOpacity
                style={styles.createGroupTopBtn}
                onPress={openCreateGroupModal}
              >
                <Text style={styles.createGroupTopBtnText}>+ สร้างกลุ่มตัวเลือกใหม่</Text>
              </TouchableOpacity>

              {optionGroups.length === 0 ? (
                <View style={styles.emptyGroupsBox}>
                  <Text style={{ fontSize: 36, marginBottom: 8 }}>🗂️</Text>
                  <Text style={styles.emptyGroupsTitle}>ยังไม่มีกลุ่มตัวเลือกในร้าน</Text>
                  <Text style={styles.emptyGroupsDesc}>
                    กดปุ่ม "+ สร้างกลุ่มตัวเลือกใหม่" เพื่อสร้างชุดตัวเลือก (เช่น ท็อปปิ้ง, ระดับความหวาน, ระดับความเผ็ด)
                  </Text>
                </View>
              ) : (
                optionGroups.map((group) => (
                  <View key={group.id} style={styles.groupCard}>
                    <View style={styles.groupCardHeader}>
                      <View style={{ flex: 1, marginRight: 8 }}>
                        <Text style={styles.groupCardTitle}>{group.name}</Text>
                        <Text style={styles.groupCardSubtitle}>
                          {group.is_required ? 'บังคับเลือก 1 อย่าง' : 'เลือกได้หลายอย่าง (ไม่บังคับ)'} • {group.options.length} รายการ
                        </Text>
                      </View>
                      <View style={styles.groupCardActions}>
                        <TouchableOpacity
                          style={styles.groupEditBtn}
                          onPress={() => openEditGroupModal(group)}
                        >
                          <Text style={styles.groupEditBtnText}>✏️ แก้ไข</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.groupDeleteBtn}
                          onPress={() => handleDeleteGroup(group.id)}
                        >
                          <Text style={styles.groupDeleteBtnText}>🗑️</Text>
                        </TouchableOpacity>
                      </View>
                    </View>

                    {/* Preview of options in this group */}
                    <View style={styles.groupOptionsPreviewList}>
                      {group.options.map((opt, idx) => (
                        <View key={idx} style={styles.groupOptionPill}>
                          <Text style={styles.groupOptionPillText}>
                            {opt.name}
                          </Text>
                          <Text style={styles.groupOptionPillPrice}>
                            {opt.extra_price > 0 ? `+฿${opt.extra_price}` : 'ฟรี'}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </View>
                ))
              )}
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.closeFullBtn}
                onPress={() => setGroupsModalVisible(false)}
              >
                <Text style={styles.closeFullBtnText}>ปิดหน้าต่าง</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ==================================================== */}
      {/* 2. Modal: Create / Edit Single Option Group */}
      {/* ==================================================== */}
      <Modal
        visible={groupEditorVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setGroupEditorVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBox, { maxHeight: '92%' }]}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingGroupId ? '✏️ แก้ไขกลุ่มตัวเลือก' : '✨ สร้างกลุ่มตัวเลือกใหม่'}
              </Text>
              <TouchableOpacity
                onPress={() => setGroupEditorVisible(false)}
                style={styles.closeIconBtn}
              >
                <Text style={styles.closeIconText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalScroll} contentContainerStyle={styles.modalScrollContent}>
              {/* Quick Template Buttons */}
              <Text style={styles.presetLabel}>เลือกเทมเพลตสำเร็จรูปด่วน:</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
                {PRESET_GROUP_TEMPLATES.map((tmpl, idx) => (
                  <TouchableOpacity
                    key={idx}
                    style={styles.templatePill}
                    onPress={() => applyTemplateToGroup(tmpl)}
                  >
                    <Text style={styles.templatePillText}>+ {tmpl.name}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {/* Group Name */}
              <Text style={styles.fieldLabel}>ชื่อกลุ่มตัวเลือก *</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="เช่น ท็อปปิ้งข้าวมันไก่, ระดับความหวาน, ขนาดจาน"
                placeholderTextColor="#71717A"
                value={groupName}
                onChangeText={setGroupName}
              />

              {/* Selection Rule Switch */}
              <View style={styles.ruleSwitchRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.ruleSwitchTitle}>บังคับให้ลูกค้าเลือก (Required)</Text>
                  <Text style={styles.ruleSwitchSub}>
                    {groupRequired
                      ? 'ลูกค้าจำเป็นต้องเลือก 1 รายการก่อนใส่ตะกร้า'
                      : 'ลูกค้าเลือกหรือไม่เลือกก็ได้ (สามารถเลือกหลายอย่างได้)'}
                  </Text>
                </View>
                <DumriSwitch
                  value={groupRequired}
                  onValueChange={(val) => {
                    setGroupRequired(val);
                    if (val) setGroupMaxSelect(1);
                    else setGroupMaxSelect(10);
                  }}
                />
              </View>

              {/* Options list inside group */}
              <View style={styles.optionsHeaderRow}>
                <Text style={styles.optionsSectionTitle}>
                  รายการตัวเลือกในกลุ่มนี้ ({groupOptions.length})
                </Text>
                <TouchableOpacity
                  style={styles.addOptionSmallBtn}
                  onPress={handleAddGroupOptionRow}
                >
                  <Text style={styles.addOptionSmallBtnText}>+ เพิ่มแถว</Text>
                </TouchableOpacity>
              </View>

              <View style={styles.optionsListContainer}>
                {groupOptions.map((opt, idx) => (
                  <View key={idx} style={styles.optionEditRow}>
                    <TextInput
                      style={[styles.modalInput, styles.optionNameInput]}
                      placeholder="ชื่อตัวเลือก เช่น พิเศษเนื้อไก่"
                      placeholderTextColor="#71717A"
                      value={opt.name}
                      onChangeText={(txt) => handleUpdateGroupOptionName(idx, txt)}
                    />
                    <View style={styles.optionPriceWrapper}>
                      <Text style={styles.optionPricePrefix}>+฿</Text>
                      <TextInput
                        style={[styles.modalInput, styles.optionPriceInput]}
                        placeholder="0"
                        placeholderTextColor="#71717A"
                        keyboardType="numeric"
                        value={String(opt.extra_price)}
                        onChangeText={(txt) => handleUpdateGroupOptionPrice(idx, txt)}
                      />
                    </View>
                    <TouchableOpacity
                      style={styles.optionDeleteBtn}
                      onPress={() => handleRemoveGroupOption(idx)}
                    >
                      <Text style={styles.optionDeleteBtnText}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setGroupEditorVisible(false)}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveBtn}
                disabled={savingGroup}
                onPress={handleSaveGroup}
              >
                {savingGroup ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.saveBtnText}>💾 บันทึกกลุ่มตัวเลือก</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* ==================================================== */}
      {/* 3. Modal: Add / Edit Menu Item (เลือกผูกตัวเลือกเพิ่มเติมได้) */}
      {/* ==================================================== */}
      <Modal
        visible={menuModalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setMenuModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {menuModalMode === 'edit' ? '✏️ แก้ไขรายการอาหาร' : '✨ เพิ่มรายการอาหารใหม่'}
              </Text>
              <TouchableOpacity
                onPress={() => setMenuModalVisible(false)}
                style={styles.closeIconBtn}
              >
                <Text style={styles.closeIconText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.modalScroll}
              contentContainerStyle={styles.modalScrollContent}
              keyboardShouldPersistTaps="handled"
            >
              {/* Image Upload Section */}
              <Text style={styles.fieldLabel}>รูปภาพเมนูอาหาร</Text>
              <View style={styles.imagePickerSection}>
                {formImageUrl ? (
                  <View style={styles.imagePreviewContainer}>
                    <Image source={{ uri: formImageUrl }} style={styles.imagePreview} />
                    <View style={styles.imageOverlayRow}>
                      <TouchableOpacity
                        style={styles.imageOverlayBtn}
                        onPress={handlePickImage}
                        disabled={uploadingImage}
                      >
                        <Text style={styles.imageOverlayBtnText}>📷 เปลี่ยนรูป</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.imageOverlayBtn, styles.imageRemoveBtn]}
                        onPress={() => setFormImageUrl('')}
                      >
                        <Text style={styles.imageOverlayBtnText}>✕ ลบรูป</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <TouchableOpacity
                    style={styles.imageUploadPlaceholder}
                    onPress={handlePickImage}
                    disabled={uploadingImage}
                  >
                    {uploadingImage ? (
                      <ActivityIndicator color="#FACC15" />
                    ) : (
                      <>
                        <Text style={{ fontSize: 32, marginBottom: 6 }}>📷</Text>
                        <Text style={styles.uploadPlaceholderText}>
                          กดเพื่ออัพโหลดรูปภาพจากเครื่อง
                        </Text>
                        <Text style={styles.uploadPlaceholderSub}>
                          (รองรับ JPG, PNG หรือถ่ายรูปใหม่)
                        </Text>
                      </>
                    )}
                  </TouchableOpacity>
                )}

                {/* Quick Presets */}
                <View style={styles.presetImagesRow}>
                  <Text style={styles.presetLabel}>หรือเลือกรูปตัวอย่าง:</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    {PRESET_IMAGES.map((preset, idx) => (
                      <TouchableOpacity
                        key={idx}
                        style={[
                          styles.presetImageBtn,
                          formImageUrl === preset.url && styles.presetImageBtnActive,
                        ]}
                        onPress={() => setFormImageUrl(preset.url)}
                      >
                        <Text
                          style={[
                            styles.presetImageText,
                            formImageUrl === preset.url && styles.presetImageTextActive,
                          ]}
                        >
                          {preset.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </View>
              </View>

              {/* Name */}
              <Text style={styles.fieldLabel}>ชื่อเมนูอาหาร *</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="เช่น ข้าวมันไก่ตอนเนื้อน่อง"
                placeholderTextColor="#71717A"
                value={formName}
                onChangeText={setFormName}
              />

              {/* Price */}
              <Text style={styles.fieldLabel}>ราคาขาย (บาท) *</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="เช่น 65"
                placeholderTextColor="#71717A"
                keyboardType="numeric"
                value={formPrice}
                onChangeText={setFormPrice}
              />

              {/* Description */}
              <Text style={styles.fieldLabel}>คำอธิบายเมนู (ไม่บังคับ)</Text>
              <TextInput
                style={[styles.modalInput, styles.modalInputMultiline]}
                placeholder="เช่น เนื้อไก่นุ่มชุ่มฉ่ำ ข้าวมันหอมกรุ่น เสิร์ฟพร้อมน้ำจิ้มสูตรเด็ด"
                placeholderTextColor="#71717A"
                multiline
                numberOfLines={3}
                value={formDesc}
                onChangeText={setFormDesc}
              />

              {/* ==================================================== */}
              {/* Option Groups Selector (เลือกผูกกลุ่มตัวเลือกแบบเจ้าใหญ่) */}
              {/* ==================================================== */}
              <View style={styles.optionsHeaderRow}>
                <View>
                  <Text style={styles.optionsSectionTitle}>
                    ตัวเลือกเพิ่มเติมสำหรับเมนูนี้ (Option Groups)
                  </Text>
                  <Text style={styles.optionsSectionSub}>
                    เลือกกลุ่มตัวเลือกที่ต้องการให้ลูกค้าเลือกสั่งกับเมนูนี้
                  </Text>
                </View>
                <TouchableOpacity
                  style={styles.quickCreateGroupBtn}
                  onPress={openCreateGroupModal}
                >
                  <Text style={styles.quickCreateGroupBtnText}>+ สร้างกลุ่มใหม่</Text>
                </TouchableOpacity>
              </View>

              {optionGroups.length === 0 ? (
                <View style={styles.emptyOptionsBox}>
                  <Text style={styles.emptyOptionsText}>
                    ยังไม่มีกลุ่มตัวเลือกเพิ่มเติมในร้าน กดปุ่ม "+ สร้างกลุ่มใหม่" เพื่อสร้างตัวเลือกเสริม
                  </Text>
                </View>
              ) : (
                <View style={styles.groupSelectorList}>
                  {optionGroups.map((group) => {
                    const isSelected = selectedGroupIds.includes(group.id);
                    return (
                      <TouchableOpacity
                        key={group.id}
                        style={[
                          styles.groupSelectorCard,
                          isSelected && styles.groupSelectorCardSelected,
                        ]}
                        onPress={() => toggleSelectGroup(group.id)}
                        activeOpacity={0.8}
                      >
                        <View style={styles.groupCheckboxRow}>
                          <View
                            style={[
                              styles.checkboxBox,
                              isSelected && styles.checkboxBoxSelected,
                            ]}
                          >
                            {isSelected && <Text style={styles.checkboxCheck}>✓</Text>}
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text
                              style={[
                                styles.groupSelectorName,
                                isSelected && styles.groupSelectorNameSelected,
                              ]}
                            >
                              {group.name}
                            </Text>
                            <Text style={styles.groupSelectorSub}>
                              {group.is_required ? 'บังคับเลือก' : 'ไม่บังคับ'} • {group.options.length} ตัวเลือก
                            </Text>
                          </View>
                        </View>

                        {/* Options chips preview inside card */}
                        <View style={styles.groupSelectorChips}>
                          {group.options.map((opt, i) => (
                            <View key={i} style={styles.groupSelectorChipPill}>
                              <Text style={styles.groupSelectorChipText}>
                                {opt.name} ({opt.extra_price > 0 ? `+฿${opt.extra_price}` : 'ฟรี'})
                              </Text>
                            </View>
                          ))}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </ScrollView>

            {/* Modal Actions */}
            <View style={styles.modalActions}>
              {menuModalMode === 'edit' && (
                <TouchableOpacity
                  style={styles.deleteBtn}
                  disabled={savingMenu}
                  onPress={handleDeleteMenu}
                >
                  <Text style={styles.deleteBtnText}>🗑️ ลบเมนู</Text>
                </TouchableOpacity>
              )}

              <View style={styles.modalRightActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setMenuModalVisible(false)}
                >
                  <Text style={styles.cancelBtnText}>ยกเลิก</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.saveBtn}
                  disabled={savingMenu}
                  onPress={handleSaveMenu}
                >
                  {savingMenu ? (
                    <ActivityIndicator color="#000000" />
                  ) : (
                    <Text style={styles.saveBtnText}>
                      {menuModalMode === 'edit' ? '💾 บันทึกการแก้ไข' : '+ เพิ่มเมนู'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#050505',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
    gap: 8,
  },
  headerTitleBox: {
    flex: 1,
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 19,
    fontWeight: '900',
  },
  headerSubtitle: {
    color: '#71717A',
    fontSize: 13,
    marginTop: 2,
  },
  headerActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  optionGroupsBtn: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  optionGroupsBtnText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
  },
  addMenuBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 9,
    paddingHorizontal: 16,
    borderRadius: 10,
  },
  addMenuBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: {
    color: '#A1A1AA',
    fontSize: 14,
    marginTop: 10,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  emptyTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '800',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: '#71717A',
    fontSize: 13,
    textAlign: 'center',
  },
  menuCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 12,
  },
  imageWrapper: {
    marginRight: 12,
  },
  itemImage: {
    width: 76,
    height: 76,
    borderRadius: 10,
    backgroundColor: '#1E1E22',
  },
  itemImagePlaceholder: {
    width: 76,
    height: 76,
    borderRadius: 10,
    backgroundColor: '#1E1E22',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2E2E33',
  },
  itemInfo: {
    flex: 1,
    marginRight: 10,
  },
  itemName: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 3,
  },
  itemDesc: {
    color: '#8E8E93',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 4,
  },
  itemPrice: {
    color: '#FACC15',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  optionsPreviewBox: {
    marginTop: 4,
  },
  optionsPreviewTitle: {
    color: '#71717A',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  optionsChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  optionChip: {
    backgroundColor: '#1C1C20',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2E2E36',
  },
  optionChipText: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '600',
  },
  optionChipMore: {
    backgroundColor: '#27272A',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  optionChipMoreText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '700',
  },
  actionCol: {
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  switchBox: {
    alignItems: 'center',
  },
  availText: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  editBtn: {
    backgroundColor: '#1E1E22',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  editBtnText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },

  // Modal Common
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    padding: 16,
  },
  modalBox: {
    backgroundColor: '#121214',
    borderRadius: 18,
    maxHeight: '90%',
    borderWidth: 1,
    borderColor: '#27272A',
    display: 'flex',
    flexDirection: 'column',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1F1F23',
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  modalSubtitle: {
    color: '#71717A',
    fontSize: 13,
    marginTop: 2,
  },
  closeIconBtn: {
    padding: 6,
  },
  closeIconText: {
    color: '#71717A',
    fontSize: 18,
    fontWeight: '800',
  },
  modalScroll: {
    flex: 1,
  },
  modalScrollContent: {
    padding: 18,
    paddingBottom: 10,
  },
  fieldLabel: {
    color: '#D4D4D8',
    fontSize: 14,
    fontWeight: '700',
    marginTop: 12,
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalInputMultiline: {
    minHeight: 64,
    textAlignVertical: 'top',
  },

  // Image Upload
  imagePickerSection: {
    marginBottom: 8,
  },
  imagePreviewContainer: {
    position: 'relative',
    height: 150,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#18181B',
  },
  imagePreview: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  imageOverlayRow: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    gap: 8,
  },
  imageOverlayBtn: {
    backgroundColor: 'rgba(0,0,0,0.75)',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  imageRemoveBtn: {
    backgroundColor: 'rgba(239,68,68,0.85)',
    borderColor: '#EF4444',
  },
  imageOverlayBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  imageUploadPlaceholder: {
    height: 130,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#2E2E36',
    borderStyle: 'dashed',
    backgroundColor: '#18181B',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 12,
  },
  uploadPlaceholderText: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 2,
  },
  uploadPlaceholderSub: {
    color: '#71717A',
    fontSize: 13,
  },
  presetImagesRow: {
    marginTop: 10,
  },
  presetLabel: {
    color: '#71717A',
    fontSize: 13,
    marginBottom: 6,
  },
  presetImageBtn: {
    backgroundColor: '#1A1A1E',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginRight: 6,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  presetImageBtnActive: {
    borderColor: '#FACC15',
    backgroundColor: '#272305',
  },
  presetImageText: {
    color: '#A1A1AA',
    fontSize: 13,
    fontWeight: '600',
  },
  presetImageTextActive: {
    color: '#FACC15',
    fontWeight: '800',
  },

  // Option Groups in Menu Modal (Checkbox Cards)
  optionsHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 18,
    marginBottom: 8,
  },
  optionsSectionTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  optionsSectionSub: {
    color: '#71717A',
    fontSize: 13,
    marginTop: 2,
  },
  quickCreateGroupBtn: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  quickCreateGroupBtnText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  groupSelectorList: {
    gap: 8,
    marginBottom: 14,
  },
  groupSelectorCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1.5,
    borderColor: '#27272A',
  },
  groupSelectorCardSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#1A1A17',
  },
  groupCheckboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#52525B',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#09090B',
  },
  checkboxBoxSelected: {
    borderColor: '#FACC15',
    backgroundColor: '#FACC15',
  },
  checkboxCheck: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
    lineHeight: 15,
  },
  groupSelectorName: {
    color: '#D4D4D8',
    fontSize: 14,
    fontWeight: '800',
  },
  groupSelectorNameSelected: {
    color: '#FFFFFF',
  },
  groupSelectorSub: {
    color: '#71717A',
    fontSize: 13,
    marginTop: 2,
  },
  groupSelectorChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 8,
    paddingLeft: 32,
  },
  groupSelectorChipPill: {
    backgroundColor: '#27272A',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  groupSelectorChipText: {
    color: '#A1A1AA',
    fontSize: 12,
    fontWeight: '600',
  },

  // Groups Management Modal Cards
  createGroupTopBtn: {
    backgroundColor: '#FACC15',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginBottom: 14,
  },
  createGroupTopBtnText: {
    color: '#000000',
    fontSize: 15,
    fontWeight: '900',
  },
  emptyGroupsBox: {
    backgroundColor: '#161619',
    borderRadius: 12,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#27272A',
  },
  emptyGroupsTitle: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 4,
  },
  emptyGroupsDesc: {
    color: '#71717A',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  groupCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    padding: 14,
    borderWidth: 1,
    borderColor: '#27272A',
    marginBottom: 10,
  },
  groupCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  groupCardTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  groupCardSubtitle: {
    color: '#A1A1AA',
    fontSize: 13,
  },
  groupCardActions: {
    flexDirection: 'row',
    gap: 6,
  },
  groupEditBtn: {
    backgroundColor: '#27272A',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  groupEditBtnText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '700',
  },
  groupDeleteBtn: {
    backgroundColor: '#27272A',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 6,
  },
  groupDeleteBtnText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '700',
  },
  groupOptionsPreviewList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  groupOptionPill: {
    backgroundColor: '#222226',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 9,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2E2E36',
  },
  groupOptionPillText: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '600',
  },
  groupOptionPillPrice: {
    color: '#4ADE80',
    fontSize: 12,
    fontWeight: '700',
  },

  // Group Editor Modal Form
  templatePill: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingVertical: 7,
    paddingHorizontal: 13,
    borderRadius: 8,
    marginRight: 6,
  },
  templatePillText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '700',
  },
  ruleSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    marginTop: 12,
  },
  ruleSwitchTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  ruleSwitchSub: {
    color: '#71717A',
    fontSize: 12,
    marginTop: 2,
    marginRight: 8,
  },
  addOptionSmallBtn: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingVertical: 5,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  addOptionSmallBtnText: {
    color: '#FACC15',
    fontSize: 13,
    fontWeight: '800',
  },
  optionsListContainer: {
    gap: 8,
    marginTop: 8,
    marginBottom: 10,
  },
  optionEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  optionNameInput: {
    flex: 2,
    paddingVertical: 9,
    paddingHorizontal: 11,
    fontSize: 14,
  },
  optionPriceWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#18181B',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#27272A',
    paddingHorizontal: 8,
  },
  optionPricePrefix: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
    marginRight: 2,
  },
  optionPriceInput: {
    flex: 1,
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingVertical: 9,
    paddingHorizontal: 2,
    fontSize: 14,
  },
  optionDeleteBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    backgroundColor: '#27272A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  optionDeleteBtnText: {
    color: '#EF4444',
    fontSize: 15,
    fontWeight: '900',
  },

  // Bottom Actions
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#1F1F23',
    backgroundColor: '#0F0F11',
    borderBottomLeftRadius: 18,
    borderBottomRightRadius: 18,
  },
  modalRightActions: {
    flexDirection: 'row',
    gap: 10,
    marginLeft: 'auto',
  },
  deleteBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#2B1214',
    borderWidth: 1,
    borderColor: '#7F1D1D',
  },
  deleteBtnText: {
    color: '#EF4444',
    fontSize: 13,
    fontWeight: '800',
  },
  cancelBtn: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: '#27272A',
  },
  cancelBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  saveBtn: {
    paddingVertical: 11,
    paddingHorizontal: 20,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    minWidth: 110,
    alignItems: 'center',
  },
  saveBtnText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
  closeFullBtn: {
    width: '100%',
    paddingVertical: 12,
    borderRadius: 10,
    backgroundColor: '#27272A',
    alignItems: 'center',
  },
  closeFullBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  emptyOptionsBox: {
    backgroundColor: '#161619',
    borderRadius: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 10,
  },
  emptyOptionsText: {
    color: '#71717A',
    fontSize: 13,
    lineHeight: 18,
    textAlign: 'center',
  },
});
