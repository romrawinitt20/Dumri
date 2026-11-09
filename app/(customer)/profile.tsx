import React, { useState } from 'react';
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
} from 'react-native';
import { useRouter } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import type { AppRole } from '../../src/types/database.types';

export default function CustomerProfileScreen() {
  const router = useRouter();
  const { profile, signOut, loginAsDemo } = useAuth();
  const [activeModal, setActiveModal] = useState<string | null>(null);

  const handleSwitchRole = async (role: AppRole) => {
    setActiveModal(null);
    await loginAsDemo(role);
    switch (role) {
      case 'merchant':
        router.replace('/(merchant)');
        break;
      case 'rider':
        router.replace('/(rider)');
        break;
      case 'admin':
        router.replace('/(admin)');
        break;
      case 'customer':
      default:
        router.replace('/(customer)');
        break;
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
        <TouchableOpacity style={styles.headerLogoutBtn} onPress={signOut}>
          <Text style={{ fontSize: 18 }}>🚪</Text>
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

        {/* Quick Role Switcher Card */}
        <View style={styles.switchRoleCard}>
          <Text style={styles.switchRoleTitle}>⚡ สลับบทบาทเพื่อทดสอบระบบ</Text>
          <Text style={styles.switchRoleSub}>
            คลิกเลือกบทบาทเพื่อสลับหน้าการใช้งานได้ทันที
          </Text>

          <View style={styles.roleGrid}>
            <TouchableOpacity
              style={styles.roleBtn}
              onPress={() => handleSwitchRole('merchant')}
            >
              <Text style={styles.roleBtnIcon}>🏪</Text>
              <Text style={styles.roleBtnText}>ร้านค้า</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.roleBtn}
              onPress={() => handleSwitchRole('rider')}
            >
              <Text style={styles.roleBtnIcon}>🛵</Text>
              <Text style={styles.roleBtnText}>ไรเดอร์</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.roleBtn}
              onPress={() => handleSwitchRole('admin')}
            >
              <Text style={styles.roleBtnIcon}>👑</Text>
              <Text style={styles.roleBtnText}>แอดมิน</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Menu Links */}
        <View style={styles.menuCard}>
          <TouchableOpacity
            style={styles.menuRow}
            onPress={() => setActiveModal('address')}
          >
            <Text style={styles.menuText}>📍 ที่อยู่จัดส่งของฉัน (2 แห่ง)</Text>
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
            <Text style={styles.modalTitle}>📍 ที่อยู่จัดส่งของฉัน</Text>
            <View style={styles.addrItem}>
              <Text style={styles.addrLabel}>🏠 คอนโด (ค่าเริ่มต้น)</Text>
              <Text style={styles.addrText}>
                คอนโด ลิฟวิง อารีย์ ซอย 1, แขวงสามเสนใน, เขตพญาไท, กทม. (ห้อง 804)
              </Text>
            </View>
            <View style={styles.addrItem}>
              <Text style={styles.addrLabel}>🏢 ที่ทำงาน (ออฟฟิศ)</Text>
              <Text style={styles.addrText}>
                อาคารเอสพี ทาวเวอร์ ถ.พหลโยธิน สามเสนใน พญาไท กทม. (ชั้น 12)
              </Text>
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
    marginBottom: 8,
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
