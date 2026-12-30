import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import type { VisualGuideIllustrationKind } from '../constants/appVisualUserGuide';
import { makeFontStyle } from '../theme/typography';

interface Props {
  kind: VisualGuideIllustrationKind;
  activeStep: 1 | 2 | 3 | 4;
  onSelectStep?: (step: 1 | 2 | 3 | 4) => void;
  lang?: 'th' | 'en';
}

interface PinCoord {
  step: 1 | 2 | 3 | 4;
  x: number;
  y: number;
}

const PIN_POSITIONS: Record<VisualGuideIllustrationKind, PinCoord[]> = {
  // Customer (8)
  customer_home: [
    { step: 1, x: 244, y: 40 },
    { step: 2, x: 86, y: 74 },
    { step: 3, x: 160, y: 126 },
    { step: 4, x: 160, y: 174 },
  ],
  customer_shop: [
    { step: 1, x: 242, y: 46 },
    { step: 2, x: 108, y: 92 },
    { step: 3, x: 218, y: 118 },
    { step: 4, x: 160, y: 186 },
  ],
  customer_cart_multishop: [
    { step: 1, x: 224, y: 66 },
    { step: 2, x: 116, y: 112 },
    { step: 3, x: 196, y: 156 },
    { step: 4, x: 160, y: 196 },
  ],
  customer_checkout: [
    { step: 1, x: 108, y: 66 },
    { step: 2, x: 124, y: 114 },
    { step: 3, x: 218, y: 146 },
    { step: 4, x: 160, y: 188 },
  ],
  customer_order_tracking: [
    { step: 1, x: 120, y: 60 },
    { step: 2, x: 188, y: 108 },
    { step: 3, x: 104, y: 162 },
    { step: 4, x: 222, y: 192 },
  ],
  customer_passenger_ride: [
    { step: 1, x: 112, y: 64 },
    { step: 2, x: 114, y: 132 },
    { step: 3, x: 206, y: 132 },
    { step: 4, x: 160, y: 188 },
  ],
  customer_ride_parcel: [
    { step: 1, x: 128, y: 60 },
    { step: 2, x: 112, y: 128 },
    { step: 3, x: 216, y: 128 },
    { step: 4, x: 160, y: 190 },
  ],
  customer_laundry: [
    { step: 1, x: 124, y: 66 },
    { step: 2, x: 186, y: 112 },
    { step: 3, x: 106, y: 160 },
    { step: 4, x: 222, y: 184 },
  ],
  customer_sos_emergency: [
    { step: 1, x: 120, y: 64 },
    { step: 2, x: 112, y: 108 },
    { step: 3, x: 208, y: 148 },
    { step: 4, x: 160, y: 190 },
  ],
  customer_community_services: [
    { step: 1, x: 116, y: 92 },
    { step: 2, x: 204, y: 66 },
    { step: 3, x: 114, y: 144 },
    { step: 4, x: 196, y: 188 },
  ],
  customer_volunteer_sos: [
    { step: 1, x: 120, y: 68 },
    { step: 2, x: 208, y: 104 },
    { step: 3, x: 114, y: 148 },
    { step: 4, x: 196, y: 190 },
  ],
  customer_account: [
    { step: 1, x: 196, y: 74 },
    { step: 2, x: 114, y: 126 },
    { step: 3, x: 114, y: 158 },
    { step: 4, x: 208, y: 190 },
  ],
  // Rider (9)
  rider_job_board: [
    { step: 1, x: 224, y: 48 },
    { step: 2, x: 116, y: 100 },
    { step: 3, x: 216, y: 132 },
    { step: 4, x: 160, y: 186 },
  ],
  rider_wallets: [
    { step: 1, x: 108, y: 74 },
    { step: 2, x: 212, y: 74 },
    { step: 3, x: 160, y: 126 },
    { step: 4, x: 160, y: 178 },
  ],
  rider_pickup: [
    { step: 1, x: 198, y: 72 },
    { step: 2, x: 106, y: 118 },
    { step: 3, x: 214, y: 146 },
    { step: 4, x: 160, y: 190 },
  ],
  rider_dropoff_chat: [
    { step: 1, x: 120, y: 68 },
    { step: 2, x: 214, y: 102 },
    { step: 3, x: 120, y: 146 },
    { step: 4, x: 178, y: 192 },
  ],
  rider_unreachable_rule26: [
    { step: 1, x: 112, y: 66 },
    { step: 2, x: 206, y: 98 },
    { step: 3, x: 122, y: 142 },
    { step: 4, x: 196, y: 186 },
  ],
  rider_passenger_ride: [
    { step: 1, x: 112, y: 72 },
    { step: 2, x: 208, y: 102 },
    { step: 3, x: 120, y: 146 },
    { step: 4, x: 186, y: 190 },
  ],
  rider_laundry_2leg: [
    { step: 1, x: 110, y: 74 },
    { step: 2, x: 216, y: 92 },
    { step: 3, x: 110, y: 142 },
    { step: 4, x: 196, y: 186 },
  ],
  rider_volunteer_sos: [
    { step: 1, x: 116, y: 68 },
    { step: 2, x: 210, y: 104 },
    { step: 3, x: 114, y: 148 },
    { step: 4, x: 192, y: 190 },
  ],
  rider_profile_kyc: [
    { step: 1, x: 104, y: 70 },
    { step: 2, x: 198, y: 106 },
    { step: 3, x: 124, y: 152 },
    { step: 4, x: 204, y: 190 },
  ],
  // Merchant (7)
  merchant_hub: [
    { step: 1, x: 116, y: 46 },
    { step: 2, x: 160, y: 88 },
    { step: 3, x: 112, y: 146 },
    { step: 4, x: 220, y: 184 },
  ],
  merchant_orders: [
    { step: 1, x: 160, y: 58 },
    { step: 2, x: 106, y: 102 },
    { step: 3, x: 218, y: 132 },
    { step: 4, x: 160, y: 186 },
  ],
  merchant_menu_stock: [
    { step: 1, x: 160, y: 58 },
    { step: 2, x: 106, y: 94 },
    { step: 3, x: 186, y: 134 },
    { step: 4, x: 226, y: 178 },
  ],
  merchant_laundry: [
    { step: 1, x: 160, y: 58 },
    { step: 2, x: 108, y: 106 },
    { step: 3, x: 216, y: 136 },
    { step: 4, x: 160, y: 188 },
  ],
  merchant_wallet_insights: [
    { step: 1, x: 218, y: 46 },
    { step: 2, x: 116, y: 86 },
    { step: 3, x: 206, y: 124 },
    { step: 4, x: 160, y: 178 },
  ],
  merchant_profile_pos: [
    { step: 1, x: 116, y: 74 },
    { step: 2, x: 216, y: 106 },
    { step: 3, x: 116, y: 146 },
    { step: 4, x: 202, y: 186 },
  ],
  merchant_staff_rbac: [
    { step: 1, x: 160, y: 66 },
    { step: 2, x: 114, y: 114 },
    { step: 3, x: 206, y: 152 },
    { step: 4, x: 152, y: 192 },
  ],
};

function getThemeHeader(kind: VisualGuideIllustrationKind): {
  bg: string;
  fg: string;
  title: string;
} {
  switch (kind) {
    case 'customer_home':
      return { bg: '#FACC15', fg: '#0F172A', title: 'Dumri' };
    case 'customer_shop':
      return { bg: '#0F172A', fg: '#FFFFFF', title: 'หน้าร้านค้า' };
    case 'customer_cart_multishop':
      return { bg: '#FACC15', fg: '#0F172A', title: 'ตะกร้า • พ่วง 5 ร้าน' };
    case 'customer_checkout':
      return { bg: '#FACC15', fg: '#0F172A', title: 'ยืนยัน & ชำระเงิน' };
    case 'customer_order_tracking':
      return { bg: '#FFFFFF', fg: '#0F172A', title: 'ติดตามออเดอร์สด' };
    case 'customer_passenger_ride':
      return { bg: '#FACC15', fg: '#0F172A', title: 'เรียกรถรับ-ส่งคน' };
    case 'customer_ride_parcel':
      return { bg: '#FACC15', fg: '#0F172A', title: 'ส่งพัสดุ Express' };
    case 'customer_laundry':
      return { bg: '#0284C7', fg: '#FFFFFF', title: 'ซัก-อบผ้า 2 ขา' };
    case 'customer_sos_emergency':
      return { bg: '#DC2626', fg: '#FFFFFF', title: 'ฉุกเฉิน SOS กู้ชีพ' };
    case 'customer_community_services':
      return { bg: '#0F172A', fg: '#FACC15', title: 'ชุมชน • ตัวกลาง 0฿' };
    case 'customer_volunteer_sos':
      return { bg: '#B91C1C', fg: '#FFFFFF', title: 'ช่าง & อาสากู้ชีพ' };
    case 'customer_account':
      return { bg: '#0F172A', fg: '#FACC15', title: 'บัญชี & เหรียญดำริ' };
    case 'rider_job_board':
      return { bg: '#0F172A', fg: '#FACC15', title: 'Dumri Rider' };
    case 'rider_wallets':
      return { bg: '#0F172A', fg: '#FACC15', title: 'กระเป๋าเงิน 2 ระบบ' };
    case 'rider_pickup':
      return { bg: '#0F172A', fg: '#FFFFFF', title: 'นำทางเข้ารับของ' };
    case 'rider_dropoff_chat':
      return { bg: '#15803D', fg: '#FFFFFF', title: 'ส่งมอบ & แชทรูป' };
    case 'rider_unreachable_rule26':
      return { bg: '#DC2626', fg: '#FFFFFF', title: 'กฎข้อ 26 • คืนร้าน' };
    case 'rider_passenger_ride':
      return { bg: '#0F172A', fg: '#FACC15', title: 'งานรับ-ส่งผู้โดยสาร' };
    case 'rider_laundry_2leg':
      return { bg: '#0284C7', fg: '#FFFFFF', title: 'งานซักผ้า 2 ขา' };
    case 'rider_volunteer_sos':
      return { bg: '#991B1B', fg: '#FFFFFF', title: 'อาสา SOS • สิทธิ์ไรเดอร์' };
    case 'rider_profile_kyc':
      return { bg: '#0F172A', fg: '#FFFFFF', title: 'โปรไฟล์ & รถ 2 คัน' };
    case 'merchant_hub':
      return { bg: '#FFFFFF', fg: '#0F172A', title: 'Dumri Merchant' };
    case 'merchant_orders':
      return { bg: '#FFFFFF', fg: '#0F172A', title: 'คิวคำสั่งซื้อ' };
    case 'merchant_menu_stock':
      return { bg: '#FFFFFF', fg: '#0F172A', title: 'เมนู & สต็อก' };
    case 'merchant_laundry':
      return { bg: '#0284C7', fg: '#FFFFFF', title: 'โหมดร้านซัก-อบผ้า' };
    case 'merchant_wallet_insights':
      return { bg: '#0F172A', fg: '#FACC15', title: 'กระเป๋า & เชิงลึก' };
    case 'merchant_profile_pos':
      return { bg: '#FFFFFF', fg: '#0F172A', title: 'ข้อมูลร้าน & POS' };
    case 'merchant_staff_rbac':
      return { bg: '#0F172A', fg: '#FACC15', title: 'พนักงาน & PIN' };
  }
}

function renderScreenContent(kind: VisualGuideIllustrationKind) {
  switch (kind) {
    case 'customer_home':
      return (
        <G>
          {/* GPS Map Box */}
          <Rect x={66} y={56} width={188} height={42} rx={8} fill="#E0F2FE" stroke="#7DD3FC" strokeWidth={1} />
          <Path d="M68 82 Q125 62 175 80 T252 66" stroke="#FFFFFF" strokeWidth={4} fill="none" />
          <Circle cx={154} cy={74} r={6} fill="#DC2626" />
          <Circle cx={154} cy={74} r={2.2} fill="#FFFFFF" />
          <Rect x={74} y={62} width={88} height={14} rx={7} fill="#FFFFFF" />
          <SvgText x={80} y={72} fontSize={7.2} fontWeight="700" fill="#0F172A">📍 ขยับหมุดหน้าบ้าน</SvgText>
          {/* 4 Service Tiles */}
          <Rect x={66} y={104} width={44} height={38} rx={8} fill="#FEF9C3" stroke="#FACC15" strokeWidth={1} />
          <Rect x={114} y={104} width={44} height={38} rx={8} fill="#EFF6FF" stroke="#BFDBFE" strokeWidth={1} />
          <Rect x={162} y={104} width={44} height={38} rx={8} fill="#F0FDF4" stroke="#BBF7D0" strokeWidth={1} />
          <Rect x={210} y={104} width={44} height={38} rx={8} fill="#E0F2FE" stroke="#7DD3FC" strokeWidth={1} />
          <SvgText x={88} y={122} fontSize={12} textAnchor="middle">🛵</SvgText>
          <SvgText x={88} y={135} fontSize={7} fontWeight="700" fill="#0F172A" textAnchor="middle">อาหาร</SvgText>
          <SvgText x={136} y={122} fontSize={12} textAnchor="middle">🚗</SvgText>
          <SvgText x={136} y={135} fontSize={7} fontWeight="700" fill="#0F172A" textAnchor="middle">เรียกรถ</SvgText>
          <SvgText x={184} y={122} fontSize={12} textAnchor="middle">📦</SvgText>
          <SvgText x={184} y={135} fontSize={7} fontWeight="700" fill="#0F172A" textAnchor="middle">พัสดุ</SvgText>
          <SvgText x={232} y={122} fontSize={12} textAnchor="middle">🧺</SvgText>
          <SvgText x={232} y={135} fontSize={7} fontWeight="700" fill="#0F172A" textAnchor="middle">ซัก-อบ</SvgText>
          {/* Compact Dropdown Filter */}
          <Rect x={66} y={149} width={188} height={24} rx={7} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1.2} />
          <SvgText x={74} y={164} fontSize={7.8} fontWeight="700" fill="#334155">หมวด: อาหาร • ของสด • ชำ • วัสดุ ▾</SvgText>
          {/* Store List Preview */}
          <Rect x={66} y={180} width={188} height={28} rx={8} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <Rect x={72} y={185} width={22} height={18} rx={4} fill="#FEF08A" />
          <Rect x={100} y={187} width={92} height={6} rx={3} fill="#CBD5E1" />
          <Rect x={100} y={196} width={60} height={5} rx={2.5} fill="#E2E8F0" />
          <Rect x={206} y={188} width={42} height={12} rx={6} fill="#DCFCE7" />
          <SvgText x={227} y={196.5} fontSize={6.8} fontWeight="800" fill="#15803D" textAnchor="middle">เริ่ม ฿15</SvgText>
        </G>
      );

    case 'customer_shop':
      return (
        <G>
          <Rect x={62} y={50} width={196} height={32} fill="#1E293B" />
          <Circle cx={236} cy={62} r={8} fill="#FFFFFF" />
          <SvgText x={236} y={65} fontSize={8} fontWeight="900" fill="#0F172A" textAnchor="middle">?</SvgText>
          <SvgText x={72} y={71} fontSize={8.5} fontWeight="800" fill="#FFFFFF">ครัวอร่อย • ★ 4.9</SvgText>
          {/* Mode Toggle */}
          <Rect x={66} y={88} width={90} height={20} rx={6} fill="#FACC15" />
          <Rect x={160} y={88} width={94} height={20} rx={6} fill="#F1F5F9" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={111} y={101} fontSize={7.3} fontWeight="800" fill="#0F172A" textAnchor="middle">🛵 เดลิเวอรี</SvgText>
          <SvgText x={207} y={101} fontSize={7.3} fontWeight="700" fill="#334155" textAnchor="middle">🛍️ รับเอง ฟรี ฿0</SvgText>
          {/* Auto Pre-order Banner */}
          <Rect x={66} y={114} width={188} height={26} rx={7} fill="#FEF2F2" stroke="#FCA5A5" strokeWidth={1} />
          <SvgText x={74} y={125} fontSize={7.2} fontWeight="800" fill="#DC2626">📅 ร้านปิดอยู่ • สลับเป็น "สั่งล่วงหน้า" อัตโนมัติ</SvgText>
          <SvgText x={74} y={135} fontSize={6.8} fill="#991B1B">เลือกเวลานัดรับวันนี้ / พรุ่งนี้ ได้เลย</SvgText>
          {/* Menu Rows */}
          <Rect x={66} y={146} width={188} height={26} rx={7} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <Rect x={72} y={151} width={22} height={16} rx={4} fill="#FDE68A" />
          <SvgText x={100} y={158} fontSize={7.5} fontWeight="700" fill="#0F172A">ข้าวกะเพรา + ไข่ดาว</SvgText>
          <SvgText x={100} y={167} fontSize={7} fontWeight="800" fill="#15803D">฿60</SvgText>
          <Rect x={226} y={152} width={20} height={14} rx={7} fill="#FACC15" />
          <SvgText x={236} y={162} fontSize={9} fontWeight="900" fill="#0F172A" textAnchor="middle">+</SvgText>
          {/* Sticky Cart Bar */}
          <Rect x={66} y={180} width={188} height={26} rx={10} fill="#0F172A" />
          <Circle cx={82} cy={193} r={8} fill="#FACC15" />
          <SvgText x={82} y={196} fontSize={7.5} fontWeight="900" fill="#0F172A" textAnchor="middle">2</SvgText>
          <SvgText x={98} y={196} fontSize={8} fontWeight="800" fill="#FFFFFF">ดูตะกร้า • ฿120</SvgText>
          <Rect x={198} y={185} width={48} height={16} rx={8} fill="#FACC15" />
          <SvgText x={222} y={196} fontSize={7} fontWeight="900" fill="#0F172A" textAnchor="middle">สั่งเลย →</SvgText>
        </G>
      );

    case 'customer_cart_multishop':
      return (
        <G>
          {/* Add Shop Banner */}
          <Rect x={66} y={56} width={188} height={28} rx={8} fill="#FEF9C3" stroke="#FACC15" strokeWidth={1.2} />
          <SvgText x={74} y={69} fontSize={7.6} fontWeight="800" fill="#854D0E">พ่วงได้สูงสุด 5 ร้าน (≤ 5 กม.)</SvgText>
          <Rect x={190} y={61} width={58} height={18} rx={9} fill="#0F172A" />
          <SvgText x={219} y={73} fontSize={6.8} fontWeight="800" fill="#FACC15" textAnchor="middle">+ เลือกร้าน</SvgText>
          {/* Route Sequence */}
          <Rect x={66} y={90} width={188} height={48} rx={8} fill="#F8FAFC" stroke="#E2E8F0" strokeWidth={1} />
          <Line x1={78} y1={104} x2={78} y2={126} stroke="#0F172A" strokeWidth={1.5} strokeDasharray="2 2" />
          <Circle cx={78} cy={104} r={5} fill="#0F172A" />
          <SvgText x={78} y={107} fontSize={6.5} fontWeight="800" fill="#FACC15" textAnchor="middle">1</SvgText>
          <SvgText x={89} y={107} fontSize={7.4} fontWeight="700" fill="#0F172A">ร้านที่ 1 • ค่าส่งหลัก</SvgText>
          <SvgText x={246} y={107} fontSize={7.4} fontWeight="800" fill="#15803D" textAnchor="end">฿15</SvgText>
          <Circle cx={78} cy={124} r={5} fill="#16A34A" />
          <SvgText x={78} y={127} fontSize={6.5} fontWeight="800" fill="#FFFFFF" textAnchor="middle">2</SvgText>
          <SvgText x={89} y={127} fontSize={7.4} fontWeight="700" fill="#0F172A">ร้านที่ 2 • ห่าง 0.6 กม.</SvgText>
          <SvgText x={246} y={127} fontSize={7.4} fontWeight="800" fill="#15803D" textAnchor="end">+฿5</SvgText>
          {/* Fee Formula Box */}
          <Rect x={66} y={144} width={188} height={32} rx={8} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={74} y={157} fontSize={7.2} fontWeight="700" fill="#334155">ค่าระบบครั้งเดียว</SvgText>
          <SvgText x={246} y={157} fontSize={7.2} fontWeight="800" fill="#0F172A" textAnchor="end">฿2</SvgText>
          <SvgText x={74} y={169} fontSize={7} fill="#64748B">ร้าน 2 ≤ 1 กม. +฿5 | เกิน +฿5/กม.</SvgText>
          {/* Proceed CTA */}
          <Rect x={66} y={182} width={188} height={24} rx={10} fill="#FACC15" />
          <SvgText x={160} y={197} fontSize={8.2} fontWeight="900" fill="#0F172A" textAnchor="middle">ไปยืนยันคำสั่งซื้อ →</SvgText>
        </G>
      );

    case 'customer_checkout':
      return (
        <G>
          {/* Pin & Time */}
          <Rect x={66} y={55} width={188} height={28} rx={7} fill="#F8FAFC" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={74} y={67} fontSize={7.3} fontWeight="800" fill="#0F172A">📍 บ้าน / ที่พัก • ⚡ สั่งทันที</SvgText>
          <SvgText x={74} y={77} fontSize={6.6} fill="#64748B">ตรวจหมุดและหมายเหตุก่อนยืนยัน</SvgText>
          {/* Payment Choice */}
          <Rect x={66} y={89} width={92} height={34} rx={8} fill="#EFF6FF" stroke="#0284C7" strokeWidth={1.3} />
          <SvgText x={112} y={104} fontSize={7.5} fontWeight="800" fill="#0369A1" textAnchor="middle">PromptPay QR</SvgText>
          <SvgText x={112} y={115} fontSize={6.6} fill="#0369A1" textAnchor="middle">ใบเดียวจบ • SHA-256</SvgText>
          <Rect x={162} y={89} width={92} height={34} rx={8} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={208} y={104} fontSize={7.5} fontWeight="800" fill="#0F172A" textAnchor="middle">💵 เงินสด</SvgText>
          <SvgText x={208} y={115} fontSize={6.6} fill="#64748B" textAnchor="middle">ไม่เกิน ฿500</SvgText>
          {/* Coin Discount */}
          <Rect x={66} y={129} width={188} height={26} rx={8} fill="#FFFBEB" stroke="#FACC15" strokeWidth={1.2} />
          <Circle cx={80} cy={142} r={7} fill="#EAB308" />
          <SvgText x={80} y={145} fontSize={8} fontWeight="900" fill="#FFFFFF" textAnchor="middle">D</SvgText>
          <SvgText x={92} y={145} fontSize={7.3} fontWeight="800" fill="#854D0E">ใช้เหรียญดำริแลกส่วนลด</SvgText>
          <Rect x={222} y={136} width={24} height={12} rx={6} fill="#16A34A" />
          <Circle cx={240} cy={142} r={4.5} fill="#FFFFFF" />
          {/* Drop-off Mode */}
          <Rect x={66} y={161} width={90} height={20} rx={6} fill="#F1F5F9" />
          <Rect x={160} y={161} width={94} height={20} rx={6} fill="#DCFCE7" stroke="#16A34A" strokeWidth={1} />
          <SvgText x={111} y={174} fontSize={7} fontWeight="700" fill="#475569" textAnchor="middle">รับกับมือ</SvgText>
          <SvgText x={207} y={174} fontSize={7} fontWeight="800" fill="#15803D" textAnchor="middle">ฝากวาง (รูปแชท)</SvgText>
          {/* Pay Button */}
          <Rect x={66} y={186} width={188} height={22} rx={10} fill="#FACC15" />
          <SvgText x={160} y={200} fontSize={8} fontWeight="900" fill="#0F172A" textAnchor="middle">ยืนยันคำสั่งซื้อ</SvgText>
        </G>
      );

    case 'customer_order_tracking':
      return (
        <G>
          {/* Status Header */}
          <Rect x={66} y={54} width={188} height={26} rx={7} fill="#FEF9C3" stroke="#FACC15" strokeWidth={1} />
          <SvgText x={74} y={66} fontSize={7.3} fontWeight="800" fill="#854D0E">🛵 ไรเดอร์กำลังนำส่ง • LIVE</SvgText>
          <SvgText x={74} y={75} fontSize={6.5} fill="#713F12">นับเวลาเตรียมอาหารซิงก์ตรงร้าน</SvgText>
          {/* Proximity Map */}
          <Rect x={66} y={85} width={188} height={58} rx={8} fill="#E2E8F0" stroke="#CBD5E1" strokeWidth={1} />
          <Path d="M84 128 Q130 100 175 112 T236 96" stroke="#10B981" strokeWidth={4} fill="none" strokeLinecap="round" />
          <Circle cx={84} cy={128} r={5} fill="#0F172A" />
          <Circle cx={166} cy={111} r={9} fill="#FACC15" stroke="#0F172A" strokeWidth={1.6} />
          <SvgText x={166} y={114} fontSize={8} textAnchor="middle">🛵</SvgText>
          <Circle cx={236} cy={96} r={5} fill="#DC2626" />
          <Rect x={72} y={90} width={72} height={13} rx={6.5} fill="#0F172A" />
          <SvgText x={108} y={99} fontSize={6.2} fontWeight="800" fill="#FACC15" textAnchor="middle">ใกล้ถึง ≤ 300 ม.</SvgText>
          {/* Isolated Chat & Call */}
          <Rect x={66} y={149} width={91} height={28} rx={7} fill="#EFF6FF" stroke="#93C5FD" strokeWidth={1} />
          <SvgText x={111} y={162} fontSize={7.2} fontWeight="800" fill="#0369A1" textAnchor="middle">💬 แชท/โทร ร้านค้า</SvgText>
          <SvgText x={111} y={171} fontSize={6} fill="#0284C7" textAnchor="middle">แยกห้อง 100%</SvgText>
          <Rect x={163} y={149} width={91} height={28} rx={7} fill="#DCFCE7" stroke="#86EFAC" strokeWidth={1} />
          <SvgText x={208} y={162} fontSize={7.2} fontWeight="800" fill="#15803D" textAnchor="middle">💬 แชท/โทร ไรเดอร์</SvgText>
          <SvgText x={208} y={171} fontSize={6} fill="#166534" textAnchor="middle">รับรูปหลักฐานส่ง</SvgText>
          {/* Proof / Cancel Row */}
          <Rect x={66} y={183} width={188} height={24} rx={8} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={160} y={198} fontSize={7.2} fontWeight="700" fill="#334155" textAnchor="middle">ยกเลิกก่อนร้านรับ • ดูรูปส่ง • รีวิว ★</SvgText>
        </G>
      );

    case 'customer_passenger_ride':
      return (
        <G>
          <Rect x={66} y={54} width={188} height={24} rx={12} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <Circle cx={79} cy={66} r={4} fill="#2563EB" />
          <SvgText x={89} y={69} fontSize={7.3} fontWeight="700" fill="#475569">จุดรับ GPS → ไปที่ไหน?</SvgText>
          <Rect x={66} y={82} width={188} height={28} rx={8} fill="#F1F5F9" />
          <Path d="M84 100 Q160 84 236 98" stroke="#FACC15" strokeWidth={4} fill="none" strokeLinecap="round" />
          <Circle cx={84} cy={100} r={4} fill="#2563EB" />
          <Circle cx={236} cy={98} r={4} fill="#DC2626" />
          <Rect x={66} y={115} width={91} height={48} rx={9} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1.5} />
          <SvgText x={111} y={132} fontSize={13} textAnchor="middle">🛵</SvgText>
          <SvgText x={111} y={145} fontSize={7.2} fontWeight="800" fill="#0F172A" textAnchor="middle">มอเตอร์ไซค์</SvgText>
          <SvgText x={111} y={156} fontSize={6.5} fill="#854D0E" textAnchor="middle">เริ่ม ฿20 (+฿5/กม.)</SvgText>
          <Rect x={163} y={115} width={91} height={48} rx={9} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={208} y={132} fontSize={13} textAnchor="middle">🚗</SvgText>
          <SvgText x={208} y={145} fontSize={7.2} fontWeight="800" fill="#0F172A" textAnchor="middle">รถยนต์ 4 ที่นั่ง</SvgText>
          <SvgText x={208} y={156} fontSize={6.5} fill="#64748B" textAnchor="middle">เริ่ม ฿35 (+฿10/กม.)</SvgText>
          <Rect x={66} y={169} width={188} height={36} rx={8} fill="#0F172A" />
          <SvgText x={160} y={184} fontSize={7.4} fontWeight="900" fill="#FACC15" textAnchor="middle">เงินสดไม่จำกัดเพดาน • QR / เหรียญดำริ</SvgText>
          <SvgText x={160} y={197} fontSize={6.4} fill="#E2E8F0" textAnchor="middle">โชว์ทะเบียนคนขับ • ติดตามรถสดทันที</SvgText>
        </G>
      );

    case 'customer_ride_parcel':
      return (
        <G>
          {/* Search Bar */}
          <Rect x={66} y={54} width={188} height={24} rx={12} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <Circle cx={79} cy={66} r={4} fill="#DC2626" />
          <SvgText x={89} y={69} fontSize={7.3} fontWeight="700" fill="#475569">ส่งพัสดุไปที่ไหน? • เบอร์ผู้รับ</SvgText>
          {/* Mini Route Preview */}
          <Rect x={66} y={82} width={188} height={30} rx={8} fill="#F1F5F9" />
          <Path d="M84 100 Q160 84 236 98" stroke="#FACC15" strokeWidth={4} fill="none" strokeLinecap="round" />
          <Circle cx={84} cy={100} r={4} fill="#2563EB" />
          <Circle cx={236} cy={98} r={4} fill="#DC2626" />
          {/* Vehicle Cards */}
          <Rect x={66} y={117} width={91} height={46} rx={9} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1.5} />
          <SvgText x={111} y={134} fontSize={13} textAnchor="middle">📦</SvgText>
          <SvgText x={111} y={147} fontSize={7.2} fontWeight="800" fill="#0F172A" textAnchor="middle">มอเตอร์ไซค์</SvgText>
          <SvgText x={111} y={157} fontSize={6.3} fill="#713F12" textAnchor="middle">7 ช่วง เริ่ม ฿15</SvgText>
          <Rect x={163} y={117} width={91} height={46} rx={9} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={208} y={134} fontSize={13} textAnchor="middle">🚗</SvgText>
          <SvgText x={208} y={147} fontSize={7.2} fontWeight="800" fill="#0F172A" textAnchor="middle">รถยนต์ส่งของ</SvgText>
          <SvgText x={208} y={157} fontSize={6.3} fill="#64748B" textAnchor="middle">เริ่ม ฿35 • &gt;20 กก.</SvgText>
          {/* Weight / Cash Strip */}
          <Rect x={66} y={169} width={188} height={36} rx={8} fill="#0F172A" />
          <SvgText x={160} y={184} fontSize={7.3} fontWeight="800" fill="#FACC15" textAnchor="middle">ฟรี ≤ 20 กก. (เกิน +฿5/กก.)</SvgText>
          <SvgText x={160} y={197} fontSize={6.5} fill="#E2E8F0" textAnchor="middle">เงินสด ≤ ฿500 • บังคับรูปรับ-ส่ง</SvgText>
        </G>
      );

    case 'customer_laundry':
      return (
        <G>
          {/* Provider Dropdown */}
          <Rect x={66} y={55} width={188} height={24} rx={7} fill="#FFFFFF" stroke="#7DD3FC" strokeWidth={1.2} />
          <SvgText x={74} y={70} fontSize={7.4} fontWeight="700" fill="#0369A1">🧺 ร้านซักผ่าน KYC • 2 ขา ▾</SvgText>
          {/* Drum Tiers */}
          <Rect x={66} y={85} width={91} height={46} rx={8} fill="#E0F2FE" stroke="#0284C7" strokeWidth={1.4} />
          <SvgText x={111} y={103} fontSize={7.6} fontWeight="900" fill="#0C4A6E" textAnchor="middle">ถัง M (≤10 กก.)</SvgText>
          <SvgText x={111} y={115} fontSize={7} fontWeight="700" fill="#0369A1" textAnchor="middle">ซัก ฿25 • อบ ฿35</SvgText>
          <SvgText x={111} y={125} fontSize={6} fill="#0284C7" textAnchor="middle">GP ค่าตู้ 0%</SvgText>
          <Rect x={163} y={85} width={91} height={46} rx={8} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={208} y={103} fontSize={7.6} fontWeight="800" fill="#0F172A" textAnchor="middle">ซองน้ำยา</SvgText>
          <SvgText x={208} y={115} fontSize={6.8} fill="#64748B" textAnchor="middle">ซัก + ปรับผ้านุ่ม</SvgText>
          {/* Instant QR Card */}
          <Rect x={66} y={137} width={188} height={32} rx={8} fill="#FFFFFF" stroke="#0284C7" strokeWidth={1} />
          <Rect x={74} y={142} width={22} height={22} rx={3} fill="#0F172A" />
          <Rect x={77} y={145} width={6} height={6} fill="#FFFFFF" />
          <Rect x={87} y={145} width={6} height={6} fill="#FFFFFF" />
          <Rect x={77} y={155} width={6} height={6} fill="#FFFFFF" />
          <SvgText x={103} y={152} fontSize={7.5} fontWeight="800" fill="#0F172A">สั่งปุ๊บสแกนจ่าย QR ทันที</SvgText>
          <SvgText x={103} y={163} fontSize={6.5} fill="#0284C7">คนซักเริ่มงานได้เมื่อผ้าถึงร้าน</SvgText>
          {/* -DIFF Notice */}
          <Rect x={66} y={175} width={188} height={30} rx={8} fill="#FFFBEB" stroke="#F59E0B" strokeWidth={1} />
          <SvgText x={160} y={189} fontSize={7.2} fontWeight="800" fill="#92400E" textAnchor="middle">⚖️ น้ำหนักเกิน → QR ส่วนต่าง (-DIFF)</SvgText>
          <SvgText x={160} y={199} fontSize={6.2} fill="#B45309" textAnchor="middle">ชำระส่วนต่างก่อนไรเดอร์ขา 2 ส่งคืน</SvgText>
        </G>
      );

    case 'customer_sos_emergency':
      return (
        <G>
          {/* State Hotlines */}
          <Rect x={66} y={54} width={91} height={26} rx={8} fill="#DC2626" />
          <SvgText x={111} y={70} fontSize={8} fontWeight="900" fill="#FFFFFF" textAnchor="middle">📞 1669 กู้ชีพ</SvgText>
          <Rect x={163} y={54} width={91} height={26} rx={8} fill="#0F172A" />
          <SvgText x={208} y={70} fontSize={8} fontWeight="900" fill="#FACC15" textAnchor="middle">📞 191 ตำรวจ</SvgText>
          {/* Report Form */}
          <Rect x={66} y={86} width={188} height={42} rx={8} fill="#FFFFFF" stroke="#FCA5A5" strokeWidth={1.2} />
          <SvgText x={74} y={102} fontSize={7.2} fontWeight="800" fill="#991B1B">🤝 Bystander SOS • แจ้งแทนผู้อื่นได้</SvgText>
          <SvgText x={74} y={114} fontSize={6.6} fill="#475569">พิมพ์อาการ/ถ่ายรูป • Dropdown รถ &amp; ผู้บาดเจ็บ</SvgText>
          <SvgText x={74} y={124} fontSize={6.2} fill="#DC2626">AI ช่วยคัดกรองความรุนแรงฉุกเฉิน</SvgText>
          {/* 5s GPS Broadcast */}
          <Rect x={66} y={134} width={188} height={36} rx={8} fill="#FEF2F2" stroke="#EF4444" strokeWidth={1.3} />
          <SvgText x={160} y={150} fontSize={7.6} fontWeight="900" fill="#B91C1C" textAnchor="middle">📡 แชร์ GPS สดทุก 5 วินาที</SvgText>
          <SvgText x={160} y={162} fontSize={6.5} fill="#991B1B" textAnchor="middle">รัศมี 10 กม. → เกิน 2 นาทีขยาย 30 กม.</SvgText>
          {/* Cancel Safety Rule */}
          <Rect x={66} y={176} width={188} height={28} rx={8} fill="#0F172A" />
          <SvgText x={160} y={193} fontSize={6.9} fontWeight="800" fill="#FACC15" textAnchor="middle">อาสารับแล้ว ต้องโทรตรงก่อนยกเลิก • PDPA 90 วัน</SvgText>
        </G>
      );

    case 'customer_community_services':
      return (
        <G>
          {/* No Deposit Banner */}
          <Rect x={66} y={54} width={188} height={28} rx={7} fill="#FEF2F2" stroke="#EF4444" strokeWidth={1.2} />
          <SvgText x={160} y={67} fontSize={7} fontWeight="900" fill="#B91C1C" textAnchor="middle">⚠️ กฎเหล็ก: ตัวกลางฟรี 0฿ • ห้ามมัดจำ!</SvgText>
          <SvgText x={160} y={77} fontSize={6.1} fill="#991B1B" textAnchor="middle">จ่ายเมื่อเสร็จงานเท่านั้น พบเรียกมัดจำลบบัญชี</SvgText>
          {/* Category Dropdown & Urgent */}
          <Rect x={66} y={87} width={188} height={34} rx={7} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={74} y={101} fontSize={7.1} fontWeight="700" fill="#0F172A">6 หมวดช่าง (รัศมี 15 กม.) ▾</SvgText>
          <SvgText x={74} y={113} fontSize={6.6} fontWeight="800" fill="#DC2626">🚨 โหมดเร่งด่วน เรียงใกล้สุดก่อน</SvgText>
          {/* Agreement Chat */}
          <Rect x={66} y={127} width={188} height={40} rx={8} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={74} y={142} fontSize={7.3} fontWeight="800" fill="#0F172A">💬 ห้องข้อตกลง • ราคา • รูปก่อน/หลัง</SvgText>
          <SvgText x={74} y={156} fontSize={6.3} fill="#64748B">ยกเลิก &gt;10 นาที เตือนครบ 3 ครั้งระงับ 3 ด.</SvgText>
          {/* Blind Review */}
          <Rect x={66} y={173} width={188} height={30} rx={8} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1.2} />
          <SvgText x={160} y={191} fontSize={7.3} fontWeight="900" fill="#854D0E" textAnchor="middle">★ Blind Review สองทาง • คืนสถานะ "ว่าง"</SvgText>
        </G>
      );

    case 'customer_volunteer_sos':
      return (
        <G>
          {/* KYC Reuse */}
          <Rect x={66} y={54} width={188} height={34} rx={8} fill="#ECFDF5" stroke="#6EE7B7" strokeWidth={1.2} />
          <SvgText x={74} y={69} fontSize={7.3} fontWeight="900" fill="#065F46">✓ สมัครช่าง/กู้ชีพ (ไรเดอร์ใช้ KYC เดิม)</SvgText>
          <SvgText x={74} y={81} fontSize={6.2} fill="#047857">ลบรูปบัตรหลังอนุมัติ • กันซ้อน &lt;200 ม.</SvgText>
          {/* Siren Card */}
          <Rect x={66} y={94} width={188} height={32} rx={8} fill="#FEE2E2" stroke="#DC2626" strokeWidth={1.3} />
          <SvgText x={160} y={109} fontSize={7.5} fontWeight="900" fill="#991B1B" textAnchor="middle">🚨 ไซเรน 2 ความถี่ แยกจากเสียงออเดอร์</SvgText>
          <SvgText x={160} y={120} fontSize={6.2} fill="#B91C1C" textAnchor="middle">พร้อมเสียงพูดไทยสรุปเหตุฉุกเฉิน</SvgText>
          {/* Map Nav */}
          <Rect x={66} y={132} width={188} height={34} rx={8} fill="#0F172A" />
          <SvgText x={160} y={147} fontSize={7.3} fontWeight="800" fill="#FACC15" textAnchor="middle">🗺️ นำทาง Google Maps (พิกัด 5 วิล่าสุด)</SvgText>
          <SvgText x={160} y={159} fontSize={6.3} fill="#E2E8F0" textAnchor="middle">เลือกโหมด มอเตอร์ไซค์ / รถยนต์-กู้ชีพ</SvgText>
          {/* Case Update */}
          <Rect x={66} y={172} width={188} height={30} rx={8} fill="#FFFFFF" stroke="#16A34A" strokeWidth={1.3} />
          <SvgText x={160} y={190} fontSize={7.2} fontWeight="800" fill="#15803D" textAnchor="middle">รับเคส → ถึงจุดเกิดเหตุ → ช่วยเหลือเสร็จ</SvgText>
        </G>
      );

    case 'customer_account':
      return (
        <G>
          {/* DUMRI Gold Coin Card */}
          <Rect x={66} y={54} width={188} height={48} rx={10} fill="#0F172A" />
          <Circle cx={228} cy={78} r={16} fill="#EAB308" />
          <Circle cx={228} cy={78} r={12.5} fill="none" stroke="#FEF08A" strokeWidth={1.2} />
          <SvgText x={228} y={83} fontSize={14} fontWeight="900" fill="#0F172A" textAnchor="middle">D</SvgText>
          <SvgText x={76} y={70} fontSize={7.2} fontWeight="700" fill="#FDE68A">เหรียญดำริ (เพดาน 1,000,000)</SvgText>
          <SvgText x={76} y={84} fontSize={10.5} fontWeight="900" fill="#FACC15">แลกส่วนลดได้</SvgText>
          <Rect x={76} y={90} width={118} height={5} rx={2.5} fill="#334155" />
          <Rect x={76} y={90} width={76} height={5} rx={2.5} fill="#FACC15" />
          {/* Menu Rows */}
          <Rect x={66} y={109} width={188} height={26} rx={7} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={76} y={125} fontSize={7.6} fontWeight="700" fill="#0F172A">📍 ที่อยู่จัดส่งของฉัน (ตั้งค่าหลัก)</SvgText>
          <Rect x={66} y={140} width={188} height={26} rx={7} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={76} y={156} fontSize={7.6} fontWeight="700" fill="#0F172A">📖 คู่มือภาพ & ศูนย์ช่วยเหลือ 24 ชม.</SvgText>
          <Rect x={66} y={171} width={188} height={32} rx={7} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={76} y={185} fontSize={7.4} fontWeight="700" fill="#334155">🌐 TH / EN • ตั้งค่าบัญชี</SvgText>
          <SvgText x={76} y={197} fontSize={6.5} fill="#DC2626">ลบบัญชีถาวร (PDPA)</SvgText>
        </G>
      );

    case 'rider_job_board':
      return (
        <G>
          {/* Smart Wave Radar */}
          <Rect x={66} y={55} width={188} height={56} rx={9} fill="#F0FDF4" stroke="#86EFAC" strokeWidth={1} />
          <Circle cx={116} cy={83} r={22} fill="none" stroke="#16A34A" strokeWidth={1} strokeDasharray="3 2" />
          <Circle cx={116} cy={83} r={11} fill="#DCFCE7" stroke="#15803D" strokeWidth={1.3} />
          <Circle cx={116} cy={83} r={3.5} fill="#0F172A" />
          <SvgText x={148} y={76} fontSize={7.5} fontWeight="800" fill="#166534">คลื่น 1: ≤ 3 กม. (20 วิ)</SvgText>
          <SvgText x={148} y={88} fontSize={7} fontWeight="700" fill="#15803D">คลื่น 2: ≤ 15 กม.</SvgText>
          <SvgText x={148} y={99} fontSize={6.2} fill="#166534">เรียงงานใกล้ร้านก่อน</SvgText>
          {/* Vehicle Switch */}
          <Rect x={66} y={117} width={91} height={26} rx={7} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1.2} />
          <SvgText x={111} y={133} fontSize={7.4} fontWeight="800" fill="#0F172A" textAnchor="middle">🛵 มอเตอร์ไซค์</SvgText>
          <Rect x={163} y={117} width={91} height={26} rx={7} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={208} y={133} fontSize={7.4} fontWeight="700" fill="#334155" textAnchor="middle">🚗 รถยนต์</SvgText>
          {/* Job Card */}
          <Rect x={66} y={149} width={188} height={54} rx={9} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <Rect x={74} y={156} width={66} height={14} rx={7} fill="#FEF3C7" />
          <SvgText x={107} y={166} fontSize={6.5} fontWeight="800" fill="#92400E" textAnchor="middle">งานพ่วง 3 ร้าน</SvgText>
          <SvgText x={246} y={166} fontSize={8.5} fontWeight="900" fill="#15803D" textAnchor="end">฿40 (100%)</SvgText>
          <SvgText x={74} y={180} fontSize={6.8} fill="#475569">งาน QR รับได้แม้ยอดเติม ฿0</SvgText>
          <Rect x={74} y={185} width={172} height={14} rx={7} fill="#0F172A" />
          <SvgText x={160} y={194.5} fontSize={6.8} fontWeight="800" fill="#FACC15" textAnchor="middle">กดรับงานนี้ทันที</SvgText>
        </G>
      );

    case 'rider_wallets':
      return (
        <G>
          {/* Dual Wallets */}
          <Rect x={66} y={55} width={91} height={48} rx={9} fill="#0F172A" />
          <SvgText x={74} y={70} fontSize={6.8} fontWeight="700" fill="#CBD5E1">กระเป๋ารายได้</SvgText>
          <SvgText x={74} y={84} fontSize={9.2} fontWeight="900" fill="#FACC15">100% • T+1</SvgText>
          <SvgText x={74} y={96} fontSize={6.2} fill="#94A3B8">ถอนพรุ่งนี้ได้</SvgText>

          <Rect x={163} y={55} width={91} height={48} rx={9} fill="#EFF6FF" stroke="#3B82F6" strokeWidth={1.2} />
          <SvgText x={171} y={70} fontSize={6.8} fontWeight="700" fill="#1E40AF">เติมเงินงานสด</SvgText>
          <SvgText x={171} y={84} fontSize={9} fontWeight="900" fill="#1D4ED8">Prepaid</SvgText>
          <SvgText x={171} y={96} fontSize={6.2} fill="#3B82F6">QR ฿20–฿50,000</SvgText>

          {/* Zero-fee Transfer */}
          <Rect x={66} y={110} width={188} height={32} rx={8} fill="#DCFCE7" stroke="#16A34A" strokeWidth={1.2} />
          <SvgText x={160} y={124} fontSize={7.8} fontWeight="900" fill="#166534" textAnchor="middle">⚡ โยกค่ารอบวันนี้ → เครดิต ฟรี ฿0</SvgText>
          <SvgText x={160} y={136} fontSize={6.4} fill="#15803D" textAnchor="middle">ไม่ต้องโอนเข้าใหม่ • ไม่ติดลบ</SvgText>

          {/* Bonus Wallet */}
          <Rect x={66} y={149} width={188} height={54} rx={9} fill="#FFFBEB" stroke="#FACC15" strokeWidth={1.3} />
          <SvgText x={76} y={165} fontSize={8} fontWeight="900" fill="#854D0E">🎁 กระเป๋าโบนัสไรเดอร์</SvgText>
          <SvgText x={76} y={179} fontSize={7.1} fontWeight="700" fill="#713F12">• 2 งานเดี่ยว ≥ ฿100 = +฿1</SvgText>
          <SvgText x={76} y={191} fontSize={7.1} fontWeight="700" fill="#713F12">• งานพ่วงหลายร้าน = +฿1 ทันที (จ่ายสิ้นเดือน)</SvgText>
        </G>
      );

    case 'rider_pickup':
      return (
        <G>
          {/* Google Maps Hub Card */}
          <Rect x={66} y={55} width={188} height={42} rx={9} fill="#0F172A" />
          <SvgText x={76} y={71} fontSize={7.8} fontWeight="800" fill="#FACC15">🧭 Google Maps เสียงไทย</SvgText>
          <Rect x={76} y={77} width={168} height={15} rx={7.5} fill="#FACC15" />
          <SvgText x={160} y={87} fontSize={7} fontWeight="900" fill="#0F172A" textAnchor="middle">เปิดนำทางไปร้านค้าทันที →</SvgText>
          {/* Bundle Stops */}
          <Rect x={66} y={103} width={188} height={30} rx={8} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={76} y={121} fontSize={7.3} fontWeight="800" fill="#0F172A">จุดรับที่ 1/2 → ระบบพาไปจุดถัดไปอัตโนมัติ</SvgText>
          {/* Item Check & Call */}
          <Rect x={66} y={139} width={188} height={26} rx={7} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={76} y={155} fontSize={7.3} fontWeight="700" fill="#334155">✓ เช็กรายการครบ  •  📞 โทร / 💬 แชทร้าน</SvgText>
          {/* Camera Proof Box */}
          <Rect x={66} y={171} width={188} height={34} rx={8} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1.3} />
          <SvgText x={160} y={191} fontSize={8} fontWeight="900" fill="#0F172A" textAnchor="middle">📸 ถ่ายรูปสดรับของ (บังคับทุกงาน)</SvgText>
        </G>
      );

    case 'rider_dropoff_chat':
      return (
        <G>
          <Rect x={66} y={55} width={188} height={28} rx={7} fill="#EFF6FF" stroke="#93C5FD" strokeWidth={1} />
          <SvgText x={74} y={72} fontSize={7.4} fontWeight="800" fill="#0369A1">🧭 นำทางส่งถึงหมุดลูกค้า</SvgText>
          {/* Chat Thread */}
          <Rect x={66} y={89} width={188} height={74} rx={9} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={1} />
          <Rect x={74} y={96} width={118} height={18} rx={8} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={82} y={108} fontSize={6.8} fill="#0F172A">ฝากวางไว้หน้ารั้วได้เลยครับ</SvgText>
          <Rect x={118} y={119} width={128} height={38} rx={8} fill="#DCFCE7" stroke="#86EFAC" strokeWidth={1} />
          <Rect x={126} y={124} width={28} height={26} rx={4} fill="#15803D" />
          <SvgText x={140} y={140} fontSize={10} textAnchor="middle">📷</SvgText>
          <SvgText x={160} y={136} fontSize={6.8} fontWeight="800" fill="#166534">รูปส่งมอบสด</SvgText>
          <SvgText x={160} y={147} fontSize={6.2} fill="#15803D">ซิงก์เข้าแชทอัตโนมัติ</SvgText>
          {/* Complete Button */}
          <Rect x={66} y={170} width={188} height={34} rx={10} fill="#16A34A" />
          <SvgText x={160} y={186} fontSize={8} fontWeight="900" fill="#FFFFFF" textAnchor="middle">✓ ส่งสำเร็จ &amp; รับค่ารอบ 100%</SvgText>
          <SvgText x={160} y={197} fontSize={6.2} fill="#DCFCE7" textAnchor="middle">ตรวจยอดเงินสดก่อนกดปิดงาน</SvgText>
        </G>
      );

    case 'rider_unreachable_rule26':
      return (
        <G>
          {/* GPS Verified */}
          <Rect x={66} y={54} width={188} height={24} rx={7} fill="#DCFCE7" stroke="#86EFAC" strokeWidth={1} />
          <SvgText x={160} y={69} fontSize={7.4} fontWeight="800" fill="#166534" textAnchor="middle">📍 ยืนยัน GPS จริง ณ จุดส่งลูกค้า</SvgText>
          {/* 3 Calls + 10 min */}
          <Rect x={66} y={84} width={188} height={36} rx={8} fill="#FEF2F2" stroke="#FCA5A5" strokeWidth={1.3} />
          <SvgText x={160} y={99} fontSize={8} fontWeight="900" fill="#B91C1C" textAnchor="middle">📞 โทร 3/3 สาย  •  ⏱️ รอ 10:00</SvgText>
          <SvgText x={160} y={112} fontSize={6.5} fill="#991B1B" textAnchor="middle">บันทึกสายผ่านแอปเพื่อคุ้มครองสิทธิ์</SvgText>
          {/* Branching */}
          <Rect x={66} y={126} width={91} height={32} rx={7} fill="#F0FDF4" stroke="#86EFAC" strokeWidth={1} />
          <SvgText x={111} y={140} fontSize={6.8} fontWeight="800" fill="#166534" textAnchor="middle">ตอบแชท/รับสาย</SvgText>
          <SvgText x={111} y={151} fontSize={6.2} fill="#15803D" textAnchor="middle">วาง+ถ่ายรูปจบงาน</SvgText>
          <Rect x={163} y={126} width={91} height={32} rx={7} fill="#FEE2E2" stroke="#EF4444" strokeWidth={1} />
          <SvgText x={208} y={140} fontSize={6.8} fontWeight="800" fill="#991B1B" textAnchor="middle">เงียบทั้งสาย/แชท</SvgText>
          <SvgText x={208} y={151} fontSize={6.2} fill="#B91C1C" textAnchor="middle">นำของกลับคืนร้าน</SvgText>
          {/* Return Refund */}
          <Rect x={66} y={165} width={188} height={38} rx={9} fill="#0F172A" />
          <SvgText x={160} y={181} fontSize={7.3} fontWeight="900" fill="#FACC15" textAnchor="middle">GPS ร้าน + 📸 รูปคืนอาหาร</SvgText>
          <SvgText x={160} y={194} fontSize={5.8} fill="#E2E8F0" textAnchor="middle">คืนทุน+ค่ารอบทุกครั้ง • เตือน 1/3–3/3 แบนเมื่อครบ 3 ติด</SvgText>
        </G>
      );

    case 'rider_passenger_ride':
      return (
        <G>
          {/* Vehicle Rate Card */}
          <Rect x={66} y={55} width={188} height={36} rx={8} fill="#0F172A" />
          <SvgText x={76} y={71} fontSize={7.5} fontWeight="800" fill="#FACC15">🛵 ฿20 (+฿5/กม.) • 🚗 ฿35 (+฿10/กม.)</SvgText>
          <SvgText x={76} y={83} fontSize={6.4} fill="#E2E8F0">รับค่าโดยสารเต็ม 100% ไม่หัก GP</SvgText>
          {/* Cash Rule */}
          <Rect x={66} y={97} width={188} height={30} rx={8} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1.2} />
          <SvgText x={160} y={115} fontSize={7.3} fontWeight="800" fill="#854D0E" textAnchor="middle">เงินสดไม่จำกัดเพดาน • กันเครดิตแค่ ฿2</SvgText>
          {/* Boarding */}
          <Rect x={66} y={133} width={188} height={32} rx={8} fill="#EFF6FF" stroke="#3B82F6" strokeWidth={1.2} />
          <SvgText x={160} y={148} fontSize={7.4} fontWeight="800" fill="#1D4ED8" textAnchor="middle">🚗 ผู้โดยสารขึ้นรถแล้ว → ออกเดินทาง</SvgText>
          <SvgText x={160} y={159} fontSize={6.2} fill="#1E40AF" textAnchor="middle">ไม่ต้องถ่ายรูปรับถุงอาหาร</SvgText>
          {/* Dropoff */}
          <Rect x={66} y={171} width={188} height={32} rx={9} fill="#16A34A" />
          <SvgText x={160} y={190} fontSize={7.8} fontWeight="900" fill="#FFFFFF" textAnchor="middle">🏁 ส่งถึงจุดหมายแล้ว • รับค่ารอบทันที</SvgText>
        </G>
      );

    case 'rider_laundry_2leg':
      return (
        <G>
          {/* Leg 1 */}
          <Rect x={66} y={55} width={188} height={48} rx={9} fill="#E0F2FE" stroke="#0284C7" strokeWidth={1.3} />
          <SvgText x={76} y={71} fontSize={8} fontWeight="900" fill="#0C4A6E">ขา 1: บ้านลูกค้า → ร้านซัก</SvgText>
          <SvgText x={76} y={84} fontSize={6.8} fill="#0369A1">ถ่ายรูปตะกร้าตอนรับ &amp; ตอนส่งถึงร้าน</SvgText>
          <SvgText x={76} y={96} fontSize={6.6} fontWeight="800" fill="#15803D">รับค่ารอบขา 1 เต็ม 100%</SvgText>
          {/* Connector */}
          <Line x1={160} y1={103} x2={160} y2={121} stroke="#0284C7" strokeWidth={2} strokeDasharray="3 2" />
          {/* Leg 2 */}
          <Rect x={66} y={121} width={188} height={48} rx={9} fill="#F0FDF4" stroke="#16A34A" strokeWidth={1.3} />
          <SvgText x={76} y={137} fontSize={8} fontWeight="900" fill="#166534">ขา 2: ร้านซัก → ส่งคืนลูกค้า</SvgText>
          <SvgText x={76} y={150} fontSize={6.8} fill="#15803D">รับถุงสะอาดแพ็กเสร็จ + ถ่ายรูปคืนมือ</SvgText>
          <SvgText x={76} y={162} fontSize={6.6} fontWeight="800" fill="#15803D">รับค่ารอบขา 2 เต็ม 100%</SvgText>
          {/* -DIFF Gate */}
          <Rect x={66} y={175} width={188} height={28} rx={8} fill="#FFFBEB" stroke="#F59E0B" strokeWidth={1.2} />
          <SvgText x={160} y={192} fontSize={7.1} fontWeight="800" fill="#92400E" textAnchor="middle">ล็อกเช็กบิลส่วนต่าง (-DIFF) จ่ายครบก่อนส่งคืน</SvgText>
        </G>
      );

    case 'rider_volunteer_sos':
      return (
        <G>
          {/* Rider KYC */}
          <Rect x={66} y={54} width={188} height={34} rx={8} fill="#ECFDF5" stroke="#6EE7B7" strokeWidth={1.2} />
          <SvgText x={76} y={70} fontSize={7.3} fontWeight="900" fill="#065F46">✓ เชื่อม KYC ไรเดอร์เดิมอนุมัติไว</SvgText>
          <SvgText x={76} y={81} fontSize={6.2} fill="#047857">กู้ชีพ/ช่างเฉพาะทางแนบใบอบรมเพิ่ม</SvgText>
          {/* Siren */}
          <Rect x={66} y={94} width={188} height={32} rx={8} fill="#FEF2F2" stroke="#DC2626" strokeWidth={1.3} />
          <SvgText x={160} y={109} fontSize={7.4} fontWeight="900" fill="#991B1B" textAnchor="middle">🚨 ไซเรน SOS แยกจากเสียงออเดอร์</SvgText>
          <SvgText x={160} y={120} fontSize={6.2} fill="#B91C1C" textAnchor="middle">เสียงพูดไทยสรุปจุดเกิดเหตุทันที</SvgText>
          {/* Nav */}
          <Rect x={66} y={132} width={188} height={34} rx={8} fill="#0F172A" />
          <SvgText x={160} y={147} fontSize={7.3} fontWeight="800" fill="#FACC15" textAnchor="middle">🗺️ นำทาง Google Maps พิกัด 5 วิล่าสุด</SvgText>
          <SvgText x={160} y={159} fontSize={6.2} fill="#E2E8F0" textAnchor="middle">สลับโหมด มอเตอร์ไซค์ / รถยนต์-กู้ชีพ</SvgText>
          {/* Community 0 fee */}
          <Rect x={66} y={172} width={188} height={30} rx={8} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1.2} />
          <SvgText x={160} y={190} fontSize={7.1} fontWeight="800" fill="#854D0E" textAnchor="middle">งานช่างชุมชนเสริมรายได้ 0฿ • ห้ามมัดจำ</SvgText>
        </G>
      );

    case 'rider_profile_kyc':
      return (
        <G>
          {/* Avatar */}
          <Rect x={66} y={54} width={188} height={36} rx={8} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <Circle cx={88} cy={72} r={12} fill="#FEF08A" stroke="#EAB308" strokeWidth={1.2} />
          <SvgText x={88} y={76} fontSize={11} textAnchor="middle">🧑‍🚀</SvgText>
          <SvgText x={108} y={69} fontSize={7.8} fontWeight="800" fill="#0F172A">โปรไฟล์ไรเดอร์ DUMRI</SvgText>
          <SvgText x={108} y={81} fontSize={6.6} fill="#64748B">รูปหน้าตรงชัดเจนไม่ใส่หมวก</SvgText>
          {/* Vehicles */}
          <Rect x={66} y={96} width={188} height={34} rx={8} fill="#F8FAFC" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={76} y={110} fontSize={7.4} fontWeight="800" fill="#0F172A">🛵 มอไซค์ + 🚗 รถยนต์ (อนุมัติแล้ว)</SvgText>
          <SvgText x={76} y={122} fontSize={6.5} fill="#64748B">แสดงทะเบียน • รุ่นรถ • ใบขับขี่</SvgText>
          {/* Change Request */}
          <Rect x={66} y={136} width={188} height={32} rx={8} fill="#FFFBEB" stroke="#FACC15" strokeWidth={1.2} />
          <SvgText x={76} y={150} fontSize={7.4} fontWeight="800" fill="#854D0E">📝 ยื่นขอเปลี่ยนรถ / บัญชีรับเงิน</SvgText>
          <SvgText x={76} y={161} fontSize={6.4} fill="#92400E">แอดมินอนุมัติก่อน ข้อมูลเดิมยังใช้ต่อได้</SvgText>
          {/* A4 PDF */}
          <Rect x={66} y={174} width={188} height={28} rx={8} fill="#0F172A" />
          <SvgText x={160} y={191} fontSize={7.4} fontWeight="800" fill="#FACC15" textAnchor="middle">🖨️ พิมพ์ใบสมัคร A4 PDF • เช็กแจ้งเตือน</SvgText>
        </G>
      );

    case 'merchant_hub':
      return (
        <G>
          {/* Store Hero */}
          <Rect x={66} y={54} width={188} height={54} rx={10} fill="#0F172A" />
          <Rect x={76} y={62} width={60} height={13} rx={6.5} fill="#DCFCE7" />
          <SvgText x={106} y={71} fontSize={6.3} fontWeight="800" fill="#15803D" textAnchor="middle">● เปิดร้านอยู่</SvgText>
          <SvgText x={244} y={71} fontSize={7} fontWeight="800" fill="#FACC15" textAnchor="end">คุณภาพ 96/100</SvgText>
          <SvgText x={76} y={90} fontSize={9.2} fontWeight="900" fill="#FFFFFF">ยอดขายวันนี้</SvgText>
          <SvgText x={244} y={92} fontSize={10} fontWeight="900" fill="#FACC15" textAnchor="end">สุทธิ GP 3%</SvgText>
          {/* Pending Pulse */}
          <Rect x={66} y={114} width={188} height={22} rx={7} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1} />
          <SvgText x={160} y={128} fontSize={7.2} fontWeight="800" fill="#854D0E" textAnchor="middle">🔴 มีออเดอร์ใหม่รอรับ! แตะเปิดคิว</SvgText>
          {/* 4-Column Icon Grid */}
          <Rect x={66} y={142} width={44} height={30} rx={7} fill="#FEF3C7" />
          <Rect x={114} y={142} width={44} height={30} rx={7} fill="#EFF6FF" />
          <Rect x={162} y={142} width={44} height={30} rx={7} fill="#ECFDF5" />
          <Rect x={210} y={142} width={44} height={30} rx={7} fill="#F1F5F9" />
          <SvgText x={88} y={160} fontSize={7} fontWeight="800" fill="#0F172A" textAnchor="middle">เมนู</SvgText>
          <SvgText x={136} y={160} fontSize={7} fontWeight="800" fill="#0F172A" textAnchor="middle">กระเป๋า</SvgText>
          <SvgText x={184} y={160} fontSize={7} fontWeight="800" fill="#0F172A" textAnchor="middle">เชิงลึก</SvgText>
          <SvgText x={232} y={160} fontSize={7} fontWeight="800" fill="#0F172A" textAnchor="middle">POS</SvgText>
          {/* Bottom Row */}
          <Rect x={66} y={177} width={91} height={26} rx={7} fill="#E0F2FE" />
          <SvgText x={111} y={193} fontSize={7.2} fontWeight="800" fill="#0369A1" textAnchor="middle">🔊 ทดสอบเสียง</SvgText>
          <Rect x={163} y={177} width={91} height={26} rx={7} fill="#FEF9C3" stroke="#FACC15" strokeWidth={1} />
          <SvgText x={208} y={193} fontSize={7.2} fontWeight="800" fill="#854D0E" textAnchor="middle">📖 คู่มือภาพ</SvgText>
        </G>
      );

    case 'merchant_orders':
      return (
        <G>
          {/* 4 Tabs */}
          <Rect x={66} y={54} width={188} height={20} rx={5} fill="#F1F5F9" />
          <Rect x={68} y={56} width={48} height={16} rx={4} fill="#FACC15" />
          <SvgText x={92} y={67} fontSize={6.5} fontWeight="900" fill="#0F172A" textAnchor="middle">เตรียม</SvgText>
          <SvgText x={136} y={67} fontSize={6.5} fontWeight="700" fill="#475569" textAnchor="middle">ล่วงหน้า</SvgText>
          <SvgText x={181} y={67} fontSize={6.5} fontWeight="700" fill="#475569" textAnchor="middle">พร้อมส่ง</SvgText>
          <SvgText x={226} y={67} fontSize={6.5} fontWeight="700" fill="#475569" textAnchor="middle">ประวัติ</SvgText>
          {/* Order Card */}
          <Rect x={66} y={80} width={188} height={122} rx={9} fill="#FFFFFF" stroke="#EAB308" strokeWidth={1.4} />
          <SvgText x={76} y={96} fontSize={8} fontWeight="900" fill="#0F172A">#DR-0012 • ⏱️ 12:40</SvgText>
          <Rect x={196} y={86} width={50} height={14} rx={7} fill="#DBEAFE" />
          <SvgText x={221} y={96} fontSize={6.2} fontWeight="800" fill="#1D4ED8" textAnchor="middle">รับภายใน 10 น.</SvgText>
          <SvgText x={76} y={114} fontSize={7.2} fill="#334155">2× ข้าวกะเพราหมูกรอบ • ไข่ดาว</SvgText>
          <Rect x={76} y={122} width={168} height={22} rx={6} fill="#FEFCE8" stroke="#FDE047" strokeWidth={1} />
          <SvgText x={84} y={136} fontSize={6.7} fontWeight="700" fill="#854D0E">🛍️ ป้ายจัดส่ง/รับเอง • 💬 แชทแยกฝ่าย</SvgText>
          <Rect x={76} y={151} width={168} height={16} rx={6} fill="#F1F5F9" />
          <SvgText x={160} y={162} fontSize={6.8} fontWeight="700" fill="#475569" textAnchor="middle">ไรเดอร์รับคิวแล้ว การ์ดยังอยู่แท็บเตรียม</SvgText>
          <Rect x={76} y={173} width={168} height={22} rx={8} fill="#16A34A" />
          <SvgText x={160} y={187} fontSize={7.8} fontWeight="900" fill="#FFFFFF" textAnchor="middle">✓ เตรียมเสร็จแล้ว (เรียกไรเดอร์)</SvgText>
        </G>
      );

    case 'merchant_menu_stock':
      return (
        <G>
          {/* Tabs */}
          <Rect x={66} y={54} width={188} height={20} rx={5} fill="#F1F5F9" />
          <Rect x={68} y={56} width={62} height={16} rx={4} fill="#0F172A" />
          <SvgText x={99} y={67} fontSize={6.6} fontWeight="800" fill="#FACC15" textAnchor="middle">รายการเมนู</SvgText>
          <SvgText x={160} y={67} fontSize={6.6} fontWeight="700" fill="#475569" textAnchor="middle">ตัวเลือกเสริม</SvgText>
          <SvgText x={222} y={67} fontSize={6.6} fontWeight="700" fill="#475569" textAnchor="middle">โปรโมชั่น</SvgText>
          {/* Category Row */}
          <Rect x={66} y={80} width={188} height={24} rx={7} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={76} y={95} fontSize={7.4} fontWeight="700" fill="#0F172A">หมวดหมู่: อาหารจานหลัก ▾</SvgText>
          {/* Stock Item 1 */}
          <Rect x={66} y={110} width={188} height={42} rx={8} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={76} y={126} fontSize={7.6} fontWeight="800" fill="#0F172A">ข้าวกะเพรา • ฿55</SvgText>
          <SvgText x={76} y={139} fontSize={6.5} fill="#64748B">โหมดสต็อก: ไม่จำกัด / กำหนดจำนวน</SvgText>
          <Rect x={196} y={121} width={50} height={18} rx={9} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1} />
          <SvgText x={221} y={133} fontSize={7.4} fontWeight="900" fill="#0F172A" textAnchor="middle">-  5  +</SvgText>
          {/* Auto Closed Item */}
          <Rect x={66} y={158} width={188} height={42} rx={8} fill="#FEF2F2" stroke="#FCA5A5" strokeWidth={1} />
          <SvgText x={76} y={175} fontSize={7.6} fontWeight="800" fill="#991B1B">หมูกรอบคั่วพริกเกลือ</SvgText>
          <SvgText x={76} y={189} fontSize={6.6} fill="#B91C1C">เหลือ 0 → ปิดขายอัตโนมัติทันที</SvgText>
          <Rect x={204} y={170} width={42} height={16} rx={8} fill="#DC2626" />
          <SvgText x={225} y={181} fontSize={6.5} fontWeight="900" fill="#FFFFFF" textAnchor="middle">หมดแล้ว</SvgText>
        </G>
      );

    case 'merchant_laundry':
      return (
        <G>
          {/* Tabs */}
          <Rect x={66} y={54} width={188} height={20} rx={5} fill="#E0F2FE" />
          <Rect x={68} y={56} width={90} height={16} rx={4} fill="#0284C7" />
          <SvgText x={113} y={67} fontSize={6.6} fontWeight="800" fill="#FFFFFF" textAnchor="middle">งานซักผ้า</SvgText>
          <SvgText x={206} y={67} fontSize={6.6} fontWeight="700" fill="#0369A1" textAnchor="middle">ตั้งถัง &amp; น้ำยา</SvgText>
          {/* QR Status */}
          <Rect x={66} y={80} width={188} height={36} rx={8} fill="#DCFCE7" stroke="#86EFAC" strokeWidth={1.2} />
          <SvgText x={76} y={96} fontSize={7.6} fontWeight="900" fill="#166534">✓ ลูกค้าชำระ QR แล้ว (เริ่มซักได้!)</SvgText>
          <SvgText x={76} y={108} fontSize={6.4} fill="#15803D">GP ค่าตู้ 0% • ค่าระบบ ฿2/ออเดอร์</SvgText>
          {/* Overweight Adjust Button */}
          <Rect x={66} y={122} width={188} height={32} rx={8} fill="#FFFBEB" stroke="#F59E0B" strokeWidth={1.3} />
          <SvgText x={160} y={136} fontSize={7.4} fontWeight="900" fill="#92400E" textAnchor="middle">⚖️ แจ้งปรับเพิ่มน้ำหนัก/ราคา</SvgText>
          <SvgText x={160} y={147} fontSize={6.2} fill="#B45309" textAnchor="middle">เปิด QR ส่วนต่าง (-DIFF) ให้ลูกค้าจ่าย</SvgText>
          {/* Timer + Leg 2 */}
          <Rect x={66} y={160} width={188} height={42} rx={9} fill="#0284C7" />
          <SvgText x={160} y={177} fontSize={7.8} fontWeight="900" fill="#FFFFFF" textAnchor="middle">⏱️ ซัก/อบ (+10 นาที) • ถ่ายรูปถุงสะอาด</SvgText>
          <SvgText x={160} y={191} fontSize={6.6} fill="#E0F2FE" textAnchor="middle">กดพร้อมส่งเพื่อเรียกไรเดอร์ขา 2 มารับคืน</SvgText>
        </G>
      );

    case 'merchant_wallet_insights':
      return (
        <G>
          {/* GP Banner */}
          <Rect x={66} y={55} width={188} height={46} rx={9} fill="#0F172A" />
          <SvgText x={76} y={71} fontSize={7} fill="#CBD5E1">กระเป๋าเงิน (เฉพาะเจ้าของร้าน)</SvgText>
          <SvgText x={76} y={88} fontSize={9.2} fontWeight="900" fill="#FACC15">GP 3% / 7% / 10% + ฿2</SvgText>
          {/* Withdraw T+1 */}
          <Rect x={66} y={107} width={188} height={30} rx={8} fill="#EFF6FF" stroke="#3B82F6" strokeWidth={1.2} />
          <SvgText x={76} y={125} fontSize={7.5} fontWeight="800" fill="#1D4ED8">ถอนเงิน T+1 • ดูสลิปโอนแอดมิน</SvgText>
          {/* Insights Bar Chart */}
          <Rect x={66} y={143} width={188} height={60} rx={9} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={76} y={157} fontSize={7.4} fontWeight="800" fill="#0F172A">ข้อมูลเชิงลึก 5 แท็บ • 10 เมนูขายดี</SvgText>
          <Rect x={82} y={180} width={18} height={16} rx={3} fill="#CBD5E1" />
          <Rect x={110} y={172} width={18} height={24} rx={3} fill="#FACC15" />
          <Rect x={138} y={165} width={18} height={31} rx={3} fill="#EAB308" />
          <Rect x={166} y={175} width={18} height={21} rx={3} fill="#0F172A" />
          <Rect x={194} y={168} width={18} height={28} rx={3} fill="#16A34A" />
          <Rect x={222} y={178} width={18} height={18} rx={3} fill="#0284C7" />
        </G>
      );

    case 'merchant_profile_pos':
      return (
        <G>
          <Rect x={66} y={55} width={188} height={30} rx={8} fill="#FFFFFF" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={76} y={73} fontSize={7.5} fontWeight="700" fill="#0F172A">🏪 หมวดหมู่ 12 ประเภท • รูปหน้าร้าน</SvgText>
          <Rect x={66} y={91} width={188} height={30} rx={8} fill="#EEF2FF" stroke="#A5B4FC" strokeWidth={1} />
          <SvgText x={76} y={109} fontSize={7.5} fontWeight="800" fill="#3730A3">🕒 เวลาเปิด-ปิด 7 วัน (มีผลทันที)</SvgText>
          <Rect x={66} y={127} width={188} height={30} rx={8} fill="#F0FDF4" stroke="#86EFAC" strokeWidth={1} />
          <SvgText x={76} y={145} fontSize={7.5} fontWeight="800" fill="#166534">🖨️ Bluetooth/Wi-Fi POS • VAT ABB</SvgText>
          <Rect x={66} y={163} width={188} height={38} rx={8} fill="#FFFBEB" stroke="#FACC15" strokeWidth={1.2} />
          <SvgText x={76} y={179} fontSize={7.3} fontWeight="800" fill="#854D0E">📍 ขอเปลี่ยนหมุดร้าน / บัญชีรับเงิน</SvgText>
          <SvgText x={76} y={192} fontSize={6.3} fill="#92400E">ต้องผ่านแอดมินอนุมัติเพื่อความปลอดภัย</SvgText>
        </G>
      );

    case 'merchant_staff_rbac':
      return (
        <G>
          {/* Search Bar */}
          <Rect x={66} y={54} width={188} height={22} rx={11} fill="#FFFFFF" stroke="#CBD5E1" strokeWidth={1} />
          <SvgText x={78} y={68} fontSize={7} fill="#64748B">🔍 ค้นหาชื่อพนักงาน / เบอร์โทร</SvgText>
          {/* 3 Roles */}
          <Rect x={66} y={82} width={188} height={44} rx={8} fill="#F8FAFC" stroke="#E2E8F0" strokeWidth={1} />
          <SvgText x={76} y={96} fontSize={7.4} fontWeight="800" fill="#0F172A">3 บทบาท • 8 สิทธิ์ละเอียด (RBAC)</SvgText>
          <Rect x={76} y={102} width={52} height={16} rx={8} fill="#0F172A" />
          <SvgText x={102} y={113} fontSize={6.2} fontWeight="800" fill="#FACC15" textAnchor="middle">ผู้จัดการ</SvgText>
          <Rect x={134} y={102} width={52} height={16} rx={8} fill="#DBEAFE" />
          <SvgText x={160} y={113} fontSize={6.2} fontWeight="800" fill="#1E40AF" textAnchor="middle">แคชเชียร์</SvgText>
          <Rect x={192} y={102} width={52} height={16} rx={8} fill="#FEF3C7" />
          <SvgText x={218} y={113} fontSize={6.2} fontWeight="800" fill="#92400E" textAnchor="middle">ครัว/สต็อก</SvgText>
          {/* 4-Digit PIN Switcher */}
          <Rect x={66} y={132} width={188} height={36} rx={8} fill="#0F172A" />
          <SvgText x={76} y={150} fontSize={7.4} fontWeight="800" fill="#FFFFFF">สลับบัญชีด้วย PIN 4 หลัก</SvgText>
          <Circle cx={194} cy={148} r={5} fill="#FACC15" />
          <Circle cx={209} cy={148} r={5} fill="#FACC15" />
          <Circle cx={224} cy={148} r={5} fill="#FACC15" />
          <Circle cx={239} cy={148} r={5} fill="#334155" stroke="#FACC15" strokeWidth={1} />
          {/* Multi-branch */}
          <Rect x={66} y={174} width={188} height={28} rx={8} fill="#FEF9C3" stroke="#EAB308" strokeWidth={1} />
          <SvgText x={160} y={191} fontSize={7.4} fontWeight="800" fill="#854D0E" textAnchor="middle">🏪 เพิ่มสาขาใหม่ (เฉพาะเจ้าของร้าน)</SvgText>
        </G>
      );
  }
}

export function VisualGuideIllustrationSvg({
  kind,
  activeStep,
  onSelectStep,
  lang = 'th',
}: Props) {
  const theme = getThemeHeader(kind);
  const pins = PIN_POSITIONS[kind];
  const badgeChars: Record<1 | 2 | 3 | 4, string> = { 1: '①', 2: '②', 3: '③', 4: '④' };

  return (
    <View style={styles.wrapper}>
      <View style={styles.canvasCard}>
        <Svg width="100%" height={236} viewBox="0 0 320 236">
          <Defs>
            <LinearGradient id="bgGlow" x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0%" stopColor="#FEF9C3" />
              <Stop offset="50%" stopColor="#F8FAFC" />
              <Stop offset="100%" stopColor="#EFF6FF" />
            </LinearGradient>
          </Defs>

          {/* Soft Studio Backdrop */}
          <Rect x={0} y={0} width={320} height={236} rx={16} fill="url(#bgGlow)" />
          <Circle cx={34} cy={32} r={26} fill="#FDE047" opacity={0.25} />
          <Circle cx={288} cy={204} r={34} fill="#93C5FD" opacity={0.22} />

          {/* Phone Shadow + Frame */}
          <Rect x={54} y={14} width={212} height={212} rx={24} fill="#0F172A" opacity={0.14} />
          <Rect x={52} y={8} width={216} height={216} rx={24} fill="#0F172A" />
          <Rect x={58} y={14} width={204} height={204} rx={19} fill="#F8FAFC" />

          {/* Top Speaker Notch */}
          <Rect x={136} y={18} width={48} height={6} rx={3} fill="#0F172A" opacity={0.85} />

          {/* App Header Bar inside Phone */}
          <Rect x={58} y={26} width={204} height={24} fill={theme.bg} />
          <SvgText x={68} y={42} fontSize={8.8} fontWeight="900" fill={theme.fg}>
            {theme.title}
          </SvgText>
          <Circle cx={246} cy={38} r={6} fill={theme.fg} opacity={0.18} />
          <SvgText x={246} y={41} fontSize={7} fontWeight="900" fill={theme.fg} textAnchor="middle">
            ?
          </SvgText>

          {/* Screen-Specific Mockup UI */}
          {renderScreenContent(kind)}

          {/* Home Indicator */}
          <Rect x={132} y={211} width={56} height={3.5} rx={1.75} fill="#CBD5E1" />

          {/* Numbered Interactive Callout Pins (1..4) */}
          {pins.map((pin) => {
            const isActive = pin.step === activeStep;
            return (
              <G key={pin.step}>
                {isActive && (
                  <>
                    <Circle cx={pin.x} cy={pin.y} r={16} fill="#FACC15" opacity={0.35} />
                    <Circle cx={pin.x} cy={pin.y} r={12.5} fill="none" stroke="#0F172A" strokeWidth={1.6} strokeDasharray="3 2" />
                  </>
                )}
                <Circle
                  cx={pin.x}
                  cy={pin.y}
                  r={isActive ? 10.5 : 8.5}
                  fill={isActive ? '#0F172A' : '#FACC15'}
                  stroke={isActive ? '#FACC15' : '#0F172A'}
                  strokeWidth={isActive ? 2 : 1.4}
                />
                <SvgText
                  x={pin.x}
                  y={pin.y + (isActive ? 3.8 : 3.2)}
                  fontSize={isActive ? 10.5 : 9}
                  fontWeight="900"
                  fill={isActive ? '#FACC15' : '#0F172A'}
                  textAnchor="middle"
                >
                  {pin.step}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>

      {/* Tactile 4-Step Pin Selector Row (4 buttons < 5 Rule #53 compliant) */}
      <View style={styles.stepSelectorRow}>
        {([1, 2, 3, 4] as const).map((step) => {
          const active = activeStep === step;
          return (
            <TouchableOpacity
              key={step}
              style={[styles.stepPill, active && styles.stepPillActive]}
              onPress={() => onSelectStep?.(step)}
              activeOpacity={0.8}
              accessibilityLabel={lang === 'en' ? `Highlight point ${step}` : `ดูจุดที่ ${step}`}
            >
              <Text style={[styles.stepPillText, active && styles.stepPillTextActive]}>
                {lang === 'en' ? `${badgeChars[step]} Step ${step}` : `${badgeChars[step]} จุดที่ ${step}`}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    gap: 10,
  },
  canvasCard: {
    width: '100%',
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  stepSelectorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  stepPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepPillActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  stepPillText: {
    fontSize: 11.5,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  stepPillTextActive: {
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
});
