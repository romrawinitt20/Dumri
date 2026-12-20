import React, { useState, useMemo, useEffect } from 'react';
import {
  ActivityIndicator,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  Platform,
  Alert,
  Share,
  Linking,
} from 'react-native';
import {
  generatePromptPayPayload,
  generateQRCodeDataUri,
  generateQRCodeMatrix,
  generateQRCodeSvg,
} from '../utils/promptPayQR';
import { TabIcon } from './TabIcon';
import { AdminManagementService, type OwnerPersonalBankConfig } from '../services/adminManagementService';

export interface PromptPayQRCodeCardProps {
  amount: number;
  promptpayId?: string;
  accountNumber?: string;
  recipientName?: string;
  bankName?: string;
  orderNo?: string;
  showSaveButton?: boolean;
}

export function PromptPayQRCodeCard({
  amount,
  promptpayId,
  accountNumber,
  recipientName,
  bankName,
  orderNo,
  showSaveButton = true,
}: PromptPayQRCodeCardProps) {
  const [copied, setCopied] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [copiedAccount, setCopiedAccount] = useState(false);
  const hasExplicitTarget = Boolean(
    promptpayId && promptpayId.trim() && promptpayId.replace(/[^0-9]/g, '') !== '0800000000'
  );
  const [liveBank, setLiveBank] = useState<OwnerPersonalBankConfig | null>(null);
  const [bankLoaded, setBankLoaded] = useState<boolean>(hasExplicitTarget);

  useEffect(() => {
    let isMounted = true;
    const loadBank = () => {
      AdminManagementService.getOwnerBankConfig()
        .then((cfg) => {
          if (isMounted) {
            setLiveBank(cfg);
            setBankLoaded(true);
          }
        })
        .catch(() => {
          if (isMounted) setBankLoaded(true);
        });
    };
    loadBank();
    const unsub = AdminManagementService.subscribe(loadBank);
    return () => {
      isMounted = false;
      unsub();
    };
  }, []);

  const effectivePromptPay = hasExplicitTarget
    ? promptpayId!.trim()
    : (liveBank?.promptpay_id?.trim() || '');

  const effectiveAccountNumber = (accountNumber && accountNumber.trim())
    ? accountNumber.trim()
    : (liveBank?.account_number?.trim() || '');

  const effectiveBankName = (bankName && bankName.trim())
    ? bankName.trim()
    : (liveBank?.bank_name?.trim() || 'ยังไม่ได้ตั้งค่าธนาคารรับเงิน');

  const effectiveRecipientName = (recipientName && recipientName.trim())
    ? recipientName.trim()
    : (liveBank?.account_holder_name?.trim() || 'กรุณาตั้งค่าบัญชีในระบบ Super Admin');

  const effectivePromptPayTarget = (effectivePromptPay && effectivePromptPay.trim())
    ? effectivePromptPay.trim()
    : effectiveAccountNumber;

  const isPlaceholderAccount =
    !effectivePromptPayTarget ||
    effectivePromptPayTarget.replace(/[^0-9]/g, '') === '0800000000' ||
    effectivePromptPayTarget.includes('x');

  // Generate payload, SVG (web), and boolean matrix (native iOS/Android) dynamically bound to exact amount
  const { payload, qrDataUri, qrSvg, qrMatrix } = useMemo(() => {
    if (!bankLoaded || isPlaceholderAccount) {
      return { payload: '', qrDataUri: '', qrSvg: '', qrMatrix: [] as boolean[][] };
    }
    const p = generatePromptPayPayload(effectivePromptPayTarget, amount);
    const uri = generateQRCodeDataUri(p, 260);
    const svg = generateQRCodeSvg(p, 260);
    const matrix = Platform.OS !== 'web' ? generateQRCodeMatrix(p) : [];
    return { payload: p, qrDataUri: uri, qrSvg: svg, qrMatrix: matrix };
  }, [bankLoaded, isPlaceholderAccount, effectivePromptPayTarget, amount]);

  // Format promptpay ID for human readability (080-000-0000)
  const formattedPromptPayId = useMemo(() => {
    const raw = (effectivePromptPay || '').replace(/[^0-9]/g, '');
    if (raw.length === 10) {
      return `${raw.substring(0, 3)}-${raw.substring(3, 6)}-${raw.substring(6)}`;
    }
    if (raw.length === 13) {
      return `${raw.substring(0, 1)}-${raw.substring(1, 5)}-${raw.substring(5, 10)}-${raw.substring(10, 12)}-${raw.substring(12)}`;
    }
    return effectivePromptPay;
  }, [effectivePromptPay]);

  const handleCopyAccount = async () => {
    const raw = (effectiveAccountNumber || '').replace(/[^0-9]/g, '');
    if (!raw) return;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(raw);
      setCopiedAccount(true);
      setTimeout(() => setCopiedAccount(false), 2500);
    } else {
      try {
        await Share.share({ message: raw, title: 'เลขที่บัญชีโอนเงิน DUMRI' });
        setCopiedAccount(true);
        setTimeout(() => setCopiedAccount(false), 2500);
      } catch {
        Alert.alert('เลขที่บัญชีโอนเงิน', raw);
      }
    }
  };

  const handleCopyPromptPay = async () => {
    const raw = (effectivePromptPay || '').replace(/[^0-9]/g, '');
    if (!raw) return;
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } else {
      try {
        await Share.share({ message: raw, title: 'หมายเลขพร้อมเพย์ DUMRI' });
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      } catch {
        Alert.alert('หมายเลขพร้อมเพย์', raw);
      }
    }
  };

  const handleDownloadQrImage = async () => {
    if (isPlaceholderAccount || !payload) {
      Alert.alert('ไม่สามารถบันทึก QR ได้', 'ยังไม่ได้ตั้งค่าบัญชีพร้อมเพย์รับเงินจริง');
      return;
    }
    const safeOrder = String(orderNo || 'order')
      .replace(/[^A-Za-z0-9_-]/g, '')
      .slice(0, 24) || 'order';
    const amtNum = Number(amount || 0);
    const amtFixed = Number.isFinite(amtNum) && amtNum >= 0.01 ? amtNum.toFixed(2) : '';
    const amtLabel = amtFixed ? Math.round(amtNum).toString() : 'open';

    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      try {
        const matrix = qrMatrix.length > 0 ? qrMatrix : generateQRCodeMatrix(payload);
        const size = 640;
        const quiet = 48;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (ctx && matrix.length > 0) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, size, size);
          const cellSize = Math.floor((size - quiet * 2) / matrix.length);
          const offset = Math.floor((size - cellSize * matrix.length) / 2);
          ctx.fillStyle = '#0F0F0F';
          for (let r = 0; r < matrix.length; r++) {
            for (let c = 0; c < matrix[r].length; c++) {
              if (matrix[r][c]) {
                ctx.fillRect(offset + c * cellSize, offset + r * cellSize, cellSize, cellSize);
              }
            }
          }
          const pngUrl = canvas.toDataURL('image/png');
          const a = document.createElement('a');
          a.href = pngUrl;
          a.download = `dumri-promptpay-qr-${safeOrder}-${amtLabel}thb.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setDownloadSuccess(true);
          setTimeout(() => setDownloadSuccess(false), 3500);
          return;
        }
      } catch {}
      Alert.alert('แจ้งเตือน', 'สามารถแคปเจอร์หน้าจอเพื่อบันทึก QR Code ได้ทันทีครับ');
      return;
    }

    try {
      const baseUrl =
        process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://yenzejmpdxbocgqpvogu.supabase.co';
      const qs: string[] = [];
      if (amtFixed) qs.push(`amount=${encodeURIComponent(amtFixed)}`);
      qs.push(`order=${encodeURIComponent(safeOrder)}`);
      qs.push(`download=${Platform.OS === 'android' ? '1' : '0'}`);
      const downloadUrl = `${baseUrl.replace(/\/+$/, '')}/functions/v1/dumri-promptpay-qr?${qs.join('&')}`;
      await Linking.openURL(downloadUrl);
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 3500);
      Alert.alert(
        Platform.OS === 'android' ? 'กำลังดาวน์โหลดรูป QR Code' : 'เปิดรูป QR Code แล้ว',
        Platform.OS === 'android'
          ? 'ไฟล์ภาพ PNG จะถูกบันทึกลงโฟลเดอร์ Download / อัลบั้มรูป จากนั้นเปิดแอปธนาคารแล้วกด "สแกน → เลือกรูปภาพ" ได้เลยครับ'
          : 'แตะค้างที่รูป QR Code หรือกดปุ่มแชร์แล้วเลือก "บันทึกรูปภาพ" จากนั้นเปิดแอปธนาคารเพื่อสแกนจ่ายได้เลยครับ'
      );
    } catch {
      Alert.alert(
        'ไม่สามารถเปิดลิงก์ดาวน์โหลดได้',
        'กรุณาตรวจสอบการเชื่อมต่ออินเทอร์เน็ต หรือแคปเจอร์หน้าจอเพื่อสแกนจ่ายในแอปธนาคารชั่วคราวครับ'
      );
    }
  };

  return (
    <View style={styles.cardContainer}>
      {/* Official Thai PromptPay Signature Banner */}
      <View style={styles.promptpayHeader}>
        <View style={styles.brandRow}>
          <Image
            source={require('../assets/banks/PromptPay.png')}
            style={styles.promptpayLogo}
            resizeMode="contain"
          />
          <View>
            <Text style={styles.promptpayTitle}>พร้อมเพย์ (PromptPay)</Text>
            <Text style={styles.promptpaySub}>สแกนจ่ายเงินได้ทุกธนาคาร</Text>
          </View>
        </View>
        <View style={styles.securityBadge}>
          <Text style={styles.securityBadgeText}>🔒 EMVCo Validated</Text>
        </View>
      </View>

      {/* QR Code Graphic Frame */}
      <View style={styles.qrFrameWrapper}>
        <View style={styles.qrFrame}>
          {!bankLoaded ? (
            <View style={{ width: 220, height: 220, alignItems: 'center', justifyContent: 'center', gap: 10 }}>
              <ActivityIndicator size="large" color="#003B64" />
              <Text style={{ color: '#475569', fontSize: 12, fontWeight: '600' }}>
                กำลังโหลดข้อมูลบัญชีพร้อมเพย์จริง...
              </Text>
            </View>
          ) : isPlaceholderAccount ? (
            <View style={{ width: 220, height: 220, alignItems: 'center', justifyContent: 'center', padding: 14, gap: 8 }}>
              <Text style={{ fontSize: 28 }}>⚠️</Text>
              <Text style={{ color: '#B45309', fontSize: 13, fontWeight: '800', textAlign: 'center' }}>
                ยังไม่ได้ตั้งค่าบัญชีรับเงินจริง
              </Text>
              <Text style={{ color: '#64748B', fontSize: 11, textAlign: 'center', lineHeight: 16 }}>
                Super Admin กรุณาระบุเลขบัญชีและพร้อมเพย์จริงในหน้าจัดการผู้ดูแลระบบก่อนรับโอน
              </Text>
            </View>
          ) : Platform.OS === 'web' ? (
            // On web render clean responsive HTML image or svg
            // @ts-ignore
            <img
              src={qrDataUri}
              alt={`PromptPay QR Code ฿${Number(amount || 0).toFixed(2)}`}
              style={{
                width: 220,
                height: 220,
                display: 'block',
                borderRadius: 8,
              }}
            />
          ) : qrMatrix.length > 0 ? (
            <View
              style={{
                width: 220,
                height: 220,
                backgroundColor: '#FFFFFF',
                padding: 8,
                borderRadius: 8,
                justifyContent: 'center',
                alignItems: 'center',
              }}
            >
              {(() => {
                const cellSize = 204 / qrMatrix.length;
                return qrMatrix.map((row, rIdx) => (
                  <View key={rIdx} style={{ flexDirection: 'row', height: cellSize }}>
                    {row.map((dark, cIdx) => (
                      <View
                        key={cIdx}
                        style={{
                          width: cellSize,
                          height: cellSize,
                          backgroundColor: dark ? '#0F172A' : '#FFFFFF',
                        }}
                      />
                    ))}
                  </View>
                ));
              })()}
            </View>
          ) : (
            <View style={{ width: 220, height: 220, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#64748B', fontSize: 12 }}>ไม่สามารถสร้าง QR ได้</Text>
            </View>
          )}
        </View>

        {/* Dynamic Amount Pill */}
        <View style={styles.amountPill}>
          <Text style={styles.amountPillLabel}>ยอดที่ต้องชำระ (ผูกกับ QR อัตโนมัติ):</Text>
          <Text style={styles.amountPillValue}>{Number(amount || 0).toFixed(2)} ฿</Text>
        </View>
      </View>

      {/* Recipient Details Card */}
      <View style={styles.detailsBox}>
        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>ชื่อบัญชีผู้รับ:</Text>
          <Text style={styles.detailValue} numberOfLines={1}>
            {effectiveRecipientName}
          </Text>
        </View>

        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>ธนาคาร / ช่องทาง:</Text>
          <Text style={styles.detailValue}>{effectiveBankName}</Text>
        </View>

        {effectiveAccountNumber ? (
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>เลขที่บัญชีธนาคาร:</Text>
            <View style={styles.copyRow}>
              <Text style={styles.accountNumberHighlight}>{effectiveAccountNumber}</Text>
              <TouchableOpacity
                style={[styles.copyBtn, copiedAccount && styles.copyBtnSuccess]}
                onPress={handleCopyAccount}
                activeOpacity={0.8}
              >
                <Text style={styles.copyBtnText}>
                  {copiedAccount ? '✓ คัดลอกแล้ว' : '📋 คัดลอก'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ) : null}

        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>หมายเลขพร้อมเพย์:</Text>
          <View style={styles.copyRow}>
            <Text style={styles.promptpayIdHighlight}>{formattedPromptPayId}</Text>
            <TouchableOpacity
              style={[styles.copyBtn, copied && styles.copyBtnSuccess]}
              onPress={handleCopyPromptPay}
              activeOpacity={0.8}
            >
              <Text style={styles.copyBtnText}>
                {copied ? '✓ คัดลอกแล้ว' : '📋 คัดลอก'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {orderNo && (
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>เลขอ้างอิงออเดอร์:</Text>
            <Text style={styles.orderNoText}>#{orderNo}</Text>
          </View>
        )}
      </View>

      {/* Action Buttons */}
      {showSaveButton && (
        <View style={styles.actionRow}>
          <TouchableOpacity
            style={[styles.saveImageBtn, downloadSuccess && styles.saveImageBtnSuccess]}
            onPress={handleDownloadQrImage}
            activeOpacity={0.85}
          >
            <Text style={styles.saveImageBtnText}>
              {downloadSuccess ? '✓ บันทึกรูปภาพแล้ว' : '💾 บันทึกรูปภาพ QR Code'}
            </Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Footer Instructions */}
      <View style={styles.footerInstruction}>
        <Text style={styles.footerInstructionText}>
          💡 เปิดแอปธนาคารของคุณ (KBank, SCB, KTB, BBL, TTb ฯลฯ) แล้วกด “สแกนจ่าย”
          ยอดเงินจะแสดงตามจริงโดยไม่ต้องพิมพ์ตัวเลขเอง
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  cardContainer: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    overflow: 'hidden',
    marginVertical: 12,
  },
  promptpayHeader: {
    backgroundColor: '#003B64',
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 2,
    borderBottomColor: '#00A3E0',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  promptpayLogo: {
    width: 38,
    height: 38,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
  },
  promptpayTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  promptpaySub: {
    color: '#BAE6FD',
    fontSize: 11,
    fontWeight: '500',
  },
  securityBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.25)',
  },
  securityBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  qrFrameWrapper: {
    alignItems: 'center',
    paddingVertical: 18,
    backgroundColor: '#F8FAFC',
  },
  qrFrame: {
    backgroundColor: '#FFFFFF',
    padding: 10,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 6,
  },
  amountPill: {
    marginTop: 14,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
  },
  amountPillLabel: {
    color: '#475569',
    fontSize: 11,
    fontWeight: '600',
  },
  amountPillValue: {
    color: '#B45309',
    fontSize: 20,
    fontWeight: '900',
    marginTop: 2,
  },
  detailsBox: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#F8FAFC',
    gap: 8,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '500',
  },
  detailValue: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '600',
    maxWidth: '65%',
    textAlign: 'right',
  },
  copyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  accountNumberHighlight: {
    color: '#047857',
    fontSize: 14,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  promptpayIdHighlight: {
    color: '#0369A1',
    fontSize: 14,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  copyBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  copyBtnSuccess: {
    backgroundColor: '#DCFCE7',
    borderColor: '#059669',
  },
  copyBtnText: {
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '700',
  },
  orderNoText: {
    color: '#B45309',
    fontSize: 13,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  actionRow: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    backgroundColor: '#F8FAFC',
  },
  saveImageBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingVertical: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  saveImageBtnSuccess: {
    backgroundColor: '#DCFCE7',
    borderColor: '#059669',
  },
  saveImageBtnText: {
    color: '#0F172A',
    fontSize: 13,
    fontWeight: '700',
  },
  footerInstruction: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
  },
  footerInstructionText: {
    color: '#64748B',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'center',
  },
});
