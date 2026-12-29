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
import { LanguageTogglePill } from '../src/components/LanguageTogglePill';
import { useLanguage } from '../src/context/LanguageContext';
import { makeFontStyle } from '../src/theme/typography';

export default function PrivacyPolicyScreen() {
  const router = useRouter();
  const { tr } = useLanguage();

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
        <View style={styles.navRight}>
          <Text style={styles.navTitle} numberOfLines={1}>
            {tr('นโยบายความเป็นส่วนตัว (PDPA)', 'Privacy Policy (PDPA)')}
          </Text>
          <LanguageTogglePill compact />
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Intro Card */}
        <View style={styles.introCard}>
          <Text style={styles.introTitle}>
            {tr(
              'นโยบายความเป็นส่วนตัวและการคุ้มครองข้อมูลส่วนบุคคล (PDPA)',
              'Privacy Policy & Personal Data Protection (PDPA)'
            )}
          </Text>
          <Text style={styles.introDate}>
            {tr(
              'สอดคล้องตาม พ.ร.บ. คุ้มครองข้อมูลส่วนบุคคล พ.ศ. 2562 • ปรับปรุงล่าสุด ธันวาคม 2026',
              'Compliant with Thailand PDPA B.E. 2562 • Updated December 2026'
            )}
          </Text>
          <Text style={styles.introDesc}>
            {tr(
              'Dumri ยึดมั่นในการปกป้องสิทธิความเป็นส่วนตัวของท่าน เอกสารฉบับนี้ชี้แจงวิธีที่แพลตฟอร์มจัดเก็บ ประมวลผล ใช้ และปกป้องข้อมูลส่วนบุคคลของท่านอย่างโปร่งใสตามความเป็นจริง',
              'DUMRI is committed to protecting your privacy. This policy transparently explains how the platform collects, processes, uses, and safeguards your personal data.'
            )}
          </Text>
        </View>

        {/* Critical Security Clauses */}
        <View style={styles.privacyFeatureBox}>
          <Text style={styles.privacyFeatureTitle}>
            {tr(
              '🔒 นโยบายความมั่นคงปลอดภัยขั้นสูงเฉพาะของ Dumri',
              '🔒 DUMRI Enhanced Data Security Safeguards'
            )}
          </Text>

          {/* Feature 1: Encrypted Private KYC Bucket + Immediate Auto-Purge (Rule 16A) */}
          <View style={styles.featureItem}>
            <View style={styles.featureBadge}>
              <Text style={styles.featureBadgeText}>{tr('ลบอัตโนมัติ', 'Auto-Purge')}</Text>
            </View>
            <View style={styles.featureContent}>
              <Text style={styles.featureItemTitle}>
                {tr(
                  'รูปเอกสารยืนยันตัวตน (KYC) เข้ารหัสในพื้นที่ส่วนตัวและลบทิ้งอัตโนมัติทันทีหลังตรวจเสร็จ (Rule 16A)',
                  'Encrypted Private KYC Review & Immediate Auto-Purge (Rule 16A)'
                )}
              </Text>
              <Text style={styles.featureItemDesc}>
                {tr(
                  'ภาพถ่ายเอกสารยืนยันตัวตนของพาร์ทเนอร์ (บัตรประชาชน, ใบอนุญาตขับขี่, ทะเบียนรถ, สมุดบัญชีธนาคาร, รูปถ่ายยืนยันตัวตน) จะถูกอัปโหลดแบบเข้ารหัสในพื้นที่จัดเก็บส่วนตัว (Encrypted Private Bucket) เพื่อให้ผู้ดูแลระบบที่ได้รับสิทธิ์ใช้ตรวจสอบตัวตนเท่านั้น และ ',
                  'Partner KYC verification photos (national ID, driver license, vehicle registration, bank book, verification selfie) are encrypted in a strictly access-controlled private storage bucket solely for identity verification, and are '
                )}
                <Text style={styles.boldText}>
                  {tr(
                    'ระบบจะลบไฟล์ภาพเหล่านั้นทิ้งอย่างถาวรโดยอัตโนมัติทันทีที่ผู้ดูแลระบบอนุมัติหรือปฏิเสธคำขอ (หรือลบอัตโนมัติภายใน 14 วันหากคำขอถูกทิ้งค้างไว้)',
                    'automatically and permanently purged immediately upon admin approval or rejection (or automatically purged within 14 days if an application is abandoned)'
                  )}
                </Text>
                {tr(
                  ' โดยคงเหลือไว้เฉพาะสถานะการตรวจสอบและบันทึกความปลอดภัยที่ไม่มีไฟล์ภาพ',
                  ', retaining only non-image verification status and audit metadata.'
                )}
              </Text>
            </View>
          </View>

          {/* Feature 2: 3-Month Log Retention */}
          <View style={styles.featureItem}>
            <View style={[styles.featureBadge, { backgroundColor: '#DBEAFE' }]}>
              <Text style={[styles.featureBadgeText, { color: '#1E40AF' }]}>
                {tr('90 วัน', '90 Days')}
              </Text>
            </View>
            <View style={styles.featureContent}>
              <Text style={styles.featureItemTitle}>
                {tr(
                  'การจัดเก็บบันทึกประวัติการใช้งาน 3 เดือน (Log Retention Policy)',
                  '90-Day Log Retention & Automated Purge'
                )}
              </Text>
              <Text style={styles.featureItemDesc}>
                {tr(
                  'ระบบจัดเก็บ Log การเข้าใช้งาน (Access Logs, Authentication Logs, Transaction Logs, GPS Trace) ไว้เป็นระยะเวลา ',
                  'System access, authentication, transaction, and active-trip GPS logs are retained for '
                )}
                <Text style={styles.boldText}>{tr('3 เดือน (90 วัน)', '3 months (90 days)')}</Text>
                {tr(
                  ' ตามข้อกำหนดของ พ.ร.บ. คอมพิวเตอร์ฯ เมื่อพ้นระยะเวลา 90 วัน ระบบจะดำเนินการลบทำลายข้อมูลอย่างถาวรโดยอัตโนมัติ (Automated Purge)',
                  ' as required by the Computer Crime Act, after which records are permanently purged automatically.'
                )}
              </Text>
            </View>
          </View>

          {/* Feature 3: Expiry Watcher */}
          <View style={styles.featureItem}>
            <View style={[styles.featureBadge, { backgroundColor: '#FEE2E2' }]}>
              <Text style={[styles.featureBadgeText, { color: '#991B1B' }]}>
                {tr('แจ้งเตือน', 'Alert')}
              </Text>
            </View>
            <View style={styles.featureContent}>
              <Text style={styles.featureItemTitle}>
                {tr(
                  'ระบบแจ้งเตือนวันหมดอายุเอกสารไรเดอร์ไปยังผู้ดูแลระบบ',
                  'Automated Rider Credential Expiry Monitoring'
                )}
              </Text>
              <Text style={styles.featureItemDesc}>
                {tr(
                  'ระบบตรวจสอบวันหมดอายุของบัตรประชาชนและใบขับขี่ไรเดอร์อัตโนมัติทุกวัน เมื่อตรวจพบเอกสารหมดอายุ ระบบจะส่งสัญญาณเตือนไปยังผู้ดูแลระบบ (Admin Alert) ทันที เพื่อป้องกันไม่ให้มีผู้ขับขี่ที่ไม่มีใบอนุญาตถูกต้องออกรับงาน',
                  'Credential expiry dates are checked daily. If a driver license or ID expires, an automated Admin Alert is triggered immediately to suspend job dispatch until renewed credentials are verified.'
                )}
              </Text>
            </View>
          </View>
        </View>

        {/* Section 1: Types of Data Collected */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr('1. ข้อมูลส่วนบุคคลที่เราจัดเก็บ', '1. Personal Data We Collect')}
          </Text>
          <Text style={styles.subBullet}>
            • <Text style={styles.boldText}>{tr('ข้อมูลบัญชีผู้ใช้:', 'Account Information:')}</Text>{' '}
            {tr(
              'ชื่อ-นามสกุล, หมายเลขโทรศัพท์, อีเมล, รหัสผ่านที่เข้ารหัสด้วย bcrypt',
              'Full name, phone number, email address, and bcrypt-hashed password.'
            )}
          </Text>
          <Text style={styles.subBullet}>
            • <Text style={styles.boldText}>{tr('ข้อมูลตำแหน่ง (Location Data):', 'Location Data:')}</Text>{' '}
            {tr(
              'พิกัด GPS ขณะสั่งอาหาร เรียกรถ หรือจัดส่งพัสดุ เพื่อการนำทางและการคำนวณค่าจัดส่งตามระยะทางจริง',
              'GPS coordinates while ordering food, rides, or deliveries for accurate routing and distance-based pricing.'
            )}
          </Text>
          <Text style={styles.subBullet}>
            • <Text style={styles.boldText}>{tr('ข้อมูลธุรกรรม:', 'Transaction Data:')}</Text>{' '}
            {tr(
              'รายการคำสั่งซื้อ, ยอดชำระเงิน, หลักฐานสลิปโอนเงิน PromptPay และบัญชีธนาคารสำหรับรับเงินโอนพาร์ทเนอร์',
              'Order details, payment totals, PromptPay transfer slip verification proofs, and partner payout bank accounts.'
            )}
          </Text>
          <Text style={styles.subBullet}>
            • <Text style={styles.boldText}>{tr('ข้อมูลยืนยันตัวตน (KYC):', 'Identity Verification (KYC):')}</Text>{' '}
            {tr(
              'ภาพถ่ายเอกสารยืนยันตัวตนจะถูกเข้ารหัสใน Private Bucket เฉพาะช่วงรอตรวจสอบ และถูกลบทำลายอัตโนมัติทันทีหลังอนุมัติ/ปฏิเสธ (หรือภายใน 14 วันหากไม่ดำเนินการต่อ)',
              'KYC verification photos are encrypted in a private bucket strictly during identity review and automatically purged immediately after admin approval/rejection (or within 14 days if abandoned).'
            )}
          </Text>
        </View>

        {/* Section 2: Purposes */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr('2. วัตถุประสงค์ในการประมวลผลข้อมูล', '2. Purposes of Data Processing')}
          </Text>
          <Text style={styles.subBullet}>
            {tr(
              '• เพื่อดำเนินการจับคู่ออเดอร์ระหว่างลูกค้า ร้านค้า และไรเดอร์อย่างแม่นยำ',
              '• To match orders accurately between customers, partner stores, and riders.'
            )}
          </Text>
          <Text style={styles.subBullet}>
            {tr(
              '• เพื่อคำนวณระยะทางและค่าจัดส่งตามจริงอย่างเป็นธรรม (ส่งอาหาร/สินค้าร้านค้าและพัสดุมอเตอร์ไซค์เริ่ม 15 บาทตามตารางขั้นบันไดฐานข้อมูล, บริการเรียกรถมอเตอร์ไซค์เริ่ม 20 บาท และรถยนต์เริ่ม 35 บาท)',
              '• To calculate fair distance-based fees (food/store & motorcycle parcel delivery starting at ฿15 per database tiers; motorcycle rides from ฿20 and car rides from ฿35).'
            )}
          </Text>
          <Text style={styles.subBullet}>
            {tr(
              '• เพื่อรักษาความปลอดภัย ป้องกันการทุจริต และตรวจสอบข้อพิพาทผ่าน Audit Logs',
              '• To maintain platform safety, prevent fraud, and resolve disputes via Audit Logs.'
            )}
          </Text>
          <Text style={styles.subBullet}>
            {tr(
              '• เพื่อปฏิบัติตามกฎหมายและข้อบังคับที่เกี่ยวข้องในประเทศไทย',
              '• To comply with applicable Thai laws and regulatory obligations.'
            )}
          </Text>
        </View>

        {/* Section 3: User Rights */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr('3. สิทธิของท่านตามกฎหมาย PDPA', '3. Your Rights Under PDPA')}
          </Text>
          <Text style={styles.sectionParagraph}>
            {tr(
              'ท่านมีสิทธิในการขอเข้าถึง ขอรับสำเนา ขอแก้ไขข้อมูลส่วนบุคคลให้ถูกต้อง ขอให้ลบบัญชีหรือทำลายข้อมูลส่วนบุคคลได้ด้วยตนเองผ่านเมนูตั้งค่าบัญชี หรือติดต่อเจ้าหน้าที่คุ้มครองข้อมูลได้ที่ศูนย์ช่วยเหลือในแอปพลิเคชัน',
              'You have the right to access, obtain a copy of, rectify, object to processing, or permanently delete your account and personal data directly from Account Settings or by contacting our Data Protection Officer via the in-app Help Centre.'
            )}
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
    gap: 8,
  },
  navLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  navRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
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
    fontSize: 13.5,
    color: '#0F172A',
    flexShrink: 1,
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
