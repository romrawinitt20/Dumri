import React from 'react';
import { Image, ImageStyle, StyleProp } from 'react-native';

export type BankId =
  | 'KBANK'
  | 'SCB'
  | 'KTB'
  | 'BBL'
  | 'BAY'
  | 'TTB'
  | 'GSB'
  | 'BAAC'
  | 'GHB'
  | 'UOB'
  | 'CIMBT'
  | 'KKP'
  | 'IBANK'
  | 'PROMPTPAY';

export interface BankLogoProps {
  bankId?: string | null;
  bankName?: string | null;
  size?: number;
  style?: StyleProp<ImageStyle>;
}

/**
 * Resolve bank ID from either an ID string or full Thai bank name
 */
export function resolveBankId(bankId?: string | null, bankName?: string | null): BankId {
  const query = `${bankId || ''} ${bankName || ''}`.toUpperCase();

  if (query.includes('KBANK') || query.includes('กสิกร')) return 'KBANK';
  if (query.includes('SCB') || query.includes('ไทยพาณิชย์')) return 'SCB';
  if (query.includes('KTB') || query.includes('กรุงไทย')) return 'KTB';
  if (query.includes('BBL') || query.includes('กรุงเทพ')) return 'BBL';
  if (query.includes('BAY') || query.includes('กรุงศรี')) return 'BAY';
  if (query.includes('TTB') || query.includes('ทีเอ็มบี') || query.includes('ทหารไทย') || query.includes('ธนชาต')) return 'TTB';
  if (query.includes('GSB') || query.includes('ออมสิน')) return 'GSB';
  if (query.includes('BAAC') || query.includes('ธ.ก.ส') || query.includes('ธกส')) return 'BAAC';
  if (query.includes('GHB') || query.includes('ธอส') || query.includes('อาคารสงเคราะห์')) return 'GHB';
  if (query.includes('UOB') || query.includes('ยูโอบี')) return 'UOB';
  if (query.includes('CIMB') || query.includes('ซีไอเอ็มบี')) return 'CIMBT';
  if (query.includes('KKP') || query.includes('เกียรตินาคิน')) return 'KKP';
  if (query.includes('IBANK') || query.includes('อิสลาม')) return 'IBANK';
  if (query.includes('PROMPTPAY') || query.includes('พร้อมเพย์')) return 'PROMPTPAY';

  return 'KBANK';
}

/**
 * Real official Thai bank logo images
 */
const BANK_IMAGES: Record<BankId, any> = {
  KBANK: require('../assets/banks/KBANK.png'),
  SCB: require('../assets/banks/SCB.png'),
  KTB: require('../assets/banks/KTB.png'),
  BBL: require('../assets/banks/BBL.png'),
  BAY: require('../assets/banks/BAY.png'),
  TTB: require('../assets/banks/TTB.png'),
  GSB: require('../assets/banks/GSB.png'),
  BAAC: require('../assets/banks/BAAC.png'),
  GHB: require('../assets/banks/GHB.png'),
  UOB: require('../assets/banks/UOB.png'),
  CIMBT: require('../assets/banks/CIMB.png'),
  KKP: require('../assets/banks/KKP.png'),
  IBANK: require('../assets/banks/IBANK.png'),
  PROMPTPAY: require('../assets/banks/PromptPay.png'),
};

/**
 * Authentic Thai Bank Brand Colors
 */
export const BANK_BRAND_COLORS: Record<BankId, { bg: string; text: string }> = {
  KBANK: { bg: '#138F2D', text: '#FFFFFF' },
  SCB: { bg: '#4E2E7F', text: '#FEBE10' },
  KTB: { bg: '#00A3E0', text: '#FFFFFF' },
  BBL: { bg: '#1E3F8A', text: '#FFFFFF' },
  BAY: { bg: '#FEC400', text: '#543C00' },
  TTB: { bg: '#0056B3', text: '#FFFFFF' },
  GSB: { bg: '#EB1985', text: '#FFFFFF' },
  BAAC: { bg: '#006B3F', text: '#FEBE10' },
  GHB: { bg: '#F37021', text: '#FFFFFF' },
  UOB: { bg: '#002D62', text: '#ED1C24' },
  CIMBT: { bg: '#7D0000', text: '#FFFFFF' },
  KKP: { bg: '#192F60', text: '#C5A059' },
  IBANK: { bg: '#005A36', text: '#F5C242' },
  PROMPTPAY: { bg: '#003B64', text: '#00A3E0' },
};

/**
 * BankLogo Component
 * Renders the authentic, official Thai bank logo image scaled to fit smoothly in chip buttons and info cards.
 */
export function BankLogo({ bankId, bankName, size = 18, style }: BankLogoProps) {
  const resolvedId = resolveBankId(bankId, bankName);
  const imageSource = BANK_IMAGES[resolvedId] || BANK_IMAGES.KBANK;

  return (
    <Image
      source={imageSource}
      style={[
        {
          width: size,
          height: size,
          borderRadius: Math.max(3, Math.round(size * 0.2)),
        },
        style,
      ]}
      resizeMode="contain"
    />
  );
}

export default BankLogo;
