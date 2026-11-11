import React from 'react';
import { Platform, View, Text, StyleSheet, StyleProp, ViewStyle } from 'react-native';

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
  style?: StyleProp<ViewStyle>;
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
 * SVG vector paths for Web rendering (Crisp 24x24 viewBox)
 */
const BANK_SVG_CONTENT: Record<BankId, React.ReactNode> = {
  KBANK: (
    <>
      <rect width="24" height="24" rx="5" fill="#138F2D" />
      <path d="M7 6v12M17 7l-7 5 7 5" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  ),
  SCB: (
    <>
      <rect width="24" height="24" rx="5" fill="#4E2E7F" />
      <path d="M12 4.5c-3 3-4.5 6-4.5 9.5a4.5 4.5 0 0 0 9 0c0-3.5-1.5-6.5-4.5-9.5Z" fill="#FEBE10" />
      <circle cx="12" cy="14" r="1.8" fill="#4E2E7F" />
    </>
  ),
  KTB: (
    <>
      <rect width="24" height="24" rx="5" fill="#00A3E0" />
      <path d="M12 5.5c-2.2 2.5-5.5 3.5-7.5 3 2 3.8 5.2 4.5 7.5 10 2.3-5.5 5.5-6.2 7.5-10-2 .5-5.3-.5-7.5-3Z" fill="#FFFFFF" />
    </>
  ),
  BBL: (
    <>
      <rect width="24" height="24" rx="5" fill="#1E3F8A" />
      <path d="M12 4.5l5 8-5 7-5-7 5-8Z" fill="#F37021" />
      <path d="M12 7l3.2 5.5-3.2 5-3.2-5L12 7Z" fill="#FFFFFF" />
    </>
  ),
  BAY: (
    <>
      <rect width="24" height="24" rx="5" fill="#FEC400" />
      <path d="M5.5 17.5V9.5l6.5-4.5 6.5 4.5v8" stroke="#543C00" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <path d="M10 17.5v-4.5h4v4.5" fill="#543C00" />
    </>
  ),
  TTB: (
    <>
      <rect width="24" height="24" rx="5" fill="#0056B3" />
      <text x="3.5" y="17" fill="#FFFFFF" fontSize="12" fontWeight="900" fontFamily="sans-serif">tt</text>
      <text x="13.5" y="17" fill="#F37021" fontSize="12" fontWeight="900" fontFamily="sans-serif">b</text>
    </>
  ),
  GSB: (
    <>
      <rect width="24" height="24" rx="5" fill="#EB1985" />
      <circle cx="12" cy="12" r="6" stroke="#FFFFFF" strokeWidth="2" fill="none" />
      <circle cx="12" cy="12" r="2.5" fill="#FFFFFF" />
    </>
  ),
  BAAC: (
    <>
      <rect width="24" height="24" rx="5" fill="#006B3F" />
      <circle cx="12" cy="12" r="6.5" stroke="#FEBE10" strokeWidth="1.8" fill="none" />
      <path d="M12 6.5v11M9 9.5l3-2 3 2M9 13.5l3-2 3 2" stroke="#FEBE10" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </>
  ),
  GHB: (
    <>
      <rect width="24" height="24" rx="5" fill="#F37021" />
      <path d="M4.5 12.5l7.5-6.5 7.5 6.5v6H4.5v-6Z" fill="#FFFFFF" />
      <circle cx="12" cy="14" r="2.2" fill="#F37021" />
    </>
  ),
  UOB: (
    <>
      <rect width="24" height="24" rx="5" fill="#002D62" />
      <rect x="5.5" y="7" width="2.2" height="10" rx="0.5" fill="#ED1C24" />
      <rect x="9.8" y="7" width="2.2" height="10" rx="0.5" fill="#ED1C24" />
      <rect x="14.1" y="7" width="2.2" height="10" rx="0.5" fill="#ED1C24" />
      <rect x="6" y="11" width="10.5" height="2" rx="0.5" fill="#ED1C24" />
    </>
  ),
  CIMBT: (
    <>
      <rect width="24" height="24" rx="5" fill="#7D0000" />
      <polygon points="5,5 19,12 5,19" fill="#ED1C24" />
      <polygon points="5.5,7.5 14.5,12 5.5,16.5" fill="#FFFFFF" />
    </>
  ),
  KKP: (
    <>
      <rect width="24" height="24" rx="5" fill="#192F60" />
      <text x="2.5" y="16.5" fill="#C5A059" fontSize="9.5" fontWeight="900" fontFamily="sans-serif">KKP</text>
    </>
  ),
  IBANK: (
    <>
      <rect width="24" height="24" rx="5" fill="#005A36" />
      <path d="M12.5 6.5a5.5 5.5 0 1 0 0 11 6.5 6.5 0 1 1 0-11Z" fill="#F5C242" />
      <polygon points="16.5,9.5 17.2,11 18.8,11.2 17.6,12.4 17.9,14 16.5,13.2 15.1,14 15.4,12.4 14.2,11.2 15.8,11" fill="#F5C242" />
    </>
  ),
  PROMPTPAY: (
    <>
      <rect width="24" height="24" rx="5" fill="#003B64" />
      <circle cx="8.5" cy="12" r="4.2" stroke="#FFFFFF" strokeWidth="2.2" fill="none" />
      <circle cx="15.5" cy="12" r="4.2" stroke="#00A3E0" strokeWidth="2.2" fill="none" />
    </>
  ),
};

export function BankLogo({ bankId, bankName, size = 18, style }: BankLogoProps) {
  const resolvedId = resolveBankId(bankId, bankName);
  const brand = BANK_BRAND_COLORS[resolvedId] || BANK_BRAND_COLORS.KBANK;

  if (Platform.OS === 'web') {
    const svgContent = BANK_SVG_CONTENT[resolvedId] || BANK_SVG_CONTENT.KBANK;
    return (
      <View
        style={[
          {
            width: size,
            height: size,
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          },
          style,
        ]}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          style={{ display: 'block', borderRadius: Math.max(3, Math.round(size * 0.2)) }}
        >
          {svgContent}
        </svg>
      </View>
    );
  }

  // Native mobile fallback
  return (
    <View
      style={[
        styles.nativeBadge,
        {
          width: size,
          height: size,
          borderRadius: Math.max(3, Math.round(size * 0.2)),
          backgroundColor: brand.bg,
        },
        style,
      ]}
    >
      <Text style={[styles.nativeBadgeText, { color: brand.text, fontSize: Math.max(8, size * 0.42) }]}>
        {resolvedId.slice(0, 3)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  nativeBadge: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  nativeBadgeText: {
    fontWeight: '900',
  },
});

export default BankLogo;
