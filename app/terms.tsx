import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { DumriLogoWordmark } from '../src/components/CustomerGrabIcons';
import { makeFontStyle } from '../src/theme/typography';

export default function TermsOfServiceScreen() {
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
        <Text style={styles.navTitle}>ข้อกำหนดการให้บริการ</Text>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.content}>
        {/* Intro Card */}
        <View style={styles.introCard}>
          <Text style={styles.introTitle}>ข้อกำหนดและเงื่อนไขการใช้บริการแพลตฟอร์ม Dumri</Text>
          <Text style={styles.introDate}>ฉบับปรับปรุงล่าสุด: พฤศจิกายน 2026 • มีผลบังคับใช้ทันที</Text>
          <Text style={styles.introDesc}>
            ยินดีต้อนรับสู่ <Text style={styles.boldText}>Dumri Delivery & Mobility Platform</Text> ข้อกำหนดนี้มีผลผูกพันทางกฎหมายระหว่างผู้ใช้บริการ (ลูกค้า, ร้านค้าพาร์ทเนอร์, และไรเดอร์ผู้ให้บริการ) กับบริษัท ดำริ แพลตฟอร์ม จำกัด
          </Text>
        </View>

        {/* Highlight Banner */}
        <View style={styles.highlightBanner}>
          <Text style={styles.highlightBannerTitle}>⭐ สรุปสาระสำคัญตามธรรมภิบาล Dumri</Text>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>ค่าส่งอาหารเริ่มต้นที่เป็นธรรม:</Text> ส่งอาหารเริ่มต้น 15 บาท (0–1 กม.), 1.01–1.5 กม. บวก 1 บาททุก 100 เมตร (ถึง 20 บาท), 1.51–2.5 กม. บวก 1 บาททุก 200 เมตร (ถึง 25 บาท), 2.51–5.0 กม. บวก 1 บาททุก 500 เมตร (ถึง 30 บาท), 5.01–10 กม. +5 บ./กม., 10.01–15 กม. +7 บ./กม., เกิน 15 กม. +10 บ./กม., ค่าบริการระบบ 2 บาท (ไรเดอร์รับค่ารอบ 100% ไม่หัก GP)
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>บริการเรียกรถ ฝากซื้อของ และพัสดุด่วน:</Text> มอเตอร์ไซค์เริ่ม 20 บาท (1 กม. แรก +5 บ./กม.), รถยนต์เริ่ม 35 บาท (1 กม. แรก +10 บ./กม.)
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>สิทธิของลูกค้า:</Text> ลูกค้าสามารถกดยกเลิกออเดอร์ได้ทันที โดยไม่มีค่าธรรมเนียม ตราบใดที่ร้านอาหารยังไม่ได้กดรับออเดอร์
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>ไรเดอร์รับค่าส่ง 100%:</Text> แพลตฟอร์มไม่หัก GP จากค่ารอบของไรเดอร์ พร้อมระบบเบิกถอนเงิน On-Demand ได้ทุกวัน
            </Text>
          </View>
          <View style={styles.highlightRow}>
            <Text style={styles.highlightDot}>•</Text>
            <Text style={styles.highlightText}>
              <Text style={styles.boldText}>ร้านค้า GP ขั้นบันได (5% / 7% / 10%):</Text> คิดค่าบริการตามยอดสั่งซื้อสะสมต่อเดือนอย่างโปร่งใส
            </Text>
          </View>
        </View>

        {/* Section 1 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>1. ขอบเขตการให้บริการในระบบ Dumri</Text>
          <Text style={styles.sectionParagraph}>
            แพลตฟอร์ม Dumri ให้บริการระบบเชื่อมต่อเทคโนโลยี ได้แก่:
          </Text>
          <Text style={styles.subBullet}>1.1 <Text style={styles.boldText}>Dumri Food:</Text> สั่งอาหารและเครื่องดื่มจากร้านค้าพาร์ทเนอร์ในพื้นที่</Text>
          <Text style={styles.subBullet}>1.2 <Text style={styles.boldText}>Dumri Ride (Bike / Car):</Text> เรียกรถจักรยานยนต์และรถยนต์เพื่อการเดินทางอย่างปลอดภัย</Text>
          <Text style={styles.subBullet}>1.3 <Text style={styles.boldText}>Dumri Express:</Text> จัดส่งพัสดุด่วน เอกสาร และสิ่งของชิ้นใหญ่</Text>
          <Text style={styles.subBullet}>1.4 <Text style={styles.boldText}>Dumri Mart:</Text> บริการฝากซื้อสินค้าตลาดสดและของอุปโภคบริโภค</Text>
        </View>

        {/* Section 2 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>2. การยกเลิกคำสั่งซื้อและการคืนเงิน</Text>
          <Text style={styles.sectionParagraph}>
            2.1 ลูกค้ามีสิทธิขอยกเลิกคำสั่งซื้ออาหารได้ด้วยตนเองผ่านแอปพลิเคชัน ในขั้นตอนก่อนที่ร้านอาหารจะกด "รับออเดอร์" (สถานะ: กำลังส่งคำสั่งซื้อ รอร้านอาหารยืนยัน)
          </Text>
          <Text style={styles.sectionParagraph}>
            2.2 เมื่อร้านอาหารเริ่มดำเนินการประกอบอาหารแล้ว ลูกค้าจะไม่สามารถยกเลิกคำสั่งซื้อฝ่ายเดียวได้ เว้นแต่กรณีเกิดเหตุสุดวิสัยหรือได้รับการยินยอมจากฝ่ายบริการลูกค้า
          </Text>
        </View>

        {/* Section 3 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>3. คุณสมบัติและการตรวจสอบอายุเอกสารของไรเดอร์ (Rider Credential Expiry)</Text>
          <View style={styles.noticeBoxWarning}>
            <Text style={styles.noticeBoxTitle}>⚠️ มาตรการตรวจสอบวันหมดอายุเอกสารไรเดอร์</Text>
            <Text style={styles.noticeBoxText}>
              ไรเดอร์ผู้ให้บริการทุกคนต้องถือใบอนุญาตขับขี่และบัตรประจำตัวประชาชนที่ถูกต้องตามกฎหมาย และยังไม่หมดอายุตลอดระยะเวลาการให้บริการบนแพลตฟอร์ม
            </Text>
            <Text style={styles.noticeBoxText}>
              <Text style={styles.boldText}>เมื่อบัตรหรือใบขับขี่หมดอายุ:</Text> ระบบจะส่งสัญญาณแจ้งเตือนอัตโนมัติไปยังผู้ดูแลระบบ (Admin Alert) ทันที เพื่อดำเนินการระงับสิทธิ์การรับงานชั่วคราว จนกว่าไรเดอร์จะยื่นเอกสารที่ต่ออายุเรียบร้อย ทั้งนี้เพื่อความปลอดภัยสูงสุดของผู้โดยสาร ลูกค้า และความถูกต้องตามกฎหมายจราจรทางบก
            </Text>
          </View>
        </View>

        {/* Section 4 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>4. บันทึกประวัติการใช้งานและหลักฐานทางอิเล็กทรอนิกส์ (Log 3 เดือน)</Text>
          <Text style={styles.sectionParagraph}>
            ระบบ Dumri จัดเก็บบันทึกประวัติการใช้งาน (Computer Log & Audit Records) ธุรกรรมทางการเงิน และข้อมูลพิกัด GPS ขณะให้บริการ เป็นระยะเวลา <Text style={styles.boldText}>3 เดือน (90 วัน)</Text> ตามพระราชบัญญัติว่าด้วยการกระทำความผิดเกี่ยวกับคอมพิวเตอร์ เพื่อการตรวจสอบความปลอดภัยและความโปร่งใส
          </Text>
        </View>

        {/* Section 5 */}
        <View style={styles.sectionBlock}>
          <Text style={styles.sectionHeading}>5. สิทธิและความเป็นส่วนตัวของเอกสาร (KYC Tokenization)</Text>
          <Text style={styles.sectionParagraph}>
            เอกสารยืนยันตัวตนทั้งหมดถูกเข้ารหัสเป็นรหัสความปลอดภัย (Token Code) และไม่จัดเก็บเป็นไฟล์ภาพดิบบนเซิร์ฟเวอร์ส่วนกลาง ท่านสามารถศึกษารายละเอียดเพิ่มเติมได้ใน <Text style={styles.linkText} onPress={() => router.push('/privacy')}>นโยบายความเป็นส่วนตัว (PDPA)</Text>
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
