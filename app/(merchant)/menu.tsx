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
  Switch,
  Alert,
  Modal,
  TextInput,
} from 'react-native';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import type { MenuItem } from '../../src/types/database.types';

const DEFAULT_KHAO_MAN_GAI_ITEMS: MenuItem[] = [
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
  },
];

export default function MerchantMenuScreen() {
  const { profile } = useAuth();
  const [items, setItems] = useState<MenuItem[]>(DEFAULT_KHAO_MAN_GAI_ITEMS);
  const [loading, setLoading] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadMenuItems();
  }, [profile]);

  const loadMenuItems = async () => {
    try {
      if (!profile?.id) return;
      const { data, error } = await supabase
        .from('menu_items')
        .select('*')
        .eq('merchant_id', profile.id)
        .order('id', { ascending: true });

      if (!error && data && data.length > 0) {
        setItems(data);
      } else {
        setItems(DEFAULT_KHAO_MAN_GAI_ITEMS);
      }
    } catch {
      setItems(DEFAULT_KHAO_MAN_GAI_ITEMS);
    }
  };

  const toggleAvailability = async (itemId: number, currentStatus: boolean) => {
    try {
      const nextStatus = !currentStatus;
      setItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, is_available: nextStatus } : it))
      );

      const { error } = await supabase
        .from('menu_items')
        .update({ is_available: nextStatus })
        .eq('id', itemId);

      if (error) {
        Alert.alert('แจ้งเตือน', error.message);
        loadMenuItems();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
      loadMenuItems();
    }
  };

  const handleAddMenuItem = async () => {
    if (!newName.trim() || !newPrice.trim()) {
      Alert.alert('ข้อมูลไม่ครบ', 'กรุณาระบุชื่ออาหารและราคา');
      return;
    }

    const priceNum = parseFloat(newPrice);
    if (isNaN(priceNum) || priceNum <= 0) {
      Alert.alert('ราคาไม่ถูกต้อง', 'กรุณาระบุราคาเป็นตัวเลขมากกว่า 0');
      return;
    }

    try {
      setSaving(true);
      const { error } = await supabase.from('menu_items').insert({
        merchant_id: profile?.id,
        name: newName.trim(),
        price: priceNum,
        description: newDesc.trim() || null,
        is_available: true,
      });

      if (error) {
        Alert.alert('เกิดข้อผิดพลาด', error.message);
      } else {
        setShowAddModal(false);
        setNewName('');
        setNewPrice('');
        setNewDesc('');
        loadMenuItems();
      }
    } catch (err: any) {
      Alert.alert('ข้อผิดพลาด', err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>จัดการรายการเมนูอาหาร</Text>
        <TouchableOpacity
          style={styles.addBtn}
          onPress={() => setShowAddModal(true)}
        >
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
              <View style={{ flex: 1, marginRight: 12 }}>
                <Text style={styles.itemName}>{it.name}</Text>
                {it.description && (
                  <Text style={styles.itemDesc} numberOfLines={2}>
                    {it.description}
                  </Text>
                )}
                <Text style={styles.itemPrice}>{it.price} บาท</Text>
              </View>
              <View style={styles.switchBox}>
                <Text
                  style={[
                    styles.availText,
                    { color: it.is_available ? '#22C55E' : '#EF4444' },
                  ]}
                >
                  {it.is_available ? 'พร้อมขาย' : 'หมด'}
                </Text>
                <Switch
                  value={it.is_available}
                  onValueChange={() => toggleAvailability(it.id, it.is_available)}
                  trackColor={{ false: '#3F3F46', true: '#854D0E' }}
                  thumbColor={it.is_available ? '#FACC15' : '#71717A'}
                />
              </View>
            </View>
          ))}
        </ScrollView>
      )}

      {/* Add Menu Item Modal */}
      <Modal
        visible={showAddModal}
        transparent={true}
        animationType="slide"
        onRequestClose={() => setShowAddModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalBox}>
            <Text style={styles.modalTitle}>เพิ่มรายการอาหารใหม่</Text>

            <Text style={styles.fieldLabel}>ชื่อเมนูอาหาร *</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น กะเพราหมูกรอบไข่ดาว"
              placeholderTextColor="#71717A"
              value={newName}
              onChangeText={setNewName}
            />

            <Text style={styles.fieldLabel}>ราคาขาย (บาท) *</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น 65"
              placeholderTextColor="#71717A"
              keyboardType="numeric"
              value={newPrice}
              onChangeText={setNewPrice}
            />

            <Text style={styles.fieldLabel}>คำอธิบายเมนู (ไม่บังคับ)</Text>
            <TextInput
              style={styles.modalInput}
              placeholder="เช่น หมูกรอบทอดใหม่ ผัดพริกกระเทียมหอมๆ"
              placeholderTextColor="#71717A"
              value={newDesc}
              onChangeText={setNewDesc}
            />

            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => setShowAddModal(false)}
              >
                <Text style={styles.cancelBtnText}>ยกเลิก</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.saveBtn}
                disabled={saving}
                onPress={handleAddMenuItem}
              >
                {saving ? (
                  <ActivityIndicator color="#000000" />
                ) : (
                  <Text style={styles.saveBtnText}>บันทึกเมนู</Text>
                )}
              </TouchableOpacity>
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
    paddingTop: Platform.OS === 'android' ? 36 : 10,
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
  addBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
  },
  addBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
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
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#111113',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#222226',
    marginBottom: 12,
  },
  itemName: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  itemDesc: {
    color: '#71717A',
    fontSize: 12,
    marginBottom: 6,
  },
  itemPrice: {
    color: '#FACC15',
    fontSize: 14,
    fontWeight: '800',
  },
  switchBox: {
    alignItems: 'center',
  },
  availText: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 4,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.8)',
    justifyContent: 'center',
    padding: 20,
  },
  modalBox: {
    backgroundColor: '#121214',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
    marginBottom: 14,
  },
  fieldLabel: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 8,
    marginBottom: 4,
  },
  modalInput: {
    backgroundColor: '#18181B',
    borderRadius: 10,
    padding: 10,
    color: '#FFFFFF',
    fontSize: 13,
    borderWidth: 1,
    borderColor: '#27272A',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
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
    paddingHorizontal: 20,
    borderRadius: 10,
    backgroundColor: '#FACC15',
  },
  saveBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
});
