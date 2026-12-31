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
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystemLegacy from 'expo-file-system/legacy';
import {
  generatePromptPayPayload,
  generateQRCodeDataUri,
  generateQRCodeMatrix,
  generateQRCodeSvg,
} from '../utils/promptPayQR';
import { encodeQrMatrixToPngBase64 } from '../utils/qrPngEncoder';
import { TabIcon } from './TabIcon';
import { AdminManagementService, type OwnerPersonalBankConfig } from '../services/adminManagementService';
import { useLanguage } from '../context/LanguageContext';

const QR_SAVE_DIR_KEY = 'dumri_qr_save_dir_uri_v1';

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
  const { tr } = useLanguage();
  const [copied, setCopied] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [savingQr, setSavingQr] = useState(false);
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
    : (liveBank?.bank_name?.trim() || tr('ยังไม่ได้ตั้งค่าธนาคารรับเงิน', 'Receiving bank not configured'));

  const effectiveRecipientName = (recipientName && recipientName.trim())
    ? recipientName.trim()
    : (liveBank?.account_holder_name?.trim() || tr('กรุณาตั้งค่าบัญชีในระบบ Super Admin', 'Configure receiving account in Super Admin'));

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
        const res = await Share.share({ message: raw, title: tr('เลขที่บัญชีโอนเงิน DUMRI', 'DUMRI Bank Account Number') });
        if (res.action === Share.sharedAction) {
          setCopiedAccount(true);
          setTimeout(() => setCopiedAccount(false), 2500);
        }
      } catch {
        Alert.alert(tr('เลขที่บัญชีโอนเงิน', 'Bank Account Number'), raw);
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
        const res = await Share.share({ message: raw, title: tr('หมายเลขพร้อมเพย์ DUMRI', 'DUMRI PromptPay ID') });
        if (res.action === Share.sharedAction) {
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        }
      } catch {
        Alert.alert(tr('หมายเลขพร้อมเพย์', 'PromptPay ID'), raw);
      }
    }
  };

  const handleDownloadQrImage = async () => {
    if (savingQr) return;
    if (isPlaceholderAccount || !payload) {
      Alert.alert(
        tr('ไม่สามารถบันทึก QR ได้', 'Cannot Save QR Code'),
        tr('ยังไม่ได้ตั้งค่าบัญชีพร้อมเพย์รับเงินจริง', 'PromptPay receiving account is not configured yet.')
      );
      return;
    }
    const safeOrder =
      String(orderNo || 'order')
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 24) || 'order';
    const amtNum = Number(amount || 0);
    const amtFixed = Number.isFinite(amtNum) && amtNum >= 0.01 ? amtNum.toFixed(2) : '';
    const amtLabel = amtFixed ? Math.round(amtNum).toString() : 'open';
    const fileStem = `dumri-promptpay-qr-${safeOrder}-${amtLabel}thb`;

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
          a.download = `${fileStem}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setDownloadSuccess(true);
          setTimeout(() => setDownloadSuccess(false), 3500);
          return;
        }
      } catch {}
      Alert.alert(
        tr('แจ้งเตือน', 'Notice'),
        tr('สามารถแคปเจอร์หน้าจอเพื่อบันทึก QR Code ได้ทันทีครับ', 'You can take a screenshot to save this QR code right away.')
      );
      return;
    }

    setSavingQr(true);
    try {
      const matrix = qrMatrix.length > 0 ? qrMatrix : generateQRCodeMatrix(payload);
      const pngBase64 = encodeQrMatrixToPngBase64(matrix, { size: 480, quietZone: 36 });

      if (Platform.OS === 'android') {
        // Optional future-proof native MediaLibrary save when bundled in a newer APK
        try {
          const maybeReq = eval('require');
          const mediaLib = maybeReq ? maybeReq('expo-media-library') : null;
          if (mediaLib?.requestPermissionsAsync && mediaLib?.saveToLibraryAsync) {
            const permRes = await mediaLib.requestPermissionsAsync();
            if (permRes?.granted && FileSystemLegacy.cacheDirectory) {
              const cacheUri = `${FileSystemLegacy.cacheDirectory}${fileStem}.png`;
              await FileSystemLegacy.writeAsStringAsync(cacheUri, pngBase64, {
                encoding: FileSystemLegacy.EncodingType.Base64,
              });
              await mediaLib.saveToLibraryAsync(cacheUri);
              setDownloadSuccess(true);
              setTimeout(() => setDownloadSuccess(false), 3500);
              Alert.alert(
                tr('บันทึกรูปภาพ QR Code แล้ว', 'QR Code Saved'),
                tr(
                  'บันทึกไฟล์ PNG ลงคลังรูปภาพเรียบร้อย เปิดแอปธนาคารแล้วกด "สแกน → เลือกรูปภาพ" ได้เลยครับ',
                  'Saved PNG to your gallery. Open your banking app and tap "Scan → Select Image".'
                )
              );
              return;
            }
          }
        } catch {}

        // Primary OTA-ready Android Gallery save via StorageAccessFramework (100% on-device, zero browser)
        const writePngToSafDir = async (targetDirUri: string) => {
          const createdUri = await FileSystemLegacy.StorageAccessFramework.createFileAsync(
            targetDirUri,
            fileStem,
            'image/png'
          );
          await FileSystemLegacy.StorageAccessFramework.writeAsStringAsync(createdUri, pngBase64, {
            encoding: FileSystemLegacy.EncodingType.Base64,
          });
          return createdUri;
        };

        let dirUri = await AsyncStorage.getItem(QR_SAVE_DIR_KEY).catch(() => null);
        if (dirUri) {
          try {
            await writePngToSafDir(dirUri);
            setDownloadSuccess(true);
            setTimeout(() => setDownloadSuccess(false), 3500);
            Alert.alert(
              tr('บันทึกรูปภาพ QR Code แล้ว', 'QR Code Saved'),
              tr(
                'บันทึกไฟล์ PNG ลงคลังรูปภาพเรียบร้อย เปิดแอปธนาคารแล้วกด "สแกน → เลือกรูปภาพ" ได้เลยครับ',
                'Saved PNG to your gallery. Open your banking app and tap "Scan → Select Image".'
              )
            );
            return;
          } catch {
            await AsyncStorage.removeItem(QR_SAVE_DIR_KEY).catch(() => {});
            dirUri = null;
          }
        }

        const picturesRootUri =
          FileSystemLegacy.StorageAccessFramework.getUriForDirectoryInRoot('Pictures');
        const perm = await FileSystemLegacy.StorageAccessFramework.requestDirectoryPermissionsAsync(
          picturesRootUri
        );
        if (!perm.granted || !perm.directoryUri) {
          Alert.alert(
            tr('ยังไม่ได้เลือกโฟลเดอร์บันทึกรูปภาพ', 'Folder Not Selected'),
            tr(
              'กดปุ่มบันทึกอีกครั้งแล้วเลือกโฟลเดอร์ Pictures (หรือสร้างโฟลเดอร์ Dumri) เพื่อให้บันทึกลงคลังรูปภาพอัตโนมัติในครั้งถัดไปครับ',
              'Tap Save again and choose your Pictures folder so future QR codes save automatically.'
            )
          );
          return;
        }
        await AsyncStorage.setItem(QR_SAVE_DIR_KEY, perm.directoryUri).catch(() => {});
        await writePngToSafDir(perm.directoryUri);
        setDownloadSuccess(true);
        setTimeout(() => setDownloadSuccess(false), 3500);
        Alert.alert(
          tr('บันทึกรูปภาพ QR Code แล้ว', 'QR Code Saved'),
          tr(
            'บันทึกไฟล์ PNG ลงคลังรูปภาพเรียบร้อย เปิดแอปธนาคารแล้วกด "สแกน → เลือกรูปภาพ" ได้เลยครับ',
            'Saved PNG to your gallery. Open your banking app and tap "Scan → Select Image".'
          )
        );
        return;
      }

      // iOS: write PNG locally to cache & open native Share sheet ("Save Image" to Photos)
      const localUri = `${FileSystemLegacy.cacheDirectory}${fileStem}.png`;
      await FileSystemLegacy.writeAsStringAsync(localUri, pngBase64, {
        encoding: FileSystemLegacy.EncodingType.Base64,
      });
      const shareRes = await Share.share({
        url: localUri,
        title: 'PromptPay QR Code',
      });
      if (shareRes.action !== Share.dismissedAction) {
        setDownloadSuccess(true);
        setTimeout(() => setDownloadSuccess(false), 3500);
      }
    } catch {
      Alert.alert(
        tr('ไม่สามารถบันทึกรูปภาพ QR ได้', 'Could Not Save QR Code'),
        tr(
          'กรุณาลองกดบันทึกอีกครั้ง หรือแคปเจอร์หน้าจอนี้เพื่อสแกนจ่ายในแอปธนาคารได้ทันทีครับ',
          'Please try again or take a screenshot to scan directly in your banking app.'
        )
      );
    } finally {
      setSavingQr(false);
    }
  };

  return (
    <View style={styles.cardContainer}>
      {/* Compact PromptPay Header with Amount */}
      <View style={styles.promptpayHeader}>
        <View style={styles.brandRow}>
          <Image
            source={require('../assets/banks/PromptPay.png')}
            style={styles.promptpayLogo}
            resizeMode="contain"
          />
          <Text style={styles.promptpayTitle}>{tr('พร้อมเพย์ QR', 'PromptPay QR')}</Text>
        </View>
        <View style={styles.headerAmountPill}>
          <Text style={styles.headerAmountText}>฿{Number(amount || 0).toFixed(2)}</Text>
        </View>
      </View>

      {/* QR Code Graphic Frame + Save Button */}
      <View style={styles.qrFrameWrapper}>
        <View style={styles.qrFrame}>
          {!bankLoaded ? (
            <View style={{ width: 206, height: 206, alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <ActivityIndicator size="large" color="#003B64" />
              <Text style={{ color: '#475569', fontSize: 12, fontWeight: '600' }}>
                {tr('กำลังโหลด QR...', 'Loading QR...')}
              </Text>
            </View>
          ) : isPlaceholderAccount ? (
            <View style={{ width: 206, height: 206, alignItems: 'center', justifyContent: 'center', padding: 12, gap: 6 }}>
              <Text style={{ fontSize: 26 }}>⚠️</Text>
              <Text style={{ color: '#B45309', fontSize: 13, fontWeight: '800', textAlign: 'center' }}>
                {tr('ยังไม่ตั้งค่าบัญชีรับเงิน', 'Account not configured')}
              </Text>
            </View>
          ) : Platform.OS === 'web' ? (
            // @ts-ignore
            <img
              src={qrDataUri}
              alt={`PromptPay QR Code ฿${Number(amount || 0).toFixed(2)}`}
              style={{
                width: 206,
                height: 206,
                display: 'block',
                borderRadius: 8,
              }}
            />
          ) : qrMatrix.length > 0 ? (
            <View
              style={{
                width: 206,
                height: 206,
                backgroundColor: '#FFFFFF',
                padding: 8,
                borderRadius: 8,
                justifyContent: 'center',
                alignItems: 'center',
              }}
            >
              {(() => {
                const cellSize = 190 / qrMatrix.length;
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
            <View style={{ width: 206, height: 206, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#64748B', fontSize: 12 }}>
                {tr('สร้าง QR ไม่สำเร็จ', 'Unable to generate QR')}
              </Text>
            </View>
          )}
        </View>

        {showSaveButton && (
          <TouchableOpacity
            style={[
              styles.saveImageBtn,
              downloadSuccess && styles.saveImageBtnSuccess,
              savingQr && { opacity: 0.7 },
            ]}
            onPress={handleDownloadQrImage}
            disabled={savingQr}
            activeOpacity={0.85}
          >
            <Text style={[styles.saveImageBtnText, downloadSuccess && { color: '#15803D' }]}>
              {savingQr
                ? tr('กำลังบันทึก...', 'Saving...')
                : downloadSuccess
                  ? tr('✓ บันทึกรูปแล้ว', '✓ Saved')
                  : tr('บันทึกรูป QR', 'Save QR Image')}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Minimal Recipient Summary (2-3 crisp lines) */}
      <View style={styles.detailsBox}>
        <View style={styles.detailRow}>
          <Text style={styles.detailValuePrimary} numberOfLines={1}>
            {effectiveRecipientName}
          </Text>
          <Text style={styles.detailBankText} numberOfLines={1}>
            {effectiveBankName}
          </Text>
        </View>

        <View style={styles.detailRow}>
          <Text style={styles.detailLabel}>
            {tr('พร้อมเพย์', 'PromptPay')}{' '}
            <Text style={styles.promptpayIdHighlight}>{formattedPromptPayId}</Text>
          </Text>
          <TouchableOpacity
            style={[styles.copyBtn, copied && styles.copyBtnSuccess]}
            onPress={handleCopyPromptPay}
            activeOpacity={0.8}
          >
            <Text style={styles.copyBtnText}>
              {copied ? tr('✓ แล้ว', '✓ Copied') : tr('คัดลอก', 'Copy')}
            </Text>
          </TouchableOpacity>
        </View>

        {effectiveAccountNumber &&
        effectiveAccountNumber.replace(/[^0-9]/g, '') !==
          (effectivePromptPay || '').replace(/[^0-9]/g, '') ? (
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>
              {tr('เลขบัญชี', 'Account')}{' '}
              <Text style={styles.accountNumberHighlight}>{effectiveAccountNumber}</Text>
            </Text>
            <TouchableOpacity
              style={[styles.copyBtn, copiedAccount && styles.copyBtnSuccess]}
              onPress={handleCopyAccount}
              activeOpacity={0.8}
            >
              <Text style={styles.copyBtnText}>
                {copiedAccount ? tr('✓ แล้ว', '✓ Copied') : tr('คัดลอก', 'Copy')}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {orderNo ? (
          <View style={styles.detailRow}>
            <Text style={styles.detailLabel}>{tr('อ้างอิง', 'Ref')}</Text>
            <Text style={styles.orderNoText}>#{String(orderNo).replace(/^#+/, '')}</Text>
          </View>
        ) : null}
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
    marginVertical: 8,
  },
  promptpayHeader: {
    backgroundColor: '#003B64',
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 2,
    borderBottomColor: '#00A3E0',
    gap: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  promptpayLogo: {
    width: 30,
    height: 30,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
  },
  promptpayTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  headerAmountPill: {
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  headerAmountText: {
    color: '#003B64',
    fontSize: 15.5,
    fontWeight: '900',
  },
  qrFrameWrapper: {
    alignItems: 'center',
    paddingTop: 14,
    paddingBottom: 12,
    backgroundColor: '#F8FAFC',
    gap: 10,
  },
  qrFrame: {
    backgroundColor: '#FFFFFF',
    padding: 8,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.14,
    shadowRadius: 6,
    elevation: 4,
  },
  detailsBox: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
    gap: 6,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  detailValuePrimary: {
    color: '#0F172A',
    fontSize: 13.5,
    fontWeight: '800',
    flex: 1,
  },
  detailBankText: {
    color: '#64748B',
    fontSize: 11.5,
    fontWeight: '600',
    maxWidth: '45%',
    textAlign: 'right',
  },
  detailLabel: {
    color: '#475569',
    fontSize: 12,
    fontWeight: '600',
    flexShrink: 1,
  },
  accountNumberHighlight: {
    color: '#047857',
    fontSize: 13,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  promptpayIdHighlight: {
    color: '#0369A1',
    fontSize: 13,
    fontWeight: '800',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  copyBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 9,
    paddingVertical: 3,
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
    fontSize: 12,
    fontWeight: '700',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  saveImageBtn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 999,
    paddingVertical: 7,
    paddingHorizontal: 18,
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
    fontSize: 12.5,
    fontWeight: '800',
  },
});
