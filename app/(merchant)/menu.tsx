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
import type { MenuItem, MenuItemOption } from '../../src/types/database.types';

// Preset options for quick 1-click addition
const PRESET_OPTIONS = [
  { name: 'พิเศษเพิ่มเนื้อไก่', extra_price: 20 },
  { name: 'เพิ่มข้าวมัน', extra_price: 15 },
  { name: 'เพิ่มไข่ต้มยางมะตูม', extra_price: 15 },
  { name: 'เพิ่มตับไก่', extra_price: 15 },
  { name: 'เพิ่มน้ำจิ้มเต้าเจี้ยว', extra_price: 10 },
];

// Preset food images for quick selection
const PRESET_IMAGES = [
  { label: 'ข้าวมันไก่ต้ม', url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400' },
  { label: 'ข้าวมันไก่ทอด', url: 'https://images.unsplash.com/photo-1541544741938-0af808871cc0?q=80&w=400' },
  { label: 'ไก่ผสม', url: 'https://images.unsplash.com/photo-1559847844-5315695dadae?q=80&w=400' },
  { label: 'ต้มยำ', url: 'https://images.unsplash.com/photo-1544025162-d76694265947?q=80&w=400' },
  { label: 'ชาไทย', url: 'https://images.unsplash.com/photo-1517256064527-09c73fc73e38?q=80&w=400' },
];

export default function MerchantMenuScreen() {
  const { profile } = useAuth();
  const merchantId = profile?.id || 2;

  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Modal State
  const [modalVisible, setModalVisible] = useState(false);
  const [modalMode, setModalMode] = useState<'add' | 'edit'>('add');
  const [editingItemId, setEditingItemId] = useState<number | null>(null);

  // Form Fields
  const [formName, setFormName] = useState('');
  const [formPrice, setFormPrice] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formImageUrl, setFormImageUrl] = useState('');
  const [formOptions, setFormOptions] = useState<MenuItemOption[]>([]);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);

  useEffect(() => {
    loadMenuItems();
    const unsubscribe = MenuService.subscribe((updatedItems) => {
      setItems(updatedItems);
    });
    return () => unsubscribe();
  }, [merchantId]);

  const loadMenuItems = async () => {
    try {
      setLoading(true);
      const data = await MenuService.getMenuItems(merchantId);
      setItems(data);
    } catch {
      // Handled by service fallback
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

  // Open modal for adding new item
  const openAddModal = () => {
    setModalMode('add');
    setEditingItemId(null);
    setFormName('');
    setFormPrice('');
    setFormDesc('');
    setFormImageUrl('');
    setFormOptions([]);
    setModalVisible(true);
  };

  // Open modal for editing existing item
  const openEditModal = (item: MenuItem) => {
    setModalMode('edit');
    setEditingItemId(item.id);
    setFormName(item.name);
    setFormPrice(String(item.price));
    setFormDesc(item.description || '');
    setFormImageUrl(item.image_url || '');
    setFormOptions(item.options ? [...item.options] : []);
    setModalVisible(true);
  };

  // Pick image from device library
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
        // Upload to storage or use local URI
        const uploadedUrl = await MenuService.uploadMenuImage(pickedUri, merchantId);
        setFormImageUrl(uploadedUrl);
      }
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถเลือกรูปภาพได้');
    } finally {
      setUploadingImage(false);
    }
  };

  // Add custom option row
  const handleAddOptionRow = () => {
    setFormOptions([
      ...formOptions,
      { id: Date.now(), name: '', extra_price: 15 },
    ]);
  };

  // Add preset option
  const handleAddPresetOption = (preset: { name: string; extra_price: number }) => {
    if (formOptions.some((o) => o.name === preset.name)) {
      return; // Already added
    }
    setFormOptions([
      ...formOptions,
      { id: Date.now() + Math.floor(Math.random() * 1000), name: preset.name, extra_price: preset.extra_price },
    ]);
  };

  // Update option name
  const handleUpdateOptionName = (index: number, text: string) => {
    const updated = [...formOptions];
    updated[index].name = text;
    setFormOptions(updated);
  };

  // Update option price
  const handleUpdateOptionPrice = (index: number, text: string) => {
    const updated = [...formOptions];
    const num = parseFloat(text.replace(/[^0-9.]/g, '')) || 0;
    updated[index].extra_price = num;
    setFormOptions(updated);
  };

  // Remove option
  const handleRemoveOption = (index: number) => {
    setFormOptions(formOptions.filter((_, i) => i !== index));
  };

  // Save (Add or Edit)
  const handleSave = async () => {
    if (!formName.trim() || !formPrice.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณากรอกชื่อเมนูอาหารและราคา');
      return;
    }

    const priceNum = parseFloat(formPrice);
    if (isNaN(priceNum) || priceNum <= 0) {
      Alert.alert('ราคาไม่ถูกต้อง', 'กรุณาระบุราคาเป็นตัวเลขมากกว่า 0');
      return;
    }

    // Filter valid options
    const validOptions = formOptions
      .map((opt) => ({
        id: opt.id,
        name: opt.name.trim(),
        extra_price: Number(opt.extra_price) || 0,
      }))
      .filter((opt) => opt.name.length > 0);

    try {
      setSaving(true);

      await MenuService.saveMenuItem(
        {
          id: modalMode === 'edit' && editingItemId ? editingItemId : undefined,
          name: formName.trim(),
          price: priceNum,
          description: formDesc.trim() || null,
          image_url: formImageUrl.trim() || null,
          options: validOptions,
        },
        merchantId
      );

      setModalVisible(false);
      Alert.alert(
        'สำเร็จ',
        modalMode === 'edit' ? 'แก้ไขรายการอาหารเรียบร้อยแล้ว' : 'เพิ่มเมนูอาหารใหม่สำเร็จ'
      );
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถบันทึกได้');
    } finally {
      setSaving(false);
    }
  };

  // Delete item
  const handleDeleteItem = () => {
    if (!editingItemId) return;

    const executeDelete = async () => {
      try {
        setSaving(true);
        await MenuService.deleteMenuItem(editingItemId, merchantId);
        setModalVisible(false);
        Alert.alert('ลบเรียบร้อย', 'ลบรายการอาหารออกจากเมนูแล้ว');
      } catch (err: any) {
        Alert.alert('เกิดข้อผิดพลาด', err.message || 'ไม่สามารถลบรายการได้');
      } finally {
        setSaving(false);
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

  return (
    <SafeAreaView style={styles.safeContainer}>
      {/* Header */}
      <View style={styles.header}>
        <View>
          <Text style={styles.headerTitle}>จัดการรายการเมนูอาหาร</Text>
          <Text style={styles.headerSubtitle}>
            ทั้งหมด {items.length} รายการ • พร้อมขาย {items.filter((i) => i.is_available).length} รายการ
          </Text>
        </View>
        <TouchableOpacity style={styles.addBtn} onPress={openAddModal}>
          <Text style={styles.addBtnText}>+ เพิ่มเมนู</Text>
        </TouchableOpacity>
      </View>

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

                {/* Options preview */}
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

              {/* Actions: Toggle & Edit Button */}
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

                {/* Edit Button */}
                <TouchableOpacity
                  style={styles.editBtn}
                  onPress={() => openEditModal(it)}
                  accessibilityLabel={`แก้ไขเมนู ${it.name}`}
                >
                  <Text style={styles.editBtnText}>✏️ แก้ไข</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      {/* Add / Edit Menu Modal */}
      <Modal
        visible={modalVisible}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {modalMode === 'edit' ? '✏️ แก้ไขรายการอาหาร' : '✨ เพิ่มรายการอาหารใหม่'}
              </Text>
              <TouchableOpacity
                onPress={() => setModalVisible(false)}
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

                {/* Quick Preset Image Selectors */}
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

              {/* Extra Options Management */}
              <View style={styles.optionsHeaderRow}>
                <Text style={styles.optionsSectionTitle}>
                  ตัวเลือกเสริม (Toppings / Add-ons)
                </Text>
                <View style={styles.optionCountBadge}>
                  <Text style={styles.optionCountText}>{formOptions.length} รายการ</Text>
                </View>
              </View>

              {/* Quick Presets */}
              <Text style={styles.presetOptionLabel}>กดเพิ่มตัวเลือกด่วน:</Text>
              <View style={styles.presetPillsContainer}>
                {PRESET_OPTIONS.map((preset, idx) => {
                  const isAdded = formOptions.some((o) => o.name === preset.name);
                  return (
                    <TouchableOpacity
                      key={idx}
                      style={[
                        styles.presetPill,
                        isAdded && styles.presetPillAdded,
                      ]}
                      onPress={() => handleAddPresetOption(preset)}
                    >
                      <Text
                        style={[
                          styles.presetPillText,
                          isAdded && styles.presetPillTextAdded,
                        ]}
                      >
                        {isAdded ? '✓ ' : '+ '}
                        {preset.name} (+฿{preset.extra_price})
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Configured Options List */}
              {formOptions.length === 0 ? (
                <View style={styles.emptyOptionsBox}>
                  <Text style={styles.emptyOptionsText}>
                    ยังไม่มีตัวเลือกเสริมสำหรับเมนูนี้ กดเลือกตัวเลือกด่วนด้านบน หรือกด "+ เพิ่มตัวเลือกใหม่"
                  </Text>
                </View>
              ) : (
                <View style={styles.optionsListContainer}>
                  {formOptions.map((opt, idx) => (
                    <View key={idx} style={styles.optionEditRow}>
                      <TextInput
                        style={[styles.modalInput, styles.optionNameInput]}
                        placeholder="ชื่อตัวเลือก เช่น พิเศษเนื้อไก่"
                        placeholderTextColor="#71717A"
                        value={opt.name}
                        onChangeText={(txt) => handleUpdateOptionName(idx, txt)}
                      />
                      <View style={styles.optionPriceWrapper}>
                        <Text style={styles.optionPricePrefix}>+฿</Text>
                        <TextInput
                          style={[styles.modalInput, styles.optionPriceInput]}
                          placeholder="ราคา"
                          placeholderTextColor="#71717A"
                          keyboardType="numeric"
                          value={String(opt.extra_price)}
                          onChangeText={(txt) => handleUpdateOptionPrice(idx, txt)}
                        />
                      </View>
                      <TouchableOpacity
                        style={styles.optionDeleteBtn}
                        onPress={() => handleRemoveOption(idx)}
                      >
                        <Text style={styles.optionDeleteBtnText}>✕</Text>
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              {/* Button to add empty option row */}
              <TouchableOpacity
                style={styles.addOptionRowBtn}
                onPress={handleAddOptionRow}
              >
                <Text style={styles.addOptionRowBtnText}>+ เพิ่มตัวเลือกใหม่</Text>
              </TouchableOpacity>
            </ScrollView>

            {/* Modal Actions */}
            <View style={styles.modalActions}>
              {modalMode === 'edit' && (
                <TouchableOpacity
                  style={styles.deleteBtn}
                  disabled={saving}
                  onPress={handleDeleteItem}
                >
                  <Text style={styles.deleteBtnText}>🗑️ ลบเมนู</Text>
                </TouchableOpacity>
              )}

              <View style={styles.modalRightActions}>
                <TouchableOpacity
                  style={styles.cancelBtn}
                  onPress={() => setModalVisible(false)}
                >
                  <Text style={styles.cancelBtnText}>ยกเลิก</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.saveBtn}
                  disabled={saving}
                  onPress={handleSave}
                >
                  {saving ? (
                    <ActivityIndicator color="#000000" />
                  ) : (
                    <Text style={styles.saveBtnText}>
                      {modalMode === 'edit' ? '💾 บันทึกการแก้ไข' : '+ เพิ่มเมนู'}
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
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  headerSubtitle: {
    color: '#71717A',
    fontSize: 12,
    marginTop: 2,
  },
  addBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    elevation: 2,
  },
  addBtnText: {
    color: '#000000',
    fontSize: 13,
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
    fontSize: 13,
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
    fontSize: 16,
    fontWeight: '800',
    marginBottom: 6,
  },
  emptySubtitle: {
    color: '#71717A',
    fontSize: 12,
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
    width: 74,
    height: 74,
    borderRadius: 10,
    backgroundColor: '#1E1E22',
  },
  itemImagePlaceholder: {
    width: 74,
    height: 74,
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
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  itemDesc: {
    color: '#8E8E93',
    fontSize: 12,
    lineHeight: 16,
    marginBottom: 4,
  },
  itemPrice: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 4,
  },
  optionsPreviewBox: {
    marginTop: 4,
  },
  optionsPreviewTitle: {
    color: '#71717A',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  optionsChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  optionChip: {
    backgroundColor: '#1C1C20',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#2E2E36',
  },
  optionChipText: {
    color: '#D4D4D8',
    fontSize: 10,
    fontWeight: '600',
  },
  optionChipMore: {
    backgroundColor: '#27272A',
    paddingVertical: 2,
    paddingHorizontal: 6,
    borderRadius: 6,
  },
  optionChipMoreText: {
    color: '#A1A1AA',
    fontSize: 10,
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
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  editBtn: {
    backgroundColor: '#1E1E22',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3F3F46',
  },
  editBtnText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },

  // Modal Styles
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
    fontSize: 17,
    fontWeight: '900',
  },
  closeIconBtn: {
    padding: 6,
  },
  closeIconText: {
    color: '#71717A',
    fontSize: 16,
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
    fontSize: 12,
    fontWeight: '700',
    marginTop: 12,
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalInputMultiline: {
    minHeight: 64,
    textAlignVertical: 'top',
  },

  // Image upload in modal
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
    fontSize: 11,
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
    fontSize: 13,
    fontWeight: '800',
    marginBottom: 2,
  },
  uploadPlaceholderSub: {
    color: '#71717A',
    fontSize: 11,
  },
  presetImagesRow: {
    marginTop: 10,
  },
  presetLabel: {
    color: '#71717A',
    fontSize: 11,
    marginBottom: 6,
  },
  presetImageBtn: {
    backgroundColor: '#1A1A1E',
    paddingVertical: 5,
    paddingHorizontal: 10,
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
    fontSize: 11,
    fontWeight: '600',
  },
  presetImageTextActive: {
    color: '#FACC15',
    fontWeight: '800',
  },

  // Options section
  optionsHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 18,
    marginBottom: 8,
  },
  optionsSectionTitle: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  optionCountBadge: {
    backgroundColor: '#27272A',
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: 6,
  },
  optionCountText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  presetOptionLabel: {
    color: '#71717A',
    fontSize: 11,
    marginBottom: 6,
  },
  presetPillsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 12,
  },
  presetPill: {
    backgroundColor: '#1A1A1E',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2E2E36',
  },
  presetPillAdded: {
    backgroundColor: '#1F291E',
    borderColor: '#22C55E',
  },
  presetPillText: {
    color: '#D4D4D8',
    fontSize: 11,
    fontWeight: '600',
  },
  presetPillTextAdded: {
    color: '#4ADE80',
    fontWeight: '700',
  },
  emptyOptionsBox: {
    backgroundColor: '#161619',
    borderRadius: 10,
    padding: 12,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 10,
  },
  emptyOptionsText: {
    color: '#71717A',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
  optionsListContainer: {
    marginBottom: 10,
    gap: 8,
  },
  optionEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  optionNameInput: {
    flex: 2,
    paddingVertical: 8,
    paddingHorizontal: 10,
    fontSize: 12,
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
    fontSize: 12,
    fontWeight: '800',
    marginRight: 2,
  },
  optionPriceInput: {
    flex: 1,
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingVertical: 8,
    paddingHorizontal: 2,
    fontSize: 12,
  },
  optionDeleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: '#27272A',
    justifyContent: 'center',
    alignItems: 'center',
  },
  optionDeleteBtnText: {
    color: '#EF4444',
    fontSize: 14,
    fontWeight: '900',
  },
  addOptionRowBtn: {
    borderWidth: 1,
    borderColor: '#3F3F46',
    borderStyle: 'dashed',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
    marginBottom: 16,
    backgroundColor: '#18181B',
  },
  addOptionRowBtnText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '800',
  },

  // Modal Bottom Actions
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
    fontSize: 12,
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
    fontSize: 13,
    fontWeight: '700',
  },
  saveBtn: {
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: '#FACC15',
    minWidth: 110,
    alignItems: 'center',
  },
  saveBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
});
