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

export default function TermsOfServiceScreen() {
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
            {tr('ข้อกำหนดการให้บริการ', 'Terms of Service')}
          </Text>
          <LanguageTogglePill compact />
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Intro Card */}
        <View style={styles.introCard}>
          <Text style={styles.introTitle}>
            {tr(
              'ข้อกำหนดและเงื่อนไขการใช้บริการแพลตฟอร์ม Dumri',
              'DUMRI Platform Terms and Conditions of Service'
            )}
          </Text>
          <Text style={styles.introDate}>
            {tr(
              'ฉบับปรับปรุงล่าสุด: ธันวาคม 2026 • มีผลบังคับใช้ทันที',
              'Last Updated: December 2026 • Effective Immediately'
            )}
          </Text>
          <Text style={styles.introDesc}>
            {tr('ยินดีต้อนรับสู่ ', 'Welcome to ')}
            <Text style={styles.boldText}>Dumri Delivery & Mobility Platform</Text>
            {tr(
              ' ข้อกำหนดนี้มีผลผูกพันทางกฎหมายระหว่างผู้ใช้บริการ (ลูกค้า, ร้านค้าพาร์ทเนอร์, และไรเดอร์ผู้ให้บริการ) กับแพลตฟอร์ม DUMRI (ดำริ)',
              '. These terms form a legally binding agreement between users (Customers, Partner Merchants, and Riders) and DUMRI Platform.'
            )}
          </Text>
        </View>

        {/* Highlight Banner */}
        <View style={styles.highlightBanner}>
          <Text style={styles.highlightBannerTitle}>
            {tr('⭐ สรุปสาระสำคัญตามธรรมาภิบาล Dumri', '⭐ Key Principles of DUMRI Fair Governance')}
          </Text>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>
                {tr('ค่าส่งอาหารเริ่มต้นที่เป็นธรรม:', 'Fair Food Delivery Pricing:')}
              </Text>{' '}
              {tr(
                'ส่งอาหารเริ่มต้น 15 บาท (0–1 กม.), 1.01–1.5 กม. +1฿/100 ม. (ถึง 20฿), 1.51–2.5 กม. +1฿/200 ม. (ถึง 25฿), 2.51–5.0 กม. +1฿/500 ม. (ถึง 30฿), 5.01–10 กม. +5฿/กม., 10.01–15 กม. +7฿/กม., เกิน 15 กม. +10฿/กม. และค่าระบบเริ่มต้น 2 บาท',
                'Food delivery starts at ฿15 (0–1 km), scaling smoothly across 7 transparent distance tiers, with platform fee starting at ฿2.'
              )}
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>
                {tr('บริการเรียกรถและส่งพัสดุด่วน:', 'Rides & Express Parcel:')}
              </Text>{' '}
              {tr(
                'พัสดุมอเตอร์ไซค์ 7 ช่วง เริ่มต้น 15 บาท (ฟรี ≤ 20 กก., เกิน +5฿/กก.), พัสดุรถยนต์เริ่ม 35 บาท (+10฿/กม., เกิน 20 กก. +5฿/กก.), ซัก-อบผ้า 7 ช่วง × 2 ขา (เริ่ม 15฿/ขา) + ค่าบริการคนซัก 25฿ (ซัก-อบ) / 35฿ (ซัก-อบ-พับ) + ค่าระบบ 2฿/ฝั่ง (GP ค่าตู้/ซองน้ำยา 0%), และเรียกรถมอเตอร์ไซค์เริ่ม 20 บาท (+5฿/กม.) / รถยนต์เริ่ม 35 บาท (+10฿/กม.)',
                'Motorcycle Express Parcel uses 7 tiers starting at ฿15 (free ≤ 20 kg, +฿5/kg); Car Parcel starts at ฿35 (+฿10/km, >20 kg +฿5/kg); Laundry uses 7 tiers × 2 legs (from ฿15/leg) + washer service ฿25 (wash-dry) / ฿35 (wash-dry-fold) + ฿2 platform fee/side (0% GP on machine coins/sachets); Passenger Ride Motorcycle starts at ฿20 (+฿5/km) / Car starts at ฿35 (+฿10/km).'
              )}
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>
                {tr('สิทธิการยกเลิกของลูกค้า (Rule #26):', 'Customer Pre-Acceptance Cancellation (Rule #26):')}
              </Text>{' '}
              {tr(
                'ลูกค้าสามารถกดยกเลิกออเดอร์ได้ทันทีโดยไม่มีค่าธรรมเนียมตราบใดที่ร้านค้ายังไม่ได้กดรับออเดอร์ (หากชำระผ่านพร้อมเพย์แล้ว ระบบจะสร้างคำขอคืนเงินให้แอดมินโอนคืนอัตโนมัติ)',
                'Customers may cancel free of charge anytime before the store accepts the order (paid PromptPay orders automatically create an admin refund request).'
              )}
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>
                {tr('ไรเดอร์รับค่าส่ง 100%:', 'Riders Keep 100% of Delivery Fare:')}
              </Text>{' '}
              {tr(
                'แพลตฟอร์มไม่หัก GP จากค่ารอบของไรเดอร์ พร้อมระบบเบิกถอนเงินได้สะดวกตามรอบสรุปรายวัน',
                'DUMRI charges 0% GP on rider delivery fares, with daily settled payout withdrawals.'
              )}
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>
                {tr('ร้านค้า GP ยุติธรรมเริ่มต้น 3% (3% / 7% / 10%):', 'Fair Merchant GP Starting at 3% (3% / 7% / 10%):')}
              </Text>{' '}
              {tr(
                'คิดค่าบริการตามโครงสร้างขั้นบันไดของแพลตฟอร์มอย่างโปร่งใส ขายราคาเท่าหน้าร้าน ไม่บวกเพิ่ม',
                'Transparent tiered commission starting at 3% so merchants sell at true dine-in prices.'
              )}
            </Text>
          </View>
        </View>

        {/* Section 1 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr('1. ขอบเขตการให้บริการในระบบ Dumri', '1. Scope of DUMRI Platform Services')}
          </Text>
          <Text style={styles.sectionParagraph}>
            {tr('แพลตฟอร์ม Dumri ให้บริการระบบเชื่อมต่อเทคโนโลยี ได้แก่:', 'DUMRI connects local communities across the following services:')}
          </Text>
          <Text style={styles.subBullet}>
            1.1 <Text style={styles.boldText}>Dumri Food:</Text>{' '}
            {tr('สั่งอาหาร เครื่องดื่ม ของสด ของชำ และวัสดุอุปกรณ์จากร้านค้าพาร์ทเนอร์ในพื้นที่ (เดลิเวอรี และรับเองที่ร้าน)', 'Order food, drinks, fresh produce, groceries, and hardware from local partner stores (Delivery & Self Pick-up).')}
          </Text>
          <Text style={styles.subBullet}>
            1.2 <Text style={styles.boldText}>Dumri Ride (Bike / Car):</Text>{' '}
            {tr('เรียกรถจักรยานยนต์และรถยนต์เพื่อการเดินทางอย่างปลอดภัย', 'Motorcycle and car ride-hailing services.')}
          </Text>
          <Text style={styles.subBullet}>
            1.3 <Text style={styles.boldText}>Dumri Express & Laundry:</Text>{' '}
            {tr('จัดส่งพัสดุด่วน เอกสาร สิ่งของ และบริการรับ-ส่งซักอบผ้า', 'Express parcel delivery and laundry pickup/return.')}
          </Text>
        </View>

        {/* Section 2 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr('2. การยกเลิกคำสั่งซื้อและการคืนเงิน', '2. Order Cancellation & Refund Policy')}
          </Text>
          <Text style={styles.sectionParagraph}>
            {tr(
              '2.1 ลูกค้ามีสิทธิขอยกเลิกคำสั่งซื้ออาหารได้ด้วยตนเองผ่านแอปพลิเคชัน ในขั้นตอนก่อนที่ร้านอาหารจะกด "รับออเดอร์" โดยหากเป็นออเดอร์ที่ชำระเงินผ่านพร้อมเพย์ QR แล้ว ระบบจะคืนสต็อกสินค้าและส่งคำขอคืนเงินให้ผู้ดูแลระบบโอนเงินคืนโดยอัตโนมัติ',
              '2.1 Customers may cancel an order directly in the app at any point before the store taps "Accept Order". For paid PromptPay QR orders cancelled pre-acceptance, the system automatically restores item stock and queues a refund request for admin transfer.'
            )}
          </Text>
          <Text style={styles.sectionParagraph}>
            {tr(
              '2.2 เมื่อร้านอาหารกดรับออเดอร์และเริ่มประกอบอาหารแล้ว ลูกค้าจะไม่สามารถยกเลิกคำสั่งซื้อฝ่ายเดียวได้ เว้นแต่กรณีเกิดเหตุสุดวิสัยหรือได้รับการประสานงานจากฝ่ายบริการลูกค้า',
              '2.2 Once a restaurant accepts and begins preparing an order, unilateral customer cancellation is disabled except in verified force-majeure cases handled by Customer Support.'
            )}
          </Text>
        </View>

        {/* Section 3 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr(
              '3. คุณสมบัติและการตรวจสอบอายุเอกสารของไรเดอร์ (Rider Credential Expiry)',
              '3. Rider Qualifications & Credential Expiry Monitoring'
            )}
          </Text>
          <View style={styles.noticeBoxWarning}>
            <Text style={styles.noticeBoxTitle}>
              {tr('⚠️ มาตรการตรวจสอบวันหมดอายุเอกสารไรเดอร์', '⚠️ Automated Credential Expiry Enforcement')}
            </Text>
            <Text style={styles.noticeBoxText}>
              {tr(
                'ไรเดอร์ผู้ให้บริการทุกคนต้องถือใบอนุญาตขับขี่และบัตรประจำตัวประชาชนที่ถูกต้องตามกฎหมาย และยังไม่หมดอายุตลอดระยะเวลาการให้บริการบนแพลตฟอร์ม',
                'All active riders must maintain a valid, non-expired government ID card and driver license throughout their service on the platform.'
              )}
            </Text>
            <Text style={styles.noticeBoxText}>
              <Text style={styles.boldText}>
                {tr('เมื่อบัตรหรือใบขับขี่หมดอายุ:', 'Upon Document Expiry:')}
              </Text>{' '}
              {tr(
                'ระบบจะส่งสัญญาณแจ้งเตือนอัตโนมัติไปยังผู้ดูแลระบบ (Admin Alert) ทันที เพื่อดำเนินการระงับสิทธิ์การรับงานชั่วคราว จนกว่าไรเดอร์จะยื่นเอกสารที่ต่ออายุเรียบร้อย ทั้งนี้เพื่อความปลอดภัยสูงสุดของผู้โดยสารและลูกค้า',
                'The system automatically triggers an Admin Alert to suspend job dispatch until renewed credentials are submitted and verified.'
              )}
            </Text>
          </View>
        </View>

        {/* Section 4 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr(
              '4. บันทึกประวัติการใช้งานและหลักฐานทางอิเล็กทรอนิกส์ (Log 3 เดือน)',
              '4. Electronic Logs & 90-Day Retention'
            )}
          </Text>
          <Text style={styles.sectionParagraph}>
            {tr(
              'ระบบ Dumri จัดเก็บบันทึกประวัติการใช้งาน (Computer Log & Audit Records) ธุรกรรมทางการเงิน และข้อมูลพิกัด GPS ขณะให้บริการ เป็นระยะเวลา ',
              'DUMRI retains computer usage logs, audit records, financial ledger entries, and active-delivery GPS traces for '
            )}
            <Text style={styles.boldText}>{tr('3 เดือน (90 วัน)', '3 months (90 days)')}</Text>
            {tr(
              ' ตามพระราชบัญญัติว่าด้วยการกระทำความผิดเกี่ยวกับคอมพิวเตอร์ เพื่อการตรวจสอบความปลอดภัยและความโปร่งใส',
              ' in compliance with the Thai Computer Crime Act for security auditing and dispute transparency.'
            )}
          </Text>
        </View>

        {/* Section 5: Rule 16A KYC Storage Accuracy */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>
            {tr(
              '5. การจัดเก็บและลบทำลายภาพเอกสารยืนยันตัวตนอัตโนมัติ (KYC Auto-Purge — Rule 16A)',
              '5. Encrypted KYC Review & Immediate Auto-Purge (Rule 16A)'
            )}
          </Text>
          <Text style={styles.sectionParagraph}>
            {tr(
              'ภาพถ่ายเอกสารยืนยันตัวตน (KYC) จะถูกจัดเก็บแบบเข้ารหัสในพื้นที่ส่วนตัว (Encrypted Private Bucket) เพื่อใช้ตรวจสอบตัวตนโดยผู้ดูแลระบบที่ได้รับอนุญาตเท่านั้น และระบบจะลบทำลายไฟล์ภาพออกจากเซิร์ฟเวอร์โดยอัตโนมัติทันทีที่ผู้ดูแลระบบอนุมัติหรือปฏิเสธคำขอ (หรือลบอัตโนมัติภายใน 14 วันหากคำขอถูกทิ้งค้างไว้) ท่านสามารถศึกษารายละเอียดเพิ่มเติมได้ใน ',
              'KYC identity verification photos are encrypted in a private storage bucket strictly for authorized admin identity review and are automatically purged immediately after admin approval or rejection (or within 14 days if an application is abandoned). For full details, please review our '
            )}
            <Text style={styles.linkText} onPress={() => router.push('/privacy')}>
              {tr('นโยบายความเป็นส่วนตัว (PDPA)', 'Privacy Policy (PDPA)')}
            </Text>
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
  linkText: {
    color: '#2563EB',
    textDecorationLine: 'underline',
    ...makeFontStyle('700', 'thai'),
  },
  highlightBanner: {
    backgroundColor: '#FEF9C3',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#FACC15',
    gap: 8,
  },
  highlightBannerTitle: {
    fontSize: 14,
    color: '#854D0E',
    marginBottom: 4,
    ...makeFontStyle('800', 'thai'),
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  highlightDot: {
    fontSize: 14,
    color: '#CA8A04',
    lineHeight: 20,
  },
  highlightText: {
    flex: 1,
    fontSize: 12.5,
    color: '#713F12',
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
  noticeBoxWarning: {
    backgroundColor: '#FFFBEB',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#FDE68A',
    gap: 6,
    marginTop: 4,
  },
  noticeBoxTitle: {
    fontSize: 13.5,
    color: '#B45309',
    ...makeFontStyle('800', 'thai'),
  },
  noticeBoxText: {
    fontSize: 12.5,
    color: '#92400E',
    lineHeight: 19,
    ...makeFontStyle('400', 'thai'),
  },
});
