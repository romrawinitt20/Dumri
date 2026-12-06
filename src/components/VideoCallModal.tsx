import React, { useState, useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  Image,
  Dimensions,
  TextInput,
  ScrollView,
} from 'react-native';
import { makeFontStyle } from '../theme/typography';
import { CleanLineIcon } from './CustomerGrabIcons';

export interface VideoCallModalProps {
  visible: boolean;
  onClose: () => void;
  callerName?: string;
  phone?: string;
  callerRole?: 'rider' | 'customer';
  marketName?: string;
  shoppingList?: Array<{ name: string; quantity: string; price?: number; checked?: boolean }>;
  deliveryFee?: number;
  initialBillAmount?: number;
  onConfirmBill?: (amount: number) => void;
  shopQrPhotoUri?: string | null;
  onCaptureShopQrPhoto?: () => void;
}

export const VideoCallModal: React.FC<VideoCallModalProps> = ({
  visible,
  onClose,
  callerName = '',
  phone = '',
  callerRole = 'rider',
  marketName = '',
  shoppingList = [],
  deliveryFee = 0,
  initialBillAmount = 0,
  onConfirmBill,
  shopQrPhotoUri,
  onCaptureShopQrPhoto,
}) => {
  const displayCallerName = callerName.trim() || 'คู่สนทนา';
  const displayMarketName = marketName.trim() || 'จุดซื้อสินค้า';

  const [callDuration, setCallDuration] = useState<number>(0);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoPaused, setIsVideoPaused] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [activeMarketScene, setActiveMarketScene] = useState<number>(0);
  const [billAmount, setBillAmount] = useState<string>(initialBillAmount > 0 ? String(initialBillAmount) : '0');
  const [isBillPaidToMerchant, setIsBillPaidToMerchant] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [localShopQrPhoto, setLocalShopQrPhoto] = useState<string | null>(shopQrPhotoUri || null);
  const [quickChatMessage, setQuickChatMessage] = useState('');
  const [chatMessages, setChatMessages] = useState<Array<{ sender: string; text: string }>>([]);

  useEffect(() => {
    setLocalShopQrPhoto(shopQrPhotoUri || null);
  }, [shopQrPhotoUri]);

  useEffect(() => {
    setBillAmount(initialBillAmount > 0 ? String(initialBillAmount) : '0');
  }, [initialBillAmount]);

  const localVideoRef = useRef<any>(null);

  const MARKET_SCENES = [
    {
      title: 'รอสัญญาณกล้องสดจากไรเดอร์หน้าจุดซื้อสินค้า',
      url: localShopQrPhoto || '',
    },
  ];

  useEffect(() => {
    let timer: any = null;
    let cancelled = false;
    let activeStream: any = null;
    if (!visible) {
      setCallDuration(0);
      return;
    }
    setCallDuration(0);
    timer = setInterval(() => {
      setCallDuration((prev) => prev + 1);
    }, 1000);

    // Attempt web camera stream for PiP (with leak-free cleanup on unmount/close)
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices
        .getUserMedia({ video: true, audio: false })
        .then((stream) => {
          if (cancelled) {
            try {
              stream.getTracks().forEach((t: any) => t.stop());
            } catch {}
            return;
          }
          activeStream = stream;
          if (localVideoRef.current) {
            localVideoRef.current.srcObject = stream;
            localVideoRef.current.play().catch(() => {});
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      clearInterval(timer);
      if (activeStream) {
        try {
          activeStream.getTracks().forEach((t: any) => t.stop());
        } catch {}
        activeStream = null;
      }
      if (localVideoRef.current?.srcObject) {
        try {
          localVideoRef.current.srcObject.getTracks().forEach((t: any) => t.stop());
        } catch {}
        localVideoRef.current.srcObject = null;
      }
    };
  }, [visible]);

  if (!visible) return null;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
  };

  const handleSendChat = () => {
    if (!quickChatMessage.trim()) return;
    setChatMessages((prev) => [...prev, { sender: callerRole, text: quickChatMessage.trim() }]);
    setQuickChatMessage('');
  };

  const totalBillNumeric = parseFloat(billAmount) || 0;
  const activeSceneUrl = MARKET_SCENES[activeMarketScene]?.url || '';

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <View style={styles.container}>
        {/* Fullscreen Video Stream */}
        <View style={styles.videoStreamContainer}>
          {activeSceneUrl ? (
            <Image
              source={{ uri: activeSceneUrl }}
              style={styles.mainVideoImg}
              resizeMode="cover"
            />
          ) : (
            <View style={[styles.mainVideoImg, { justifyContent: 'center', alignItems: 'center', backgroundColor: '#0F172A' }]}>
              <Text style={{ fontSize: 36, marginBottom: 8 }}>📹</Text>
              <Text style={{ color: '#94A3B8', fontSize: 13 }}>
                รอสัญญาณภาพสดหรือรูปถ่ายจากหน้าจุดซื้อสินค้า
              </Text>
            </View>
          )}

          <View style={styles.videoOverlayGradient} />

          {/* Top Call Status Bar */}
          <View style={styles.topCallBar}>
            <View style={styles.callerInfoBox}>
              <View style={styles.liveIndicatorRow}>
                <View style={styles.liveRedDot} />
                <Text style={styles.liveBadgeText}>HD LIVE VIDEO</Text>
                <Text style={styles.callTimerText}>{formatTimer(callDuration)}</Text>
              </View>
              <Text style={styles.callerNameText}>📹 {displayCallerName}</Text>
              <Text style={styles.marketLocText}>
                📍 {displayMarketName}{phone.trim() ? ` • ${phone.trim()}` : ''}
              </Text>
            </View>

            <TouchableOpacity style={styles.minimizeBtn} onPress={onClose} activeOpacity={0.8}>
              <CleanLineIcon name="arrow-left" size={20} color="#FFFFFF" />
            </TouchableOpacity>
          </View>

          {/* Picture-in-Picture (PiP) Local User Camera */}
          <View style={styles.pipContainer}>
            {Platform.OS === 'web' ? (
              <video
                ref={localVideoRef}
                style={{
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  borderRadius: 14,
                  transform: 'scaleX(-1)',
                  backgroundColor: '#1E293B',
                }}
                autoPlay
                playsInline
                muted
              />
            ) : (
              <View
                style={[
                  styles.pipFallbackImg,
                  { justifyContent: 'center', alignItems: 'center', backgroundColor: '#1E293B' },
                ]}
              >
                <Text style={{ fontSize: 26 }}>📹</Text>
              </View>
            )}
            <View style={styles.pipLabelBadge}>
              <Text style={styles.pipLabelText}>{callerRole === 'rider' ? 'ไรเดอร์' : 'คุณ'}</Text>
            </View>
          </View>

          {/* Scene Switcher Pills */}
          <View style={styles.sceneSwitcherRow}>
            {MARKET_SCENES.map((sc, idx) => (
              <TouchableOpacity
                key={idx}
                style={[styles.scenePill, activeMarketScene === idx && styles.scenePillActive]}
                onPress={() => setActiveMarketScene(idx)}
                activeOpacity={0.85}
              >
                <Text style={[styles.scenePillText, activeMarketScene === idx && styles.scenePillTextActive]}>
                  มุม {idx + 1}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>

        {/* Bottom Interactive Control Sheet (Shopping List & Merchant Payment) */}
        <View style={styles.bottomSheet}>
          <ScrollView style={styles.sheetScroll} showsVerticalScrollIndicator={false}>
            {/* Live Shopping Checklist Card */}
            <View style={styles.checklistCard}>
              <View style={styles.cardHeaderRow}>
                <Text style={styles.cardHeaderTitle}>🛒 รายการของสดที่ไรเดอร์กำลังเลือกซื้อ</Text>
                <Text style={styles.marketPriceBadge}>ราคาจริงตามตลาด</Text>
              </View>

              {shoppingList.length === 0 ? (
                <Text style={styles.itemQtyText}>ยังไม่มีรายการสินค้าที่ระบุ</Text>
              ) : (
                shoppingList.map((item, idx) => (
                  <View key={idx} style={styles.checklistItemRow}>
                    <Text style={styles.itemCheckIcon}>✓</Text>
                    <Text style={styles.itemNameText}>{item.name}</Text>
                    <Text style={styles.itemQtyText}>({item.quantity})</Text>
                    <Text style={styles.itemPriceText}>
                      {typeof item.price === 'number' && item.price > 0 ? `~฿${item.price}` : 'รอแจ้งราคาจริง'}
                    </Text>
                  </View>
                ))
              )}

              {/* Bill Notification from Merchant */}
              <View style={styles.billNotificationBox}>
                <View style={styles.billRow}>
                  <Text style={styles.billTitle}>ยอดรวมค่าสินค้าที่ร้านค้า/ตลาด:</Text>
                  <View style={styles.billInputWrapper}>
                    <Text style={styles.bahtPrefix}>฿</Text>
                    <TextInput
                      style={styles.billAmountInput}
                      keyboardType="numeric"
                      value={billAmount}
                      onChangeText={(val) => {
                        setBillAmount(val);
                        if (onConfirmBill) onConfirmBill(parseFloat(val) || 0);
                      }}
                    />
                  </View>
                </View>

                <Text style={styles.billNotice}>
                  • ไรเดอร์แจ้งยอดจริงจากร้านค้า:{' '}
                  {shoppingList.length > 0
                    ? shoppingList.map((s) => `${s.name} ${s.quantity}`).join(' + ')
                    : 'ตามรายการที่ลูกค้าสั่ง'}
                </Text>

                {/* Mandatory Photo Proof: Goods + Shop PromptPay QR Sign (Rule #29) */}
                <View style={styles.shopQrProofBox}>
                  <View style={styles.shopQrProofHeaderRow}>
                    <Text style={styles.shopQrProofTitle}>
                      📸 รูปถ่าย "สินค้าจริงคู่กับป้าย QR พร้อมเพย์หน้าร้าน"
                    </Text>
                    <View
                      style={[
                        styles.shopQrProofBadge,
                        localShopQrPhoto ? styles.shopQrProofBadgeDone : styles.shopQrProofBadgeReq,
                      ]}
                    >
                      <Text
                        style={[
                          styles.shopQrProofBadgeText,
                          localShopQrPhoto ? styles.shopQrProofBadgeTextDone : styles.shopQrProofBadgeTextReq,
                        ]}
                      >
                        {localShopQrPhoto ? '✓ มีรูปหลักฐาน' : '* บังคับถ่าย'}
                      </Text>
                    </View>
                  </View>

                  {localShopQrPhoto ? (
                    <View style={styles.shopQrPhotoRow}>
                      <Image source={{ uri: localShopQrPhoto }} style={styles.shopQrPhotoThumb} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.shopQrPhotoCaption}>
                          หลักฐานจากไรเดอร์: สินค้าจริงวางคู่กับป้าย QR พร้อมเพย์หน้าร้าน ({displayMarketName})
                        </Text>
                        {callerRole === 'rider' && (
                          <TouchableOpacity
                            style={styles.retakeShopQrBtn}
                            onPress={() => {
                              if (onCaptureShopQrPhoto) {
                                onCaptureShopQrPhoto();
                              } else {
                                setLocalShopQrPhoto(MARKET_SCENES[(activeMarketScene + 1) % MARKET_SCENES.length].url);
                              }
                            }}
                          >
                            <Text style={styles.retakeShopQrBtnText}>📷 ถ่ายรูปสินค้าคู่ป้าย QR ใหม่</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  ) : (
                    <TouchableOpacity
                      style={styles.captureShopQrBtn}
                      onPress={() => {
                        if (onCaptureShopQrPhoto) {
                          onCaptureShopQrPhoto();
                        } else {
                          setLocalShopQrPhoto(MARKET_SCENES[0].url);
                        }
                      }}
                    >
                      <Text style={styles.captureShopQrBtnText}>
                        📷 กดถ่ายรูป "สินค้าจริงคู่กับป้าย QR พร้อมเพย์หน้าร้าน" ส่งในแชท
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>

                {/* High-Visibility Anti-Fraud Warning Banner for Customer (Rule #29) */}
                <View style={styles.antiFraudWarningBox}>
                  <Text style={styles.antiFraudWarningTitle}>
                    ⚠️ คำเตือนสำคัญก่อนสแกนโอนเงิน!
                  </Text>
                  <Text style={styles.antiFraudWarningBody}>
                    กรุณาเช็กให้แน่ใจว่า "ชื่อบัญชีพร้อมเพย์ต้องตรงกับชื่อร้าน/แม่ค้า ห้ามโอนเข้าชื่อบัญชีไรเดอร์เด็ดขาด"
                  </Text>
                </View>

                {/* Direct Merchant Payment Action */}
                <View style={styles.merchantPaymentActionRow}>
                  <TouchableOpacity
                    style={[
                      styles.payMerchantBtn,
                      isBillPaidToMerchant && styles.payMerchantBtnPaid,
                      !localShopQrPhoto && { backgroundColor: '#94A3B8' },
                    ]}
                    disabled={!localShopQrPhoto}
                    onPress={() => {
                      if (!localShopQrPhoto) return;
                      setShowQrModal(true);
                    }}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.payMerchantBtnText}>
                      {!localShopQrPhoto
                        ? '🔒 รอไรเดอร์ถ่ายรูปสินค้าคู่ป้าย QR หน้าร้านก่อน'
                        : isBillPaidToMerchant
                        ? '✓ จ่ายเงินให้ร้านค้าแล้ว ฿' + totalBillNumeric
                        : '📲 สแกน QR โอนเงินตรงให้ร้านค้า (฿' + totalBillNumeric + ')'}
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Delivery Fee Notice */}
                <View style={styles.deliveryFeeNoticeRow}>
                  <Text style={styles.deliveryFeeNoticeLabel}>🛵 ค่าจัดส่งตามระยะทาง (ตลาดสด ➔ บ้านคุณ):</Text>
                  <Text style={styles.deliveryFeeNoticeVal}>฿{deliveryFee} (จ่ายตรงที่ไรเดอร์เมื่อของถึง)</Text>
                </View>
              </View>
            </View>

            {/* In-Call Quick Chat Sub-drawer */}
            <View style={styles.quickChatBox}>
              <Text style={styles.quickChatHeading}>💬 ข้อความสดระหว่างวิดีโอคอล:</Text>
              {chatMessages.slice(-2).map((msg, i) => (
                <View key={i} style={styles.chatMessageRow}>
                  <Text style={styles.chatSenderTag}>{msg.sender === 'rider' ? 'ไรเดอร์' : 'คุณ'}:</Text>
                  <Text style={styles.chatMessageText}>{msg.text}</Text>
                </View>
              ))}
              <View style={styles.chatInputRow}>
                <TextInput
                  style={styles.chatTextInput}
                  placeholder="พิมพ์ข้อความบอกไรเดอร์ เช่น เอามะนาวลูกใหญ่ๆ..."
                  placeholderTextColor="#9CA3AF"
                  value={quickChatMessage}
                  onChangeText={setQuickChatMessage}
                />
                <TouchableOpacity style={styles.chatSendBtn} onPress={handleSendChat}>
                  <Text style={styles.chatSendBtnText}>ส่ง</Text>
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>

          {/* Call Controls Footer */}
          <View style={styles.callControlsFooter}>
            <TouchableOpacity
              style={[styles.controlCircleBtn, isMuted && styles.controlCircleBtnActive]}
              onPress={() => setIsMuted(!isMuted)}
            >
              <Text style={{ fontSize: 18 }}>{isMuted ? '🔇' : '🎙️'}</Text>
              <Text style={styles.controlBtnLabel}>{isMuted ? 'เปิดไมค์' : 'ปิดไมค์'}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.controlCircleBtn, isVideoPaused && styles.controlCircleBtnActive]}
              onPress={() => setIsVideoPaused(!isVideoPaused)}
            >
              <Text style={{ fontSize: 18 }}>{isVideoPaused ? '🙈' : '📹'}</Text>
              <Text style={styles.controlBtnLabel}>กล้อง</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.controlCircleBtn, isSpeakerOn && styles.controlCircleBtnActive]}
              onPress={() => setIsSpeakerOn(!isSpeakerOn)}
            >
              <Text style={{ fontSize: 18 }}>{isSpeakerOn ? '🔊' : '🔈'}</Text>
              <Text style={styles.controlBtnLabel}>ลำโพง</Text>
            </TouchableOpacity>

            {/* End Call Button */}
            <TouchableOpacity style={styles.endCallCircleBtn} onPress={onClose} activeOpacity={0.85}>
              <Text style={{ fontSize: 22, color: '#FFFFFF' }}>📞</Text>
              <Text style={styles.endCallText}>วางสาย</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* PromptPay QR Code Modal for Merchant Payment */}
        <Modal visible={showQrModal} transparent animationType="fade" onRequestClose={() => setShowQrModal(false)}>
          <View style={styles.qrModalBackdrop}>
            <View style={styles.qrModalCard}>
              <View style={styles.qrHeaderRow}>
                <Text style={styles.qrModalTitle}>สแกนจ่ายเงินให้ร้านค้า/แม่ค้า</Text>
                <TouchableOpacity onPress={() => setShowQrModal(false)}>
                  <Text style={{ fontSize: 20, color: '#6B7280' }}>✕</Text>
                </TouchableOpacity>
              </View>

              <Text style={styles.qrMerchantName}>🏪 {displayMarketName}</Text>
              <Text style={styles.qrAmountText}>ยอดชำระ: ฿{totalBillNumeric}</Text>

              {/* Big Anti-Fraud Warning inside QR Modal */}
              <View style={styles.qrAntiFraudBox}>
                <Text style={styles.qrAntiFraudTitle}>
                  🚨 โปรดตรวจสอบชื่อบัญชีก่อนกดยืนยันโอน!
                </Text>
                <Text style={styles.qrAntiFraudText}>
                  "ชื่อบัญชีพร้อมเพย์ต้องตรงกับชื่อร้าน/แม่ค้า ห้ามโอนเข้าชื่อบัญชีไรเดอร์เด็ดขาด"
                </Text>
              </View>

              {/* Rule #29: Display ONLY the genuine live photo of the product alongside the merchant's own PromptPay QR sign */}
              <View style={styles.qrCodeBox}>
                {localShopQrPhoto ? (
                  <>
                    <Image
                      source={{ uri: localShopQrPhoto }}
                      style={styles.qrCodeImg}
                      resizeMode="contain"
                    />
                    <Text style={styles.qrPromptPayTag}>
                      📸 ภาพถ่ายจริงสินค้าคู่ป้าย QR พร้อมเพย์หน้าร้านค้า (สแกนจากป้ายร้านโดยตรง)
                    </Text>
                  </>
                ) : (
                  <Text style={[styles.qrPromptPayTag, { color: '#DC2626', textAlign: 'center', padding: 12 }]}>
                    🔒 ยังไม่มีภาพถ่ายสินค้าจริงคู่ป้าย QR หน้าร้านค้า กรุณารอไรเดอร์ถ่ายส่งมาก่อนโอนเงิน
                  </Text>
                )}
              </View>

              <TouchableOpacity
                style={[styles.confirmPaidBtn, !localShopQrPhoto && { opacity: 0.45 }]}
                disabled={!localShopQrPhoto}
                onPress={() => {
                  setIsBillPaidToMerchant(true);
                  setShowQrModal(false);
                }}
              >
                <Text style={styles.confirmPaidBtnText}>✓ โอนเงินให้ร้านค้าเรียบร้อยแล้ว</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
  },
  videoStreamContainer: {
    flex: 1,
    position: 'relative',
    backgroundColor: '#000000',
  },
  mainVideoImg: {
    width: '100%',
    height: '100%',
  },
  videoOverlayGradient: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  topCallBar: {
    position: 'absolute',
    top: Platform.OS === 'web' ? 16 : 40,
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    zIndex: 10,
  },
  callerInfoBox: {
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.15)',
    maxWidth: '80%',
  },
  liveIndicatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  liveRedDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#EF4444',
  },
  liveBadgeText: {
    fontSize: 10,
    color: '#EF4444',
    ...makeFontStyle('900'),
    letterSpacing: 0.5,
  },
  callTimerText: {
    fontSize: 11,
    color: '#FDE047',
    ...makeFontStyle('800'),
    marginLeft: 6,
  },
  callerNameText: {
    fontSize: 14.5,
    color: '#FFFFFF',
    ...makeFontStyle('800'),
  },
  marketLocText: {
    fontSize: 12,
    color: '#94A3B8',
    marginTop: 2,
  },
  minimizeBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  pipContainer: {
    position: 'absolute',
    right: 16,
    bottom: 48,
    width: 90,
    height: 125,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: '#FACC15',
    backgroundColor: '#1E293B',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
    zIndex: 10,
  },
  pipFallbackImg: {
    width: '100%',
    height: '100%',
  },
  pipLabelBadge: {
    position: 'absolute',
    bottom: 4,
    left: 4,
    right: 4,
    backgroundColor: 'rgba(0,0,0,0.65)',
    borderRadius: 6,
    paddingVertical: 2,
    alignItems: 'center',
  },
  pipLabelText: {
    fontSize: 9,
    color: '#FACC15',
    ...makeFontStyle('800'),
  },
  sceneSwitcherRow: {
    position: 'absolute',
    left: 16,
    bottom: 12,
    flexDirection: 'row',
    gap: 8,
    zIndex: 10,
  },
  scenePill: {
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  scenePillActive: {
    backgroundColor: '#FACC15',
    borderColor: '#EAB308',
  },
  scenePillText: {
    fontSize: 11,
    color: '#E2E8F0',
    ...makeFontStyle('700'),
  },
  scenePillTextActive: {
    color: '#111827',
    ...makeFontStyle('900'),
  },
  bottomSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '48%',
    paddingTop: 12,
  },
  sheetScroll: {
    paddingHorizontal: 16,
  },
  checklistCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  cardHeaderTitle: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  marketPriceBadge: {
    fontSize: 10.5,
    color: '#16A34A',
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    ...makeFontStyle('800'),
  },
  checklistItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    gap: 8,
  },
  itemCheckIcon: {
    fontSize: 14,
    color: '#16A34A',
    fontWeight: '900',
  },
  itemNameText: {
    fontSize: 13.5,
    color: '#1E293B',
    ...makeFontStyle('700'),
  },
  itemQtyText: {
    fontSize: 12.5,
    color: '#64748B',
  },
  itemPriceText: {
    marginLeft: 'auto',
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  billNotificationBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FEF9C3',
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#FEF08A',
  },
  billRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  billTitle: {
    fontSize: 13,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  billInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FACC15',
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  bahtPrefix: {
    fontSize: 14,
    color: '#854D0E',
    ...makeFontStyle('800'),
    marginRight: 2,
  },
  billAmountInput: {
    fontSize: 16,
    color: '#111827',
    width: 60,
    textAlign: 'right',
    ...makeFontStyle('900'),
  },
  billNotice: {
    fontSize: 11.5,
    color: '#713F12',
    marginTop: 6,
    lineHeight: 16,
  },
  merchantPaymentActionRow: {
    marginTop: 10,
  },
  payMerchantBtn: {
    backgroundColor: '#16A34A',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  payMerchantBtnPaid: {
    backgroundColor: '#047857',
  },
  payMerchantBtnText: {
    fontSize: 13,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  deliveryFeeNoticeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#FDE047',
  },
  deliveryFeeNoticeLabel: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('700'),
  },
  deliveryFeeNoticeVal: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  quickChatBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 14,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickChatHeading: {
    fontSize: 11.5,
    color: '#475569',
    marginBottom: 6,
    ...makeFontStyle('700'),
  },
  chatMessageRow: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 4,
  },
  chatSenderTag: {
    fontSize: 11.5,
    color: '#0284C7',
    ...makeFontStyle('800'),
  },
  chatMessageText: {
    fontSize: 11.5,
    color: '#1E293B',
    flex: 1,
  },
  chatInputRow: {
    flexDirection: 'row',
    gap: 6,
    marginTop: 6,
  },
  chatTextInput: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontSize: 12,
    color: '#111827',
  },
  chatSendBtn: {
    backgroundColor: '#FACC15',
    paddingHorizontal: 12,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatSendBtnText: {
    fontSize: 12,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  callControlsFooter: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  controlCircleBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 62,
    gap: 3,
  },
  controlCircleBtnActive: {
    opacity: 0.6,
  },
  controlBtnLabel: {
    fontSize: 11,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  endCallCircleBtn: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  endCallText: {
    fontSize: 13,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  qrModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  qrModalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    width: '100%',
    maxWidth: 340,
    alignItems: 'center',
  },
  qrHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    alignItems: 'center',
    marginBottom: 8,
  },
  qrModalTitle: {
    fontSize: 15,
    color: '#111827',
    ...makeFontStyle('800'),
  },
  qrMerchantName: {
    fontSize: 13,
    color: '#4B5563',
    marginBottom: 4,
  },
  qrAmountText: {
    fontSize: 17,
    color: '#16A34A',
    ...makeFontStyle('900'),
    marginBottom: 12,
  },
  qrCodeBox: {
    backgroundColor: '#F8FAFC',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    marginBottom: 16,
  },
  qrCodeImg: {
    width: 180,
    height: 180,
    borderRadius: 8,
  },
  qrPromptPayTag: {
    fontSize: 11.5,
    color: '#1E293B',
    ...makeFontStyle('700'),
    marginTop: 8,
  },
  confirmPaidBtn: {
    backgroundColor: '#16A34A',
    paddingVertical: 12,
    borderRadius: 14,
    width: '100%',
    alignItems: 'center',
  },
  confirmPaidBtnText: {
    fontSize: 14,
    color: '#FFFFFF',
    ...makeFontStyle('900'),
  },
  shopQrProofBox: {
    marginTop: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    padding: 10,
    borderWidth: 1.5,
    borderColor: '#FDE047',
  },
  shopQrProofHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 6,
  },
  shopQrProofTitle: {
    flex: 1,
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  shopQrProofBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  shopQrProofBadgeDone: {
    backgroundColor: '#DCFCE7',
  },
  shopQrProofBadgeReq: {
    backgroundColor: '#FEE2E2',
  },
  shopQrProofBadgeText: {
    fontSize: 10.5,
    ...makeFontStyle('800'),
  },
  shopQrProofBadgeTextDone: {
    color: '#15803D',
  },
  shopQrProofBadgeTextReq: {
    color: '#B91C1C',
  },
  shopQrPhotoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  shopQrPhotoThumb: {
    width: 68,
    height: 68,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  shopQrPhotoCaption: {
    fontSize: 11.5,
    color: '#334155',
    lineHeight: 16,
    ...makeFontStyle('600'),
  },
  retakeShopQrBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FACC15',
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  retakeShopQrBtnText: {
    fontSize: 11,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  captureShopQrBtn: {
    backgroundColor: '#FEF9C3',
    borderWidth: 1.5,
    borderColor: '#EAB308',
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  captureShopQrBtnText: {
    fontSize: 12,
    color: '#854D0E',
    ...makeFontStyle('800'),
  },
  antiFraudWarningBox: {
    marginTop: 10,
    backgroundColor: '#FEF2F2',
    borderWidth: 2,
    borderColor: '#DC2626',
    borderRadius: 10,
    padding: 10,
  },
  antiFraudWarningTitle: {
    fontSize: 13,
    color: '#B91C1C',
    marginBottom: 3,
    ...makeFontStyle('900'),
  },
  antiFraudWarningBody: {
    fontSize: 12.5,
    color: '#991B1B',
    lineHeight: 18,
    ...makeFontStyle('800'),
  },
  qrAntiFraudBox: {
    width: '100%',
    backgroundColor: '#FEF2F2',
    borderWidth: 2,
    borderColor: '#DC2626',
    borderRadius: 12,
    padding: 10,
    marginBottom: 12,
  },
  qrAntiFraudTitle: {
    fontSize: 12.5,
    color: '#B91C1C',
    textAlign: 'center',
    marginBottom: 3,
    ...makeFontStyle('900'),
  },
  qrAntiFraudText: {
    fontSize: 12,
    color: '#991B1B',
    textAlign: 'center',
    lineHeight: 17,
    ...makeFontStyle('800'),
  },
});
