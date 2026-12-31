import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { makeFontStyle } from '../theme/typography';
import {
  DEFAULT_PRINTER_CONFIG,
  MerchantPrinterConfig,
  normalizeReceiptOrder,
  PaperWidthMm,
  PrinterLiveStatus,
  ReceiptTicketType,
} from '../utils/thermalReceipt';
import { MerchantPrinterPosService } from '../services/merchantPrinterPosService';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';

interface MerchantReceiptModalProps {
  visible: boolean;
  onClose: () => void;
  order: any | null;
  merchantId: number;
  shopName?: string;
  onOpenPrinterSettings?: () => void;
}

function formatBaht(val: number): string {
  const num = Number(val || 0);
  return Number.isInteger(num) ? `${num}` : num.toFixed(2);
}

export function MerchantReceiptModal({
  visible,
  onClose,
  order,
  merchantId,
  shopName,
  onOpenPrinterSettings,
}: MerchantReceiptModalProps) {
  const sheetBottomPad = useSafeSheetPadding(16);
  const [ticketType, setTicketType] = useState<ReceiptTicketType>('bag');
  const [paperWidth, setPaperWidth] = useState<PaperWidthMm>(80);
  const [printerConfig, setPrinterConfig] = useState<MerchantPrinterConfig>(DEFAULT_PRINTER_CONFIG);
  const [printerStatus, setPrinterStatus] = useState<PrinterLiveStatus | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshLiveStatus = async (cfg?: MerchantPrinterConfig) => {
    setCheckingStatus(true);
    try {
      const detected = await MerchantPrinterPosService.autoDetectAndConnectPrinter(
        merchantId,
        cfg || printerConfig
      );
      setPrinterConfig(detected.config);
      setPrinterStatus(detected.status);
    } finally {
      setCheckingStatus(false);
    }
  };

  useEffect(() => {
    if (!visible) return;
    setStatusBanner(null);
    MerchantPrinterPosService.autoDetectAndConnectPrinter(merchantId)
      .then((detected) => {
        setPrinterConfig(detected.config);
        setPaperWidth(detected.config.paperWidthMm);
        setPrinterStatus(detected.status);
      })
      .catch(() => {});
    const unsub = MerchantPrinterPosService.subscribePrinterAutoEvents(() => {
      refreshLiveStatus();
    });
    return () => unsub();
  }, [visible, merchantId]);

  if (!order) return null;

  const normalized = normalizeReceiptOrder(order, shopName || 'ร้านค้า DUMRI');
  const totalQty = normalized.order_items.reduce((sum, it) => sum + it.quantity, 0);
  const timeLabel = (() => {
    const d = new Date(normalized.created_at);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString('th-TH', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  })();

  const isPickup = normalized.delivery_mode === 'pickup';
  const isAbb = Boolean(normalized.vat_enabled && Number(normalized.vat_amount || 0) > 0);
  const formattedTaxId = (() => {
    const d = String(normalized.merchant_tax_id || '').replace(/[^0-9]/g, '');
    return d.length === 13
      ? `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}`
      : d;
  })();
  const isCashDue =
    !isPickup &&
    String(normalized.payment_method || '').toLowerCase() === 'cash' &&
    String(normalized.payment_status || '').toLowerCase() !== 'paid';

  const enabledCopyCount =
    (printerConfig.printKitchenCopy ? 1 : 0) +
    (printerConfig.printBagCopy ? 1 : 0) +
    (printerConfig.printMerchantCopy ? 1 : 0);

  const handlePrintSingle = async () => {
    setPrinting(true);
    setStatusBanner(null);
    try {
      const res = await MerchantPrinterPosService.printSingleTicket({
        merchantId,
        order: normalized,
        ticketType,
        paperWidthMm: paperWidth,
        triggerSource: 'manual',
        shopName: normalized.shop_name,
        configOverride: { ...printerConfig, paperWidthMm: paperWidth },
      });
      setStatusBanner({ ok: res.ok, text: res.message });
    } catch (err: any) {
      setStatusBanner({ ok: false, text: err?.message || 'ไม่สามารถส่งคำสั่งพิมพ์ได้' });
    } finally {
      setPrinting(false);
    }
  };

  const handlePrintConfiguredSet = async () => {
    setPrinting(true);
    setStatusBanner(null);
    try {
      const res = await MerchantPrinterPosService.printConfiguredTicketSet({
        merchantId,
        order: normalized,
        triggerSource: 'manual',
        shopName: normalized.shop_name,
        configOverride: { ...printerConfig, paperWidthMm: paperWidth },
      });
      setStatusBanner({
        ok: res.ok,
        text: res.ok
          ? `สั่งปริ้นสำเร็จครบชุด (${res.printed.length} ใบ • ${paperWidth}mm)`
          : res.messages[0] || 'พิมพ์บางรายการไม่สำเร็จ',
      });
    } catch (err: any) {
      setStatusBanner({ ok: false, text: err?.message || 'พิมพ์ชุดบิลไม่สำเร็จ' });
    } finally {
      setPrinting(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.sheet, { paddingBottom: sheetBottomPad }]}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>บิลออเดอร์ #{normalized.order_no}</Text>
              <Text style={styles.headerSub}>
                {printerConfig.printerName} • {paperWidth}mm •{' '}
                {printerConfig.autoPrintEnabled
                  ? printerConfig.autoPrintTrigger === 'on_incoming'
                    ? 'ปริ้นออโต้เมื่อออเดอร์เข้า'
                    : 'ปริ้นออโต้เมื่อกดรับ'
                  : 'โหมดปริ้นด้วยมือ'}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {onOpenPrinterSettings && (
                <TouchableOpacity
                  style={styles.settingsChip}
                  onPress={() => {
                    onClose();
                    onOpenPrinterSettings();
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={styles.settingsChipText}>ตั้งค่า POS</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.8}>
                <Text style={styles.closeBtnText}>✕</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* Live Printer Status Strip */}
          {printerStatus && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: 16,
                paddingVertical: 8,
                backgroundColor:
                  printerStatus.status === 'connected'
                    ? '#F0FDF4'
                    : '#F8FAFC',
                borderBottomWidth: 1,
                borderBottomColor:
                  printerStatus.status === 'connected'
                    ? '#BBF7D0'
                    : '#E2E8F0',
                gap: 8,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor:
                      printerStatus.status === 'connected'
                        ? '#16A34A'
                        : printerStatus.status === 'ready'
                        ? '#D97706'
                        : '#DC2626',
                  }}
                />
                <Text
                  style={{
                    fontSize: 12,
                    color: '#0F172A',
                    fontWeight: '800',
                    flexShrink: 1,
                  }}
                  numberOfLines={1}
                >
                  {printerStatus.printerName} •{' '}
                  <Text
                    style={{
                      color:
                        printerStatus.status === 'connected'
                          ? '#166534'
                          : printerStatus.status === 'ready'
                          ? '#854D0E'
                          : '#991B1B',
                    }}
                  >
                    {printerStatus.statusLabel}
                  </Text>
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => refreshLiveStatus()}
                disabled={checkingStatus}
                style={{
                  paddingHorizontal: 9,
                  paddingVertical: 4,
                  borderRadius: 7,
                  backgroundColor: '#FFFFFF',
                  borderWidth: 1,
                  borderColor: '#CBD5E1',
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: '800', color: '#0F172A' }}>
                  {checkingStatus ? 'กำลังเช็ค...' : 'เช็คสถานะ'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Ticket Type & Paper Width Controls */}
          <View style={styles.controlBar}>
            <View style={styles.segmentWrap}>
              {(
                [
                  { key: 'bag', label: 'ใบแปะถุง' },
                  { key: 'kitchen', label: 'ใบสั่งครัว' },
                  { key: 'merchant', label: 'สำเนาร้าน' },
                ] as { key: ReceiptTicketType; label: string }[]
              ).map((tab) => {
                const active = ticketType === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                    onPress={() => setTicketType(tab.key)}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View style={styles.widthRow}>
              <Text style={styles.widthLabel}>ขนาดกระดาษความร้อน:</Text>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {([58, 80] as PaperWidthMm[]).map((w) => {
                  const active = paperWidth === w;
                  return (
                    <TouchableOpacity
                      key={w}
                      style={[styles.widthPill, active && styles.widthPillActive]}
                      onPress={() => setPaperWidth(w)}
                      activeOpacity={0.8}
                    >
                      <Text style={[styles.widthPillText, active && styles.widthPillTextActive]}>
                        {w}mm
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>

          {/* Live Thermal Paper Preview */}
          <ScrollView
            style={styles.previewArea}
            contentContainerStyle={styles.previewContent}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[
                styles.thermalPaper,
                paperWidth === 58 ? styles.thermalPaper58 : styles.thermalPaper80,
              ]}
            >
              {/* Receipt Header */}
              <View style={styles.receiptCenterBlock}>
                {ticketType === 'kitchen' ? (
                  <Text style={styles.receiptHeadingBold}>*** ใบสั่งครัว (KITCHEN) ***</Text>
                ) : ticketType === 'merchant' ? (
                  <>
                    <Text style={styles.receiptHeadingBold}>DUMRI • สำเนาร้านค้า</Text>
                    <Text style={styles.receiptShopName}>{normalized.shop_name}</Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.receiptBrand}>DUMRI ดำริ</Text>
                    {isAbb && (
                      <Text style={styles.receiptHeadingBold}>
                        ใบเสร็จรับเงิน / ใบกำกับภาษีอย่างย่อ (ABB)
                      </Text>
                    )}
                    <Text style={styles.receiptShopName}>
                      {isAbb ? normalized.merchant_tax_name || normalized.shop_name : normalized.shop_name}
                    </Text>
                    {isAbb && !!formattedTaxId && (
                      <Text style={styles.receiptMuted}>
                        TAX ID: {formattedTaxId} ({normalized.merchant_tax_branch || 'สำนักงานใหญ่'})
                      </Text>
                    )}
                    {!!normalized.shop_address && (
                      <Text style={styles.receiptMuted}>{normalized.shop_address}</Text>
                    )}
                    {!!printerConfig.headerNote && (
                      <Text style={styles.receiptMuted}>{printerConfig.headerNote}</Text>
                    )}
                  </>
                )}

                <Text
                  style={[
                    styles.receiptQueueNo,
                    paperWidth === 58 && { fontSize: 22 },
                  ]}
                >
                  #{normalized.order_no}
                </Text>
                <Text style={styles.receiptMuted}>
                  {timeLabel}
                  {normalized.shop_order_seq ? ` • บิลที่ ${normalized.shop_order_seq}` : ''}
                </Text>

                {ticketType !== 'merchant' && (
                  <View style={[styles.modeBox, isPickup && styles.modeBoxPickup]}>
                    <Text style={[styles.modeBoxText, isPickup && styles.modeBoxTextPickup]}>
                      {isPickup ? 'รับเองที่ร้าน (ชำระแล้ว)' : 'ไรเดอร์ DUMRI มารับ'}
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.dashedDivider} />

              {/* Bag Customer Info */}
              {ticketType === 'bag' && (
                <>
                  <View style={{ gap: 2 }}>
                    <Text style={styles.receiptMetaLine}>
                      ลูกค้า: {normalized.customer_name}
                      {normalized.contact_phone ? ` (${normalized.contact_phone})` : ''}
                    </Text>
                    {!isPickup && !!normalized.drop_address && (
                      <Text style={styles.receiptMetaLine} numberOfLines={2}>
                        ส่งที่: {normalized.drop_address}
                      </Text>
                    )}
                  </View>
                  <View style={styles.dashedDivider} />
                </>
              )}

              {/* Order Items */}
              <View style={{ gap: ticketType === 'kitchen' ? 10 : 6 }}>
                {normalized.order_items.map((it) => (
                  <View key={String(it.id)}>
                    {ticketType === 'kitchen' ? (
                      <Text style={styles.kitchenItemName}>
                        {it.quantity}x {it.item_name}
                      </Text>
                    ) : (
                      <View style={styles.receiptRow}>
                        <Text style={styles.receiptItemLeft}>
                          {it.quantity}x {it.item_name}
                        </Text>
                        <Text style={styles.receiptItemRight}>฿{formatBaht(it.line_total)}</Text>
                      </View>
                    )}

                    {ticketType !== 'merchant' &&
                      (it.order_item_options || []).map((opt, idx) => (
                        <Text key={idx} style={styles.receiptOptionLine}>
                          + {opt.option_name}
                        </Text>
                      ))}

                    {ticketType !== 'merchant' && !!it.note && (
                      <View
                        style={
                          ticketType === 'kitchen'
                            ? styles.kitchenNoteBox
                            : styles.bagNoteWrap
                        }
                      >
                        <Text
                          style={
                            ticketType === 'kitchen'
                              ? styles.kitchenNoteText
                              : styles.bagNoteText
                          }
                        >
                          หมายเหตุ: {it.note}
                        </Text>
                      </View>
                    )}
                  </View>
                ))}
              </View>

              <View style={styles.dashedDivider} />

              {/* Footer Totals by Ticket Type */}
              {ticketType === 'kitchen' ? (
                <Text style={styles.receiptCenterBold}>
                  รวมทั้งหมด {totalQty} รายการ • ตรวจสอบก่อนปิดถุง
                </Text>
              ) : ticketType === 'merchant' ? (
                <View style={{ gap: 4 }}>
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptMetaBold}>
                      {isAbb ? 'ยอดขายอาหาร (ก่อน VAT)' : 'ยอดขายค่าอาหาร'}
                    </Text>
                    <Text style={styles.receiptMetaBold}>
                      ฿{formatBaht(isAbb ? normalized.pre_vat_subtotal ?? normalized.subtotal : normalized.subtotal)}
                    </Text>
                  </View>
                  {Number(normalized.merchant_discount_amount || 0) > 0 && (
                    <View style={styles.receiptRow}>
                      <Text style={styles.receiptMetaLine}>-ส่วนลดโปรโมชั่นร้าน</Text>
                      <Text style={styles.receiptMetaLine}>
                        -฿{formatBaht(normalized.merchant_discount_amount || 0)}
                      </Text>
                    </View>
                  )}
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptMetaLine}>หัก GP ({normalized.gp_percent}%)</Text>
                    <Text style={styles.receiptMetaLine}>-฿{formatBaht(normalized.gp_amount)}</Text>
                  </View>
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptMetaLine}>ค่าบริการระบบร้าน</Text>
                    <Text style={styles.receiptMetaLine}>
                      -฿{formatBaht(normalized.merchant_platform_fee)}
                    </Text>
                  </View>
                  {isAbb && (
                    <View style={styles.receiptRow}>
                      <Text style={styles.receiptMetaLine}>
                        คืน VAT ({normalized.vat_rate}%) ให้ร้าน 100%
                      </Text>
                      <Text style={styles.receiptMetaBold}>
                        +฿{formatBaht(normalized.vat_amount || 0)}
                      </Text>
                    </View>
                  )}
                  <View style={styles.solidLine} />
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptNetLabel}>ร้านรับสุทธิ</Text>
                    <Text style={styles.receiptNetLabel}>
                      ฿{formatBaht(normalized.merchant_payout)}
                    </Text>
                  </View>
                  <Text style={[styles.receiptMuted, { textAlign: 'center', marginTop: 6 }]}>
                    สำหรับร้านค้าเก็บตรวจสอบยอดเท่านั้น
                  </Text>
                </View>
              ) : (
                <View style={{ gap: 4 }}>
                  {isAbb ? (
                    <>
                      <View style={styles.receiptRow}>
                        <Text style={styles.receiptMetaLine}>
                          ค่าอาหาร (ก่อน VAT • {totalQty} รายการ)
                        </Text>
                        <Text style={styles.receiptMetaLine}>
                          ฿{formatBaht(normalized.pre_vat_subtotal ?? normalized.subtotal)}
                        </Text>
                      </View>
                      {Number(normalized.merchant_discount_amount || 0) > 0 && (
                        <View style={styles.receiptRow}>
                          <Text style={styles.receiptMetaLine}>-ส่วนลดโปรโมชั่นร้าน</Text>
                          <Text style={styles.receiptMetaLine}>
                            -฿{formatBaht(normalized.merchant_discount_amount || 0)}
                          </Text>
                        </View>
                      )}
                      <View style={styles.receiptRow}>
                        <Text style={styles.receiptMetaLine}>
                          {normalized.vat_mode === 'exclusive'
                            ? `+ภาษีมูลค่าเพิ่ม (+VAT ${normalized.vat_rate}%)`
                            : `ภาษีมูลค่าเพิ่ม (VAT ${normalized.vat_rate}%)`}
                        </Text>
                        <Text style={styles.receiptMetaLine}>
                          {normalized.vat_mode === 'exclusive' ? '+' : ''}฿{formatBaht(normalized.vat_amount || 0)}
                        </Text>
                      </View>
                    </>
                  ) : (
                    <>
                      <View style={styles.receiptRow}>
                        <Text style={styles.receiptMetaLine}>ค่าอาหาร ({totalQty} รายการ)</Text>
                        <Text style={styles.receiptMetaLine}>฿{formatBaht(normalized.subtotal)}</Text>
                      </View>
                      {Number(normalized.merchant_discount_amount || 0) > 0 && (
                        <View style={styles.receiptRow}>
                          <Text style={styles.receiptMetaLine}>-ส่วนลดโปรโมชั่นร้าน</Text>
                          <Text style={styles.receiptMetaLine}>
                            -฿{formatBaht(normalized.merchant_discount_amount || 0)}
                          </Text>
                        </View>
                      )}
                    </>
                  )}
                  {!isPickup && (
                    <View style={styles.receiptRow}>
                      <Text style={styles.receiptMetaLine}>
                        ค่าส่ง
                        {normalized.distance_km ? ` (${normalized.distance_km.toFixed(1)} กม.)` : ''}
                      </Text>
                      <Text style={styles.receiptMetaLine}>
                        ฿{formatBaht(normalized.delivery_fee)}
                      </Text>
                    </View>
                  )}
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptMetaLine}>ค่าระบบแพลตฟอร์ม</Text>
                    <Text style={styles.receiptMetaLine}>
                      ฿{formatBaht(normalized.platform_fee)}
                    </Text>
                  </View>
                  <View style={styles.solidLine} />
                  <View style={styles.receiptRow}>
                    <Text style={styles.receiptNetLabel}>รวมสุทธิ</Text>
                    <Text style={styles.receiptNetLabel}>
                      ฿{formatBaht(normalized.total_amount)}
                    </Text>
                  </View>
                  <View style={[styles.payStatusBox, isCashDue && styles.payStatusBoxCash]}>
                    <Text style={[styles.payStatusText, isCashDue && styles.payStatusTextCash]}>
                      {isPickup
                        ? 'ชำระพร้อมเพย์แล้ว (รับเองที่ร้าน)'
                        : isCashDue
                        ? `เก็บเงินสดจากลูกค้า ฿${formatBaht(normalized.total_amount)}`
                        : 'ชำระพร้อมเพย์แล้ว (ไม่ต้องเก็บเงิน)'}
                    </Text>
                  </View>
                  <Text style={[styles.receiptMuted, { textAlign: 'center', marginTop: 6 }]}>
                    {printerConfig.footerNote || 'ขอบคุณที่ใช้บริการ DUMRI'}
                  </Text>
                  <Text style={styles.receiptBarcode}>
                    [||| || ||| || ||| #{normalized.order_no}]
                  </Text>
                </View>
              )}
            </View>
          </ScrollView>

          {/* Bottom Print Action Bar */}
          <View style={styles.footerBar}>
            {statusBanner && (
              <View
                style={[
                  styles.statusBanner,
                  statusBanner.ok ? styles.statusBannerOk : styles.statusBannerErr,
                ]}
              >
                <Text
                  style={[
                    styles.statusBannerText,
                    statusBanner.ok ? styles.statusBannerTextOk : styles.statusBannerTextErr,
                  ]}
                >
                  {statusBanner.text}
                </Text>
              </View>
            )}

            <View style={styles.footerBtnRow}>
              <TouchableOpacity
                style={styles.printAllBtn}
                onPress={handlePrintConfiguredSet}
                disabled={printing}
                activeOpacity={0.85}
              >
                {printing ? (
                  <ActivityIndicator size="small" color="#0F172A" />
                ) : (
                  <Text style={styles.printAllBtnText}>
                    สั่งปริ้นบิลครบชุด ({Math.max(1, enabledCopyCount)} ใบ)
                  </Text>
                )}
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.printSingleBtn}
                onPress={handlePrintSingle}
                disabled={printing}
                activeOpacity={0.85}
              >
                <Text style={styles.printSingleBtnText}>ปริ้นใบนี้</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '92%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 10,
  },
  headerTitle: {
    fontSize: 16,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  headerSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  settingsChip: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#EAB308',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
    justifyContent: 'center',
  },
  settingsChipText: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {
    fontSize: 15,
    color: '#334155',
    ...makeFontStyle('800'),
  },
  controlBar: {
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 10,
  },
  segmentWrap: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    padding: 3,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 9,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#FFFFFF',
  },
  segmentText: {
    fontSize: 12,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  segmentTextActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  widthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  widthLabel: {
    fontSize: 12,
    color: '#475569',
    flexShrink: 1,
    ...makeFontStyle('700'),
  },
  widthPill: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  widthPillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#CA8A04',
  },
  widthPillText: {
    fontSize: 12,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  widthPillTextActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  previewArea: {
    backgroundColor: '#E2E8F0',
  },
  previewContent: {
    paddingVertical: 16,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  thermalPaper: {
    backgroundColor: '#FFFFFF',
    borderRadius: 6,
    padding: 16,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    width: '100%',
  },
  thermalPaper58: {
    maxWidth: 256,
  },
  thermalPaper80: {
    maxWidth: 340,
  },
  receiptCenterBlock: {
    alignItems: 'center',
  },
  receiptBrand: {
    fontSize: 16,
    color: '#0F172A',
    letterSpacing: 0.6,
    ...makeFontStyle('900'),
  },
  receiptHeadingBold: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  receiptShopName: {
    fontSize: 13,
    color: '#0F172A',
    marginTop: 2,
    ...makeFontStyle('700'),
  },
  receiptQueueNo: {
    fontSize: 28,
    color: '#0F172A',
    marginVertical: 4,
    ...makeFontStyle('900'),
  },
  receiptMuted: {
    fontSize: 11,
    color: '#475569',
    ...makeFontStyle('500'),
  },
  modeBox: {
    marginTop: 6,
    width: '100%',
    borderWidth: 2,
    borderColor: '#0F172A',
    paddingVertical: 4,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  modeBoxPickup: {
    backgroundColor: '#FEF9C3',
    borderColor: '#CA8A04',
  },
  modeBoxText: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  modeBoxTextPickup: {
    color: '#713F12',
  },
  dashedDivider: {
    borderBottomWidth: 1,
    borderBottomColor: '#94A3B8',
    borderStyle: 'dashed',
    marginVertical: 10,
  },
  solidLine: {
    borderBottomWidth: 1,
    borderBottomColor: '#0F172A',
    marginVertical: 4,
  },
  receiptMetaLine: {
    fontSize: 12,
    color: '#1E293B',
    ...makeFontStyle('500'),
  },
  receiptMetaBold: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  receiptRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 8,
  },
  receiptItemLeft: {
    flex: 1,
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  receiptItemRight: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  kitchenItemName: {
    fontSize: 16,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  receiptOptionLine: {
    fontSize: 11,
    color: '#334155',
    paddingLeft: 10,
    marginTop: 2,
    ...makeFontStyle('600'),
  },
  kitchenNoteBox: {
    marginTop: 4,
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#0F172A',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  kitchenNoteText: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  bagNoteWrap: {
    paddingLeft: 10,
    marginTop: 2,
  },
  bagNoteText: {
    fontSize: 11,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  receiptCenterBold: {
    fontSize: 12,
    color: '#0F172A',
    textAlign: 'center',
    ...makeFontStyle('800'),
  },
  receiptNetLabel: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  payStatusBox: {
    marginTop: 6,
    borderWidth: 1.5,
    borderColor: '#16A34A',
    backgroundColor: '#F0FDF4',
    borderRadius: 6,
    paddingVertical: 5,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  payStatusBoxCash: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  payStatusText: {
    fontSize: 12,
    color: '#166534',
    ...makeFontStyle('800'),
  },
  payStatusTextCash: {
    color: '#991B1B',
  },
  receiptBarcode: {
    fontSize: 11,
    color: '#475569',
    textAlign: 'center',
    marginTop: 4,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  footerBar: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    padding: 14,
    gap: 8,
  },
  statusBanner: {
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
  },
  statusBannerOk: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
  },
  statusBannerErr: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  statusBannerText: {
    fontSize: 12,
    textAlign: 'center',
    ...makeFontStyle('700'),
  },
  statusBannerTextOk: {
    color: '#166534',
  },
  statusBannerTextErr: {
    color: '#991B1B',
  },
  footerBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  printAllBtn: {
    flex: 2,
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#CA8A04',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  printAllBtnText: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  printSingleBtn: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  printSingleBtnText: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
});
