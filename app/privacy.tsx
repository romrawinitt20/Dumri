import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { DumriLogoWordmark } from '../src/components/CustomerGrabIcons';
import { makeFontStyle } from '../src/theme/typography';

export default function PrivacyPolicyScreen() {
  const router = useRouter();

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
      {/* Top Header Navbar */}
      <View style={styles.navbar}>
        <View style={styles.navLeft}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace('/');
          }}
            activeOpacity={0.7}
          >
            <Text style={styles.backArrow}>←</Text>
          </TouchableOpacity>
          <DumriLogoWordmark size={24} />
        </View>
        <Text style={styles.navTitle}>นโยบายความเป็นส่วนตัว (PDPA)</Text>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Intro Card */}
        <View style={styles.introCard}>
          <Text style={styles.introTitle}>นโยบายความเป็นส่วนตัวและการคุ้มครองข้อมูลส่วนบุคคล (PDPA)</Text>
          <Text style={styles.introDate}>สอดคล้องตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562 • ปรับปรุง พฤศจิกายน 2026</Text>
          <Text style={styles.introDesc}>
            Dumri ยึดมั่นในการปกป้องสิทธิความเป็นส่วนตัวของท่าน เอกสารฉบับนี้ชี้แจงวิธีที่แพลตฟอร์มจัดเก็บ ประมวลผล ใช้ และปกป้องข้อมูลส่วนบุคคลของท่าน
          </Text>
        </View>

        {/* Critical Security Clauses */}
        <View style={styles.privacyFeatureBox}>
          <Text style={styles.privacyFeatureTitle}>🔒 นโยบายความมั่นคงปลอดภัยขั้นสูงเฉพาะของ Dumri</Text>

          {/* Feature 1: No Raw Image Storage */}
          <View style={styles.featureItem}>
            <View style={styles.featureBadge}>
              <Text style={styles.featureBadgeText}>รหัสเข้ารหัส</Text>
            </View>
            <View style={styles.featureContent}>
              <Text style={styles.featureItemTitle}>
                รูปเอกสารยืนยันตัวตนถูกจัดเก็บเป็นรหัส (Zero-Raw-Image Tokenization)
              </Text>
              <Text style={styles.featureItemDesc}>
                ภาพถ่ายเอกสารยืนยันตัวตน (บัตรประจำตัวประชาชน, ใบอนุญาตขับขี่, ทะเบียนรถ, สมุดบัญชีธนาคาร) <Text style={styles.boldText}>จะไม่ถูกจัดเก็บเป็นไฟล์ภาพดิบบนเซิร์ฟเวอร์ส่วนกลาง</Text> โดยระบบจะแปลงข้อมูลภาพเป็น "รหัสความปลอดภัยเข้ารหัส" (Cryptographic Token เช่น DMR-KYC-SHA256) ทันทีที่กระบวนการตรวจสอบเสร็จสิ้น เพื่อป้องกันการรั่วไหลและการคัดลอกภาพเอกสารโดยเด็ดขาด
              </Text>
            </View>
          </View>

          {/* Feature 2: 3-Month Log Retention */}
          <View style={styles.featureItem}>
            <View style={[styles.featureBadge, { backgroundColor: '#DBEAFE' }]}>
              <Text style={[styles.featureBadgeText, { color: '#1E40AF' }]}>90 วัน</Text>
            </View>
            <View style={styles.featureContent}>
              <Text style={styles.featureItemTitle}>
                การจัดเก็บบันทึกประวัติการใช้งาน 3 เดือน (Log Retention Policy)
              </Text>
              <Text style={styles.featureItemDesc}>
                ระบบจัดเก็บ Log การเข้าใช้งาน (Access Logs, Authentication Logs, Transaction Logs, GPS Trace) ไว้เป็นระยะเวลา <Text style={styles.boldText}>3 เดือน (90 วัน)</Text> ตามข้อกำหนดของ พ.ร.บ. คอมพิวเตอร์ฯ เมื่อพ้นระยะเวลา 90 วัน ระบบจะดำเนินการลบทำลายข้อมูลอย่างถาวรโดยอัตโนมัติ (Automated Purge)
              </Text>
            </View>
          </View>

          {/* Feature 3: Expiry Watcher */}
          <View style={styles.featureItem}>
            <View style={[styles.featureBadge, { backgroundColor: '#FEE2E2' }]}>
              <Text style={[styles.featureBadgeText, { color: '#991B1B' }]}>แจ้งเตือน</Text>
            </View>
            <View style={styles.featureContent}>
              <Text style={styles.featureItemTitle}>
                ระบบแจ้งเตือนวันหมดอายุเอกสารไรเดอร์ไปยังผู้ดูแลระบบ
              </Text>
              <Text style={styles.featureItemDesc}>
                ระบบตรวจสอบวันหมดอายุของบัตรประชาชนและใบขับขี่ไรเดอร์อัตโนมัติทุกวัน เมื่อตรวจพบเอกสารหมดอายุ ระบบจะส่งสัญญาณเตือนไปยังผู้ดูแลระบบ (Admin Alert) ทันที เพื่อป้องกันไม่ให้มีผู้ขับขี่ที่ไม่มีใบอนุญาตถูกต้องออกรับงาน
              </Text>
            </View>
          </View>
        </View>

        {/* Section 1: Types of Data Collected */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>1. ข้อมูลส่วนบุคคลที่เราจัดเก็บ</Text>
          <Text style={styles.subBullet}>• <Text style={styles.boldText}>ข้อมูลบัญชีผู้ใช้:</Text> ชื่อ-นามสกุล, หมายเลขโทรศัพท์, อีเมล, รหัสผ่านที่เข้ารหัส</Text>
          <Text style={styles.subBullet}>• <Text style={styles.boldText}>ข้อมูลตำแหน่ง (Location Data):</Text> พิกัด GPS ขณะสั่งอาหาร เรียกรถ หรือจัดส่งพัสดุ เพื่อการนำทางและการคำนวณค่าจัดส่งที่แม่นยำ</Text>
          <Text style={styles.subBullet}>• <Text style={styles.boldText}>ข้อมูลธุรกรรม:</Text> รายการคำสั่งซื้อ, ยอดชำระเงิน, สลิปโอนเงิน PromptPay, บัญชีธนาคารสำหรับรับเงินโอน</Text>
          <Text style={styles.subBullet}>• <Text style={styles.boldText}>ข้อมูลยืนยันตัวตน (KYC):</Text> เลขประจำตัวประชาชนและใบขับขี่ที่ถูกเข้ารหัสเป็น Token ไม่จัดเก็บไฟล์รูปภาพต้นฉบับ</Text>
        </View>

        {/* Section 2: Purposes */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>2. วัตถุประสงค์ในการประมวลผลข้อมูล</Text>
          <Text style={styles.subBullet}>• เพื่อดำเนินการจับคู่ออเดอร์ระหว่างลูกค้า ร้านค้า และไรเดอร์</Text>
          <Text style={styles.subBullet}>• เพื่อคำนวณระยะทางและค่าจัดส่งตามจริง (ส่งอาหารเริ่ม 15 บาทตามขั้นบันไดฐานข้อมูล, บริการเรียกรถ/ฝากซื้อ/ส่งพัสดุมอเตอร์ไซค์เริ่ม 20 บาท และรถยนต์เริ่ม 35 บาท)</Text>
          <Text style={styles.subBullet}>• เพื่อรักษาความปลอดภัย ป้องกันการทุจริต และตรวจสอบข้อพิพาทผ่าน Audit Logs</Text>
          <Text style={styles.subBullet}>• เพื่อปฏิบัติตามกฎหมายที่เกี่ยวข้องในประเทศไทย</Text>
        </View>

        {/* Section 3: User Rights */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>3. สิทธิของท่านตามกฎหมาย PDPA</Text>
          <Text style={styles.sectionParagraph}>
            ท่านมีสิทธิในการขอเข้าถึง ขอรับสำเนา ขอแก้ไขข้อมูลส่วนบุคคลให้ถูกต้อง ขอให้ลบหรือทำลายข้อมูล และคัดค้านการประมวลผลข้อมูลของท่านตามที่กฎหมายกำหนด โดยสามารถติดต่อเจ้าหน้าที่คุ้มครองข้อมูลได้ที่เมนูสนับสนุนในแอปพลิเคชัน
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  navbar: {
    height: 56,
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  navLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: {
    fontSize: 16,
    color: '#0F172A',
    fontWeight: '700',
  },
  navTitle: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('700', 'thai'),
  },
  container: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  content: {
    padding: 20,
    paddingBottom: 40,
    gap: 20,
  },
  introCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  introTitle: {
    fontSize: 16,
    color: '#0F172A',
    marginBottom: 4,
    ...makeFontStyle('800', 'thai'),
  },
  introDate: {
    fontSize: 11.5,
    color: '#94A3B8',
    marginBottom: 8,
    ...makeFontStyle('500', 'thai'),
  },
  introDesc: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 20,
    ...makeFontStyle('400', 'thai'),
  },
  boldText: {
    color: '#0F172A',
    ...makeFontStyle('700', 'thai'),
  },
  privacyFeatureBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 16,
  },
  privacyFeatureTitle: {
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
  },
  featureItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  featureBadge: {
    backgroundColor: '#FEF08A',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  featureBadgeText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800', 'thai'),
  },
  featureContent: {
    flex: 1,
    gap: 3,
  },
  featureItemTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('700', 'thai'),
  },
  featureItemDesc: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 18,
    ...makeFontStyle('400', 'thai'),
  },
  sectionBlock: {
    gap: 8,
  },
  sectionHeading: {
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
  },
  sectionParagraph: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 20,
    ...makeFontStyle('400', 'thai'),
  },
  subBullet: {
    fontSize: 12.5,
    color: '#475569',
    lineHeight: 19,
    paddingLeft: 8,
    ...makeFontStyle('400', 'thai'),
  },
});
