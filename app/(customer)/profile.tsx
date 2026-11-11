import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  SafeAreaView,
  Platform,
  ScrollView,
  Modal,
  Alert,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { WhiteHomeIcon } from '../../src/components/WhiteHomeIcon';
import type { AppRole } from '../../src/types/database.types';
import {
  getUserAddresses,
  saveAddress,
  updateUserAddress,
  deleteUserAddress,
  setDefaultUserAddress,
  type Address,
} from '../../src/services/addressService';

export default function CustomerProfileScreen() {
  const router = useRouter();
  const { profile, signOut } = useAuth();
  const [activeModal, setActiveModal] = useState<string | null>(null);

  // Address Management States
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loadingAddresses, setLoadingAddresses] = useState(false);

  // Form Modal States (Add / Edit)
  const [formModalVisible, setFormModalVisible] = useState(false);
  const [editingAddr, setEditingAddr] = useState<Address | null>(null);
  const [formLabel, setFormLabel] = useState('บ้าน');
  const [formAddressText, setFormAddressText] = useState('');
  const [formDetail, setFormDetail] = useState('');
  const [formContactName, setFormContactName] = useState('');
  const [formContactPhone, setFormContactPhone] = useState('');
  const [formIsDefault, setFormIsDefault] = useState(false);
  const [savingAddress, setSavingAddress] = useState(false);

  useEffect(() => {
    loadAddresses();
  }, []);

  const loadAddresses = async () => {
    try {
      setLoadingAddresses(true);
      const list = await getUserAddresses();
      setAddresses(list);
    } catch (err: any) {
      console.warn('Error loading addresses:', err?.message);
    } finally {
      setLoadingAddresses(false);
    }
  };

  const handleOpenAdd = () => {
    setEditingAddr(null);
    setFormLabel('บ้าน');
    setFormAddressText('');
    setFormDetail('');
    setFormContactName(profile?.full_name || 'สมชาย รักดี');
    setFormContactPhone(profile?.phone || '081-234-5678');
    setFormIsDefault(addresses.length === 0);
    setFormModalVisible(true);
  };

  const handleOpenEdit = (addr: Address) => {
    setEditingAddr(addr);
    setFormLabel(addr.label || 'บ้าน');
    setFormAddressText(addr.address_text || '');
    setFormDetail(addr.detail || '');
    setFormContactName(addr.contact_name || profile?.full_name || '');
    setFormContactPhone(addr.contact_phone || profile?.phone || '');
    setFormIsDefault(addr.is_default);
    setFormModalVisible(true);
  };

  const handleSaveForm = async () => {
    if (!formAddressText.trim()) {
      Alert.alert('ข้อมูลไม่ครบถ้วน', 'กรุณาระบุที่อยู่จัดส่ง');
      return;
    }

    try {
      setSavingAddress(true);
      if (editingAddr) {
        await updateUserAddress(editingAddr.id, {
          label: formLabel.trim() || 'ที่อยู่จัดส่ง',
          address_text: formAddressText.trim(),
          detail: formDetail.trim() || null,
          contact_name: formContactName.trim() || null,
          contact_phone: formContactPhone.trim() || null,
          is_default: formIsDefault,
        });
      } else {
        await saveAddress({
          label: formLabel.trim() || 'ที่อยู่จัดส่ง',
          address_text: formAddressText.trim(),
          detail: formDetail.trim() || null,
          contact_name: formContactName.trim() || null,
          contact_phone: formContactPhone.trim() || null,
          lat: 13.7801,
          lng: 100.5451,
          is_default: formIsDefault,
        });
      }

      setFormModalVisible(false);
      await loadAddresses();
      Alert.alert(
        'สำเร็จ',
        editingAddr ? 'แก้ไขที่อยู่จัดส่งเรียบร้อยแล้ว' : 'เพิ่มที่อยู่จัดส่งใหม่เรียบร้อยแล้ว'
      );
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถบันทึกที่อยู่ได้');
    } finally {
      setSavingAddress(false);
    }
  };

  const handleDelete = (addr: Address) => {
    const doDelete = async () => {
      try {
        await deleteUserAddress(addr.id);
        await loadAddresses();
        Alert.alert('สำเร็จ', 'ลบที่อยู่จัดส่งเรียบร้อยแล้ว');
      } catch (err: any) {
        Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถลบที่อยู่ได้');
      }
    };

    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm(`ยืนยันการลบที่อยู่ "${addr.label || addr.address_text}" หรือไม่?`)) {
        doDelete();
      }
    } else {
      Alert.alert(
        'ยืนยันการลบที่อยู่',
        `คุณต้องการลบที่อยู่ "${addr.label || addr.address_text}" หรือไม่?`,
        [
          { text: 'ยกเลิก', style: 'cancel' },
          { text: 'ลบที่อยู่', style: 'destructive', onPress: doDelete },
        ]
      );
    }
  };

  const handleSetDefault = async (addr: Address) => {
    try {
      await setDefaultUserAddress(addr.id);
      await loadAddresses();
    } catch (err: any) {
      Alert.alert('เกิดข้อผิดพลาด', err?.message || 'ไม่สามารถตั้งเป็นค่าเริ่มต้นได้');
    }
  };

  return (
    <SafeAreaView style={styles.safeContainer}>
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge}>
            <Text style={styles.logoText}>D</Text>
          </View>
          <Text style={styles.headerTitle}>โปรไฟล์ & ข้อมูลบัญชี</Text>
        </View>
        <TouchableOpacity
          style={styles.headerLogoutBtn}
          onPress={() => router.push('/(customer)')}
          accessibilityLabel="กลับหน้าหลัก"
        >
          <WhiteHomeIcon size={18} color="#FFFFFF" />
        </TouchableOpacity>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Avatar Card */}
        <View style={styles.avatarCard}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarText}>
              {profile?.full_name?.charAt(0) || 'ด'}
            </Text>
          </View>
          <Text style={styles.name}>{profile?.full_name || 'สมชาย รักดี'}</Text>
          <Text style={styles.phone}>📞 {profile?.phone || '081-234-5678'}</Text>
          <View style={styles.roleTag}>
            <Text style={styles.roleTagText}>
              {profile?.role === 'customer'
                ? '🍽️ ลูกค้าทั่วไป (Customer)'
                : profile?.role === 'merchant'
                ? '🏪 ร้านค้า (Merchant)'
                : profile?.role === 'rider'
                ? '🛵 ไรเดอร์ (Rider)'
                : '👑 ผู้ดูแลระบบ (Admin)'}
            </Text>
          </View>
        </View>

        {/* Menu Links */}
        <View style={styles.menuCard}>
          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveModal('address')}
          >
            <Text style={styles.menuText}>📍 ที่อยู่จัดส่งของฉัน ({addresses.length} แห่ง)</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => router.push('/(customer)/orders')}
          >
            <Text style={styles.menuText}>📋 ประวัติคำสั่งซื้อทั้งหมด</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveModal('support')}
          >
            <Text style={styles.menuText}>💬 ติดต่อศูนย์ช่วยเหลือ & แจ้งปัญหา</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>

          <View style={styles.divider} />

          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveModal('fairness')}
          >
            <Text style={styles.menuText}>📜 กฎบัตรความเป็นธรรม DUMRI Fair Policy</Text>
            <Text style={styles.chevron}>›</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity style={styles.logoutButton} onPress={signOut}>
          <Text style={styles.logoutText}>ออกจากระบบ</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Address Modal */}
      <Modal visible={activeModal === 'address'} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeaderRow}>
              <View>
                <Text style={styles.modalTitle}>📍 ที่อยู่จัดส่งของฉัน</Text>
                <Text style={styles.modalSubTitle}>
                  {addresses.length > 0 ? `บันทึกไว้ทั้งหมด ${addresses.length} แห่ง` : 'ยังไม่มีที่อยู่'}
                </Text>
              </View>
              <TouchableOpacity
                style={styles.addAddrTopBtn}
                onPress={handleOpenAdd}
              >
                <Text style={styles.addAddrTopBtnText}>+ เพิ่มที่อยู่ใหม่</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.addrListScroll} showsVerticalScrollIndicator={false}>
              {loadingAddresses ? (
                <View style={styles.emptyAddrBox}>
                  <ActivityIndicator color="#FACC15" size="large" />
                  <Text style={[styles.emptyAddrText, { marginTop: 8 }]}>กำลังโหลดที่อยู่...</Text>
                </View>
              ) : addresses.length === 0 ? (
                <View style={styles.emptyAddrBox}>
                  <Text style={styles.emptyAddrText}>ยังไม่มีที่อยู่จัดส่งที่บันทึกไว้</Text>
                  <TouchableOpacity style={styles.emptyAddBtn} onPress={handleOpenAdd}>
                    <Text style={styles.emptyAddBtnText}>+ เพิ่มที่อยู่แรกของคุณ</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                addresses.map((item) => (
                  <View key={item.id} style={styles.addrCard}>
                    <View style={styles.addrCardHeader}>
                      <View style={styles.addrLabelBadge}>
                        <Text style={styles.addrLabelText}>
                          {item.label?.includes('คอนโด')
                            ? '🏬 '
                            : item.label?.includes('งาน') || item.label?.includes('ออฟฟิศ')
                            ? '🏢 '
                            : item.label?.includes('บ้าน')
                            ? '🏠 '
                            : '📍 '}
                          {item.label || 'ที่อยู่จัดส่ง'}
                        </Text>
                      </View>
                      {item.is_default ? (
                        <View style={styles.defaultBadge}>
                          <Text style={styles.defaultBadgeText}>⭐ ค่าเริ่มต้น</Text>
                        </View>
                      ) : null}
                    </View>

                    <Text style={styles.addrCardText}>{item.address_text}</Text>
                    {item.detail ? (
                      <Text style={styles.addrCardDetail}>📝 {item.detail}</Text>
                    ) : null}

                    <View style={styles.addrContactRow}>
                      <Text style={styles.addrContactText}>
                        👤 {item.contact_name || profile?.full_name || 'ลูกค้า'} | 📞 {item.contact_phone || profile?.phone || '-'}
                      </Text>
                    </View>

                    {/* Action buttons: Set Default, Edit, Delete */}
                    <View style={styles.addrActionRow}>
                      {!item.is_default && (
                        <TouchableOpacity
                          style={styles.actionBtnOutline}
                          onPress={() => handleSetDefault(item)}
                        >
                          <Text style={styles.actionBtnOutlineText}>⭐ ตั้งเป็นค่าเริ่มต้น</Text>
                        </TouchableOpacity>
                      )}
                      <TouchableOpacity
                        style={styles.actionBtnEdit}
                        onPress={() => handleOpenEdit(item)}
                      >
                        <Text style={styles.actionBtnEditText}>✏️ แก้ไข</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={styles.actionBtnDelete}
                        onPress={() => handleDelete(item)}
                      >
                        <Text style={styles.actionBtnDeleteText}>🗑️ ลบ</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))
              )}
            </ScrollView>

            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setActiveModal(null)}
            >
              <Text style={styles.modalCloseText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Add / Edit Address Form Modal */}
      <Modal visible={formModalVisible} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={[styles.modalCard, { maxHeight: '90%' }]}>
            <View style={styles.modalHeaderRow}>
              <Text style={styles.modalTitle}>
                {editingAddr ? '✏️ แก้ไขที่อยู่จัดส่ง' : '➕ เพิ่มที่อยู่จัดส่งใหม่'}
              </Text>
              <TouchableOpacity
                onPress={() => setFormModalVisible(false)}
                style={styles.formCloseBtn}
              >
                <Text style={styles.formCloseX}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView showsVerticalScrollIndicator={false} style={{ maxHeight: 420 }}>
              {/* Preset Labels */}
              <Text style={styles.formLabel}>ประเภทที่อยู่</Text>
              <View style={styles.chipRow}>
                {['บ้าน', 'ที่ทำงาน', 'คอนโด', 'อื่นๆ'].map((preset) => {
                  const isSelected = formLabel === preset;
                  return (
                    <TouchableOpacity
                      key={preset}
                      style={[styles.chipBtn, isSelected && styles.chipBtnActive]}
                      onPress={() => setFormLabel(preset)}
                    >
                      <Text style={[styles.chipBtnText, isSelected && styles.chipBtnTextActive]}>
                        {preset === 'บ้าน' ? '🏠 ' : preset === 'ที่ทำงาน' ? '🏢 ' : preset === 'คอนโด' ? '🏬 ' : '📍 '}
                        {preset}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.formLabel}>ชื่อเรียกที่อยู่</Text>
              <TextInput
                style={styles.formInput}
                placeholder="เช่น บ้าน, คอนโด, ออฟฟิศ"
                placeholderTextColor="#71717A"
                value={formLabel}
                onChangeText={setFormLabel}
              />

              <Text style={styles.formLabel}>ที่อยู่จัดส่ง (บ้านเลขที่, ถนน, แขวง/ตำบล, เขต/อำเภอ, จังหวัด) *</Text>
              <TextInput
                style={[styles.formInput, { minHeight: 64, textAlignVertical: 'top' }]}
                multiline
                numberOfLines={3}
                placeholder="เช่น 123/45 ถนนพหลโยธิน แขวงสามเสนใน เขตพญาไท กทม."
                placeholderTextColor="#71717A"
                value={formAddressText}
                onChangeText={setFormAddressText}
              />

              <Text style={styles.formLabel}>รายละเอียดเพิ่มเติม (ห้อง/ชั้น/จุดสังเกต)</Text>
              <TextInput
                style={styles.formInput}
                placeholder="เช่น ห้อง 804 ชั้น 8 ตึก A หรือ ป้อมยามหน้าหมู่บ้าน"
                placeholderTextColor="#71717A"
                value={formDetail}
                onChangeText={setFormDetail}
              />

              <Text style={styles.formLabel}>ชื่อผู้รับอาหาร</Text>
              <TextInput
                style={styles.formInput}
                placeholder="ชื่อ-นามสกุล ผู้รับ"
                placeholderTextColor="#71717A"
                value={formContactName}
                onChangeText={setFormContactName}
              />

              <Text style={styles.formLabel}>เบอร์โทรศัพท์ติดต่อ</Text>
              <TextInput
                style={styles.formInput}
                placeholder="08X-XXX-XXXX"
                placeholderTextColor="#71717A"
                keyboardType="phone-pad"
                value={formContactPhone}
                onChangeText={setFormContactPhone}
              />

              {/* Default checkbox */}
              <TouchableOpacity
                style={styles.checkboxRow}
                onPress={() => setFormIsDefault(!formIsDefault)}
              >
                <View style={[styles.checkboxBox, formIsDefault && styles.checkboxBoxChecked]}>
                  {formIsDefault && <Text style={styles.checkboxCheckText}>✓</Text>}
                </View>
                <Text style={styles.checkboxLabel}>ตั้งเป็นที่อยู่จัดส่งค่าเริ่มต้น (Default)</Text>
              </TouchableOpacity>

              {/* Form Buttons */}
              <View style={styles.formBtnRow}>
                <TouchableOpacity
                  style={styles.formCancelBtn}
                  onPress={() => setFormModalVisible(false)}
                  disabled={savingAddress}
                >
                  <Text style={styles.formCancelText}>ยกเลิก</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.formSaveBtn}
                  onPress={handleSaveForm}
                  disabled={savingAddress}
                >
                  {savingAddress ? (
                    <ActivityIndicator color="#000000" size="small" />
                  ) : (
                    <Text style={styles.formSaveText}>
                      {editingAddr ? '💾 บันทึกการแก้ไข' : '💾 บันทึกที่อยู่ใหม่'}
                    </Text>
                  )}
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Support Modal */}
      <Modal visible={activeModal === 'support'} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>💬 ศูนย์ช่วยเหลือ Dumri Support</Text>
            <Text style={styles.modalDesc}>
              หากพบปัญหาในการสั่งอาหาร การส่งของ หรือต้องการสอบถามเรื่องการคิดเงิน
            </Text>
            <View style={styles.supportBox}>
              <Text style={styles.supportLine}>📞 สายด่วนบริการลูกค้า: 02-123-4567</Text>
              <Text style={styles.supportLine}>💬 LINE Official: @dumri_delivery</Text>
              <Text style={styles.supportLine}>📧 อีเมล: support@dumri.app</Text>
              <Text style={styles.supportLine}>⏱ ให้บริการทุกวัน: 08:00 – 24:00 น.</Text>
            </View>
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setActiveModal(null)}
            >
              <Text style={styles.modalCloseText}>ปิดหน้าต่าง</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Fairness Modal */}
      <Modal visible={activeModal === 'fairness'} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>📜 กฎบัตรความเป็นธรรม ดำริ (Dumri)</Text>
            <ScrollView style={{ maxHeight: 280 }}>
              <Text style={styles.policyTitle}>1. ค่า GP ร้านค้าเพียง 7% มาตรฐาน</Text>
              <Text style={styles.policyText}>
                ช่วยลดต้นทุนให้ร้านอาหาร ไม่เก็บ GP สูงเกินจริง และตัดรอบโอนเงินทุกวัน 10:00–12:00 น.
              </Text>

              <Text style={styles.policyTitle}>2. ค่าจัดส่ง 100% เป็นของไรเดอร์</Text>
              <Text style={styles.policyText}>
                แพลตฟอร์มไม่หักค่ารอบจากไรเดอร์แม้แต่บาทเดียว พร้อมโบนัส 1 บาทต่อทุก 2 ออเดอร์
              </Text>

              <Text style={styles.policyTitle}>3. ค่าธรรมเนียมระบบ 3 ขั้นอย่างโปร่งใส</Text>
              <Text style={styles.policyText}>
                ยอดต่ำกว่า 200บ. คิด 2บ. | 200–499บ. คิด 5บ. | 500บ. ขึ้นไปคิด 7บ.
              </Text>

              <Text style={styles.policyTitle}>4. นโยบายความปลอดภัยการชำระเงิน</Text>
              <Text style={styles.policyText}>
                ยอดสั่งซื้อเกิน 500 บาทขึ้นไป ต้องชำระผ่าน PromptPay QR หรือโอนเงิน เพื่อความปลอดภัยของไรเดอร์
              </Text>
            </ScrollView>
            <TouchableOpacity
              style={[styles.modalCloseBtn, { marginTop: 14 }]}
              onPress={() => setActiveModal(null)}
            >
              <Text style={styles.modalCloseText}>เข้าใจและยอมรับ</Text>
            </TouchableOpacity>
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
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 36 : 10,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#18181B',
    backgroundColor: '#0A0A0A',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  logoBadge: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  logoText: {
    color: '#000000',
    fontSize: 22,
    fontWeight: '900',
  },
  headerTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '900',
  },
  headerLogoutBtn: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: '#1E1E22',
    alignItems: 'center',
    justifyContent: 'center',
  },
  container: {
    flex: 1,
  },
  content: {
    padding: 16,
    paddingBottom: 40,
  },
  avatarCard: {
    alignItems: 'center',
    paddingVertical: 20,
    backgroundColor: '#121214',
    borderRadius: 18,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#222225',
  },
  avatarCircle: {
    width: 68,
    height: 68,
    borderRadius: 20,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  avatarText: {
    color: '#000000',
    fontSize: 32,
    fontWeight: '900',
  },
  name: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
    marginBottom: 2,
  },
  phone: {
    fontSize: 13,
    color: '#A1A1AA',
    marginBottom: 8,
  },
  roleTag: {
    backgroundColor: '#1E1E22',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 100,
    borderWidth: 1,
    borderColor: '#2E2E34',
  },
  roleTagText: {
    color: '#FACC15',
    fontSize: 12,
    fontWeight: '700',
  },
  switchRoleCard: {
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#2B2B30',
    borderRadius: 16,
    padding: 14,
    marginBottom: 16,
  },
  switchRoleTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FACC15',
    marginBottom: 2,
  },
  switchRoleSub: {
    fontSize: 11,
    color: '#9CA3AF',
    marginBottom: 12,
  },
  roleGrid: {
    flexDirection: 'row',
    gap: 10,
  },
  roleBtn: {
    flex: 1,
    backgroundColor: '#1E1E22',
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2E2E34',
  },
  roleBtnIcon: {
    fontSize: 20,
    marginBottom: 4,
  },
  roleBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  menuCard: {
    backgroundColor: '#121214',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#222225',
    marginBottom: 20,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  menuText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#E4E4E7',
  },
  chevron: {
    fontSize: 20,
    color: '#71717A',
  },
  divider: {
    height: 1,
    backgroundColor: '#1C1C1F',
    marginHorizontal: 16,
  },
  logoutButton: {
    backgroundColor: '#271212',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
  },
  logoutText: {
    color: '#F87171',
    fontSize: 15,
    fontWeight: '800',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.85)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: '#121214',
    borderWidth: 1,
    borderColor: '#2A2A2E',
    borderRadius: 18,
    padding: 20,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#FACC15',
  },
  modalSubTitle: {
    fontSize: 12,
    color: '#A1A1AA',
    marginTop: 2,
  },
  modalHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 14,
  },
  addAddrTopBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  addAddrTopBtnText: {
    color: '#000000',
    fontSize: 12,
    fontWeight: '800',
  },
  addrListScroll: {
    maxHeight: 380,
    marginBottom: 12,
  },
  addrCard: {
    backgroundColor: '#18181B',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#27272A',
    padding: 14,
    marginBottom: 10,
  },
  addrCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  addrLabelBadge: {
    backgroundColor: '#27272A',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
  },
  addrLabelText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  defaultBadge: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  defaultBadgeText: {
    color: '#000000',
    fontSize: 11,
    fontWeight: '800',
  },
  addrCardText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 19,
    marginBottom: 4,
  },
  addrCardDetail: {
    color: '#A1A1AA',
    fontSize: 12,
    marginBottom: 6,
  },
  addrContactRow: {
    borderTopWidth: 1,
    borderTopColor: '#27272A',
    paddingTop: 8,
    marginBottom: 10,
  },
  addrContactText: {
    color: '#9CA3AF',
    fontSize: 11,
  },
  addrActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    flexWrap: 'wrap',
  },
  actionBtnOutline: {
    borderWidth: 1,
    borderColor: '#FACC15',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
  },
  actionBtnOutlineText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '700',
  },
  actionBtnEdit: {
    backgroundColor: '#27272A',
    borderWidth: 1,
    borderColor: '#3F3F46',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 6,
  },
  actionBtnEditText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  actionBtnDelete: {
    backgroundColor: '#2D1515',
    borderWidth: 1,
    borderColor: '#7F1D1D',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 6,
  },
  actionBtnDeleteText: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '700',
  },
  emptyAddrBox: {
    padding: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyAddrText: {
    color: '#71717A',
    fontSize: 13,
    marginBottom: 12,
  },
  emptyAddBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  emptyAddBtnText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '800',
  },
  formCloseBtn: {
    padding: 4,
  },
  formCloseX: {
    color: '#A1A1AA',
    fontSize: 18,
    fontWeight: '700',
  },
  formLabel: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 10,
    marginBottom: 6,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 8,
    flexWrap: 'wrap',
  },
  chipBtn: {
    backgroundColor: '#1E1E22',
    borderWidth: 1,
    borderColor: '#333338',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  chipBtnActive: {
    backgroundColor: '#FACC15',
    borderColor: '#FACC15',
  },
  chipBtnText: {
    color: '#D4D4D8',
    fontSize: 12,
    fontWeight: '700',
  },
  chipBtnTextActive: {
    color: '#000000',
    fontWeight: '800',
  },
  formInput: {
    backgroundColor: '#18181B',
    borderWidth: 1,
    borderColor: '#2E2E34',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: '#FFFFFF',
    fontSize: 13,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 14,
    marginBottom: 14,
    gap: 10,
  },
  checkboxBox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#71717A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxBoxChecked: {
    borderColor: '#FACC15',
    backgroundColor: '#FACC15',
  },
  checkboxCheckText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  checkboxLabel: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  formBtnRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 8,
    marginBottom: 10,
  },
  formCancelBtn: {
    flex: 1,
    backgroundColor: '#27272A',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  formCancelText: {
    color: '#D4D4D8',
    fontSize: 13,
    fontWeight: '700',
  },
  formSaveBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  formSaveText: {
    color: '#000000',
    fontSize: 13,
    fontWeight: '900',
  },
  modalDesc: {
    fontSize: 12,
    color: '#A1A1AA',
    marginBottom: 12,
    lineHeight: 18,
  },
  addrItem: {
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 10,
    marginBottom: 10,
    gap: 4,
  },
  addrLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  addrText: {
    fontSize: 12,
    color: '#A1A1AA',
  },
  supportBox: {
    backgroundColor: '#18181B',
    padding: 12,
    borderRadius: 10,
    gap: 6,
    marginBottom: 14,
  },
  supportLine: {
    fontSize: 13,
    color: '#E4E4E7',
  },
  policyTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
    marginTop: 8,
    marginBottom: 2,
  },
  policyText: {
    fontSize: 12,
    color: '#A1A1AA',
    lineHeight: 17,
    marginBottom: 6,
  },
  modalCloseBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  modalCloseText: {
    color: '#000000',
    fontSize: 14,
    fontWeight: '900',
  },
});
