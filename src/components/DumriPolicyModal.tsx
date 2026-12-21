import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  SafeAreaView,
  Platform,
} from 'react-native';
import { makeFontStyle } from '../theme/typography';
import { DumriLogoWordmark, DumriTitleWord } from './CustomerGrabIcons';
import { PlatformSettingsService } from '../services/platformSettingsService';
import { RegulatoryComplianceService } from '../services/regulatoryComplianceService';
import { useAuth } from '../context/AuthContext';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';

export type PolicyTab = 'terms' | 'privacy';

interface DumriPolicyModalProps {
  visible: boolean;
  initialTab?: PolicyTab;
  onClose: () => void;
  onAccept?: () => void;
}

export function DumriPolicyModal({
  visible,
  initialTab = 'terms',
  onClose,
  onAccept,
}: DumriPolicyModalProps) {
  const sheetBottomPad = useSafeSheetPadding(16);
  const [activeTab, setActiveTab] = useState<PolicyTab>(initialTab);
  const { profile } = useAuth();
  const liveSettings = PlatformSettingsService.getSettingsSync();
  const gp1 = liveSettings.gp_tier_1_percent ?? 3;
  const gp2 = liveSettings.gp_tier_2_percent ?? 5;
  const gp3 = liveSettings.gp_tier_3_percent ?? 7;

  const handleAcceptWithConsentLog = () => {
    if (profile?.id) {
      RegulatoryComplianceService.recordLegalConsent({
        userId: profile.id,
        userRole: profile.role || 'customer',
        documentType: activeTab === 'privacy' ? 'pdpa_privacy_policy' : 'payment_agency_and_tos',
      }).catch(() => {});
    }
    if (onAccept) {
      onAccept();
    } else {
      onClose();
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent={true}
      onRequestClose={onClose}
    >
      <View style={styles.modalOverlay}>
        <SafeAreaView style={styles.modalContainer}>
          {/* Modal Header */}
          <View style={styles.modalHeader}>
            <View style={styles.headerTitleRow}>
              <DumriLogoWordmark size={24} />
              <Text style={styles.headerSubtitle}>
                {activeTab === 'terms' ? 'ข้อกำหนดการให้บริการ' : 'นโยบายความเป็นส่วนตัว (PDPA)'}
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.7}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* Tab Switcher */}
          <View style={styles.tabBar}>
            <TouchableOpacity
              style={[styles.tabItem, activeTab === 'terms' && styles.tabItemActive]}
              onPress={() => setActiveTab('terms')}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, activeTab === 'terms' && styles.tabTextActive]}>
                📜 ข้อกำหนดการให้บริการ
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabItem, activeTab === 'privacy' && styles.tabItemActive]}
              onPress={() => setActiveTab('privacy')}
              activeOpacity={0.8}
            >
              <Text style={[styles.tabText, activeTab === 'privacy' && styles.tabTextActive]}>
                🔒 นโยบายความเป็นส่วนตัว (PDPA)
              </Text>
            </TouchableOpacity>
          </View>

          {/* Scrollable Content */}
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={true}
          >
            {activeTab === 'terms' ? (
              /* ==================== TERMS OF SERVICE ==================== */
              <View style={styles.policyBody}>
                <View style={styles.introCard}>
                  <Text style={styles.introTitle}>ข้อกำหนดและเงื่อนไขการใช้บริการแพลตฟอร์ม Dumri</Text>
                  <Text style={styles.introDate}>ฉบับปรับปรุงล่าสุด: พฤศจิกายน 2026 • มีผลบังคับใช้ทันที</Text>
                  <Text style={styles.introDesc}>
                    ยินดีต้อนรับสู่ <Text style={styles.boldText}>Dumri Delivery & Mobility Platform</Text> ข้อกำหนดนี้มีผลผูกพันทางกฎหมายระหว่างผู้ใช้บริการ (ลูกค้า, ร้านค้าพาร์ทเนอร์, และไรเดอร์ผู้ให้บริการ) กับบริษัท ดำริ แพลตฟอร์ม จำกัด
                  </Text>
                </View>

                {/* Key Highlights Banner */}
                <View style={styles.highlightBanner}>
                  <Text style={styles.highlightBannerTitle}>⭐ สรุปสาระสำคัญตามธรรมาภิบาล Dumri (ห้ามเอาเปรียบทุกคน)</Text>
                  <View style={styles.highlightRow}>
                    <Text style={styles.highlightDot}>•</Text>
                    <Text style={styles.highlightText}>
                      <Text style={styles.boldText}>ค่าส่งเริ่มต้นที่เป็นธรรม:</Text> ส่งอาหารเริ่มต้น 15 บาท (0–1 กม. | 1.01–1.5 กม. +1฿/100 ม. | 1.51–2.5 กม. +1฿/200 ม. | 2.51–5.0 กม. +1฿/500 ม. ถึง 30฿ | 5.01–10 กม. +5฿/กม. | 10.01–15 กม. +7฿/กม. | &gt;15 กม. +10฿/กม.) | เรียกรถ/ฝากซื้อ/ส่งพัสดุ: มอเตอร์ไซค์เริ่มต้น 20 บาท (+5 บ./กม.), รถยนต์เริ่มต้น 35 บาท (+10 บ./กม.), ค่าบริการระบบ 2 บาท (ไรเดอร์รับค่ารอบ 100% ไม่หัก GP)
                    </Text>
                  </View>
                  <View style={styles.highlightRow}>
                    <Text style={styles.highlightDot}>•</Text>
                    <Text style={styles.highlightText}>
                      <Text style={styles.boldText}>เงื่อนไขการชำระเงินสด & พร้อมเพย์:</Text> งานรับ-ส่งผู้โดยสารไม่จำกัดเพดานยอดเงินสด ส่วนงานส่งอาหารและส่งของจำกัดเงินสดไม่เกิน 500 บาท ลูกค้าทุกคนรวมถึงลูกค้าใหม่สามารถเลือกชำระเงินสดไม่เกิน 500 บาท หรือพร้อมเพย์ QR ได้ทันที (ยกเว้นเบอร์ที่เคยถูกแบนและปลดแบนแบบบังคับพร้อมเพย์ QR)
                    </Text>
                  </View>
                  <View style={styles.highlightRow}>
                    <Text style={styles.highlightDot}>•</Text>
                    <Text style={styles.highlightText}>
                      <Text style={styles.boldText}>รอบการถอนเงินร้านค้า & ไรเดอร์:</Text> ถอนเงินในกระเป๋าได้ตลอดเวลาสำหรับยอดก่อนสรุปรายวัน (ยอดของวันนี้จะสามารถถอนได้ในวันพรุ่งนี้หลัง 00:00 น.) โดยไรเดอร์สามารถโยกค่ารอบวันนี้จากงานพร้อมเพย์เข้ากระเป๋าเครดิตได้ทันที (ฟรี 0฿) และต้องมีเครดิตไม่ติดลบ (≥ ฿0) จึงจะถอนเงินรายได้เข้าธนาคารได้
                    </Text>
                  </View>
                  <View style={styles.highlightRow}>
                    <Text style={styles.highlightDot}>•</Text>
                    <Text style={styles.highlightText}>
                      <Text style={styles.boldText}>ร้านค้า GP ขั้นบันไดปัจจุบัน ({gp1}% / {gp2}% / {gp3}%):</Text> คิดค่าบริการเฉพาะยอดค่าอาหารตามจำนวนออเดอร์สะสมต่อเดือน เริ่มต้นเดือนใหม่รีเซ็ตที่ {gp1}% เสมอ (ตรวจสอบประวัติอัตราค่าบริการย้อนหลังได้ในระบบ)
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
                  <Text style={styles.sectionHeading}>2. กฎการยกเลิกคำสั่งซื้อ และกรณีติดต่อลูกค้าปลายทางไม่ได้</Text>
                  <Text style={styles.sectionParagraph}>
                    2.1 <Text style={styles.boldText}>การยกเลิกออเดอร์:</Text> ลูกค้ายกเลิกได้เฉพาะก่อนที่ร้านค้าจะกด "รับออเดอร์" เท่านั้น หากร้านค้าหรือไรเดอร์ยกเลิกเองจะไม่มีการชดเชย (ไรเดอร์ยกเลิกต้องระบุเหตุผล) และหากร้านทำอาหารแล้วไรเดอร์ยกเลิก ระบบจะหาไรเดอร์ใหม่ไปรับงานแทนทันที
                  </Text>
                  <Text style={styles.sectionParagraph}>
                    2.2 <Text style={styles.boldText}>กรณีไรเดอร์ไปถึงจุดส่งแล้วติดต่อลูกค้าไม่ได้:</Text> บังคับไรเดอร์ต้องกดโทรหาลูกค้าอย่างน้อย 3 สาย และรอ ณ จุดส่งครบ 10 นาที (ระบบจับพิกัด GPS จริงหน้าบ้านลูกค้า) หากลูกค้ารับสายหรือมีหลักฐานในช่องแชทให้วางของไว้จุดที่ระบุ ไรเดอร์สามารถถ่ายรูปยืนยันจุดวางของแล้วจบงานได้ทันที แต่หากไม่รับสายและไม่แจ้งในแชท ไรเดอร์ต้องนำอาหารกลับไปคืนที่ร้านค้า (เมื่อมีพิกัด GPS กลับถึงร้านและถ่ายรูปคืนอาหารให้ร้านแล้ว ระบบจะแบนเบอร์ลูกค้า และแพลตฟอร์มจะโอนคืนเงินต้นทุนค่าอาหารที่ไรเดอร์สำรองจ่าย + จ่ายค่ารอบให้ไรเดอร์)
                  </Text>
                </View>

                {/* Section 3 */}
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionHeading}>3. บริการฝากซื้อของตลาด (Dumri Mart) & การถ่ายรูปส่งงาน</Text>
                  <Text style={styles.sectionParagraph}>
                    3.1 <Text style={styles.boldText}>การแจ้งยอดและชำระค่าสินค้า Mart:</Text> ไม่มีราคาสินค้าล่วงหน้าในแอป เมื่อไรเดอร์ไปถึงร้านค้า/ตลาด บังคับต้องถ่ายรูป "สินค้าจริงคู่กับป้าย QR พร้อมเพย์หน้าร้าน/แม่ค้า" ส่งในแชทแจ้งยอด เพื่อให้ลูกค้าตรวจสอบว่าชื่อบัญชีพร้อมเพย์ตรงกับชื่อร้านค้า/แม่ค้า และโอนค่าสินค้าตรงเข้าร้านค้าโดยไม่ผ่านแอป (ห้ามโอนเข้าบัญชีไรเดอร์เด็ดขาด) ส่วนค่าจัดส่งจ่ายให้ไรเดอร์เมื่อของถึงมือ หากไรเดอร์ทุจริตจะถูกแบนถาวร ดำเนินคดี และแพลตฟอร์มคืนเงินให้ลูกค้า
                  </Text>
                  <Text style={styles.sectionParagraph}>
                    3.2 <Text style={styles.boldText}>บังคับถ่ายรูปส่งงานทุกออเดอร์:</Text> ไรเดอร์ต้องถ่ายรูปยืนยันการส่งมอบงานทุกออเดอร์ 100% ก่อนปิดงาน
                  </Text>
                </View>

                {/* Section 4 */}
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionHeading}>4. คุณสมบัติและการตรวจสอบอายุเอกสารของไรเดอร์ (Rider Credential Expiry)</Text>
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

                {/* Section 5 */}
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionHeading}>5. สัญญาแต่งตั้งตัวแทนรับชำระเงินแทน (Payment Collection Agency) และการแยกเงินผ่านมือ</Text>
                  <Text style={styles.sectionParagraph}>
                    5.1 <Text style={styles.boldText}>ฐานะตัวแทนรับชำระเงินแทน:</Text> ร้านค้าพาร์ทเนอร์และไรเดอร์ตกลงแต่งตั้งให้บริษัท ดำริ แพลตฟอร์ม จำกัด ทำหน้าที่เป็น <Text style={styles.boldText}>ตัวแทนรับชำระเงินแทน (Payment Collection Agent)</Text> สำหรับคำสั่งซื้อที่ลูกค้าชำระผ่านพร้อมเพย์ QR เข้าบัญชีนิติบุคคลของแพลตฟอร์ม โดยยอดค่าอาหารสุทธิของร้านค้าและค่ารอบจัดส่งของไรเดอร์ถือเป็น <Text style={styles.boldText}>"เงินผ่านมือ" (Pass-Through Funds)</Text> มิใช่รายได้ของแพลตฟอร์ม และแพลตฟอร์มจะโอนส่งมอบให้แก่ร้านค้าและไรเดอร์ตามรอบถอนเงิน T+1 พร้อมเก็บสลิปและเลขที่อ้างอิงการโอนไว้เป็นหลักฐานทางบัญชีและภาษีอากรครบถ้วน
                  </Text>
                  <Text style={styles.sectionParagraph}>
                    5.2 <Text style={styles.boldText}>รายได้ค่าบริการจริงของแพลตฟอร์ม:</Text> แพลตฟอร์มรับรู้รายได้เฉพาะค่าบริการ GP และค่าธรรมเนียมระบบตามอัตราที่ประกาศไว้จริงเท่านั้น โดยร้านค้ายังคงเป็นผู้รับผิดชอบการรับรู้ยอดขายเต็มจำนวนและการยื่นภาษีของกิจการตนเองตามประมวลรัษฎากร
                  </Text>
                  <Text style={styles.sectionParagraph}>
                    5.3 <Text style={styles.boldText}>กฎการเงินกระเป๋าเครดิตไรเดอร์ วงเงินติดลบฉุกเฉิน และการหักกลบอัตโนมัติ:</Text> งานอาหารเงินสด (≤ 500 บาท) ร้านค้าไม่ต้องจับเงินสด ระบบจะหักค่าอาหารและค่าระบบลูกค้า (฿2) จากกระเป๋าเครดิตไรเดอร์เมื่อส่งสำเร็จ และกันวงเงินรวมทุกงานเงินสดที่ถือค้างในคิว ไรเดอร์ที่ผ่าน KYC ได้รับวงเงินติดลบฉุกเฉินเริ่มต้น <Text style={styles.boldText}>-300 บาท</Text> (เพิ่มเป็น <Text style={styles.boldText}>-500 บาท</Text> เมื่อวิ่งครบ 20 รอบ หรือตามที่แอดมินกำหนด) พร้อมสิทธิ์โยกค่ารอบวันนี้เข้าเครดิตทันที (ฟรี 0฿) เมื่อยอดเครดิตติดลบ ระบบจะ <Text style={styles.boldText}>หักกลบอัตโนมัติ (Auto-Offset)</Text> จากค่ารอบงานพร้อมเพย์ถัดไป หรือให้โอนคืนผ่าน QR พร้อมเพย์ (ขั้นต่ำ ฿1 ตรวจสลิปออโต้ 1–3 วิ) งดถอนเงินรายได้เข้าธนาคารจนกว่าเครดิตจะ ≥ ฿0 หากวงเงินเต็มจะงดรับงานเงินสดชั่วคราว (ยังรับงานพร้อมเพย์หักกลบได้) และหากค้างส่งเกิน <Text style={styles.boldText}>24 ชั่วโมง</Text> ระบบจะปิดปุ่มออนไลน์ ล็อกการรับงานทั้งหมด และไม่อนุญาตให้ลบบัญชีจนกว่าจะเคลียร์ยอดครบ
                  </Text>
                </View>

                {/* Section 6 */}
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionHeading}>6. เงื่อนไขเหรียญ DUMRI Coin (แต้มสะสมระบบปิด • Closed-Loop Loyalty Points)</Text>
                  <Text style={styles.sectionParagraph}>
                    6.1 เหรียญ DUMRI Coin จำกัดจำนวนสูงสุดทั้งระบบไม่เกิน <Text style={styles.boldText}>1,000,000 เหรียญ</Text> มอบให้สมาชิกที่สั่งซื้อครบตามเงื่อนไข (10 ออเดอร์ ยอด 200 บาทขึ้นไป = 1 เหรียญ) เพื่อ <Text style={styles.boldText}>ใช้เป็นส่วนลดแลกค่าส่ง/ค่าอาหาร และรับสิทธิพิเศษภายในแอปพลิเคชัน DUMRI เท่านั้น</Text> (โดยมีเพดานมูลค่าส่วนลดสูงสุดต่อเหรียญตามประกาศของแพลตฟอร์ม)
                  </Text>
                  <Text style={styles.sectionParagraph}>
                    6.2 <Text style={styles.boldText}>สถานะทางกฎหมาย:</Text> เหรียญ DUMRI Coin เป็น <Text style={styles.boldText}>แต้มสะสมระบบปิด (Closed-Loop Loyalty Points)</Text> <Text style={styles.boldText}>ไม่ใช่เงินอิเล็กทรอนิกส์ (e-Money) ไม่ใช่สินทรัพย์ดิจิทัล และไม่ใช่หุ้นหรือหลักทรัพย์</Text> ไม่สามารถแลกเปลี่ยนหรือขอคืนเป็นเงินสด และไม่สามารถโอนซื้อขายนอกแพลตฟอร์มได้
                  </Text>
                </View>

                {/* Section 7 */}
                <View style={styles.sectionBlock}>
                  <Text style={styles.sectionHeading}>7. บันทึกประวัติการใช้งานและหลักฐานทางอิเล็กทรอนิกส์ (Log 3 เดือน & เอกสารภาษี 5 ปี)</Text>
                  <Text style={styles.sectionParagraph}>
                    ระบบ Dumri จัดเก็บบันทึกประวัติการใช้งาน (Computer Log & GPS Trace) อย่างน้อย <Text style={styles.boldText}>90 วัน</Text> ตาม พ.ร.บ. คอมพิวเตอร์ฯ และจัดเก็บหลักฐานการบัญชี-ภาษี งบกระทบยอดเงินผ่านมือ และบันทึกการยินยอมสัญญาตัวแทนอย่างน้อย <Text style={styles.boldText}>5 ปี</Text> ตามประมวลรัษฎากร
                  </Text>
                </View>
              </View>
            ) : (
              /* ==================== PRIVACY POLICY (PDPA) ==================== */
              <View style={styles.policyBody}>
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
                  <Text style={styles.subBullet}>• เพื่อคำนวณระยะทางและค่าจัดส่งตามจริง (ส่งอาหารเริ่ม 15 บาท, มอเตอร์ไซค์เริ่ม 20 บาท และรถยนต์เริ่ม 35 บาท)</Text>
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
              </View>
            )}
          </ScrollView>

          {/* Modal Footer */}
          <View style={[styles.modalFooter, { paddingBottom: sheetBottomPad }]}>
            <TouchableOpacity
              style={styles.acceptButton}
              onPress={handleAcceptWithConsentLog}
              activeOpacity={0.85}
            >
              <Text style={styles.acceptButtonText}>รับทราบและยอมรับนโยบาย Dumri</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'flex-end',
  },
  modalContainer: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '92%',
    height: '92%',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  headerSubtitle: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '700',
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#F8FAFC',
    padding: 6,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 8,
  },
  tabItem: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  tabItemActive: {
    backgroundColor: '#FFFFFF',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 2,
  },
  tabText: {
    fontSize: 13,
    color: '#64748B',
    ...makeFontStyle('600', 'thai'),
  },
  tabTextActive: {
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
  },
  scrollArea: {
    flex: 1,
    backgroundColor: '#FFFFFF',
  },
  scrollContent: {
    padding: 20,
    paddingBottom: 40,
  },
  policyBody: {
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
  modalFooter: {
    padding: 16,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  acceptButton: {
    backgroundColor: '#FACC15',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#EAB308',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 3,
  },
  acceptButtonText: {
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('800', 'thai'),
  },
});
