import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useAuth } from '../src/context/AuthContext';
import { useLanguage } from '../src/context/LanguageContext';
import { supabase } from '../src/lib/supabase';
import {
  OrderChatService,
  resolveCanonicalBundleRiderChatOrderId,
  resolveOrderChatChannel,
  type OrderChatChannel,
  type OrderChatMessage,
} from '../src/services/orderChatService';
import { StorageUploadService } from '../src/services/storageUploadService';
import { pickImageFromSource, pickImageWithSourceChoice } from '../src/utils/imagePickerHelper';
import * as ImagePicker from 'expo-image-picker';
import { showAlert } from '../src/utils/alert';
import { callPhoneNumber } from '../src/utils/phoneCall';
import { sanitizeRemoteImageUrl } from '../src/utils/safeImageUrl';
import { makeFontStyle } from '../src/theme/typography';
import { useSafeSheetPadding } from '../src/hooks/useSafeSheetPadding';

const ROLE_LABEL: Record<string, string> = {
  customer: 'ลูกค้า',
  rider: 'ไรเดอร์',
  merchant: 'ร้านค้า',
  system: 'ระบบ',
};

export default function OrderChatScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ orderId?: string; martPhoto?: string; target?: string }>();
  const { profile } = useAuth();
  const { tr } = useLanguage();
  const sheetBottomPad = useSafeSheetPadding(16);

  const getRoleLabel = useCallback(
    (role: string) => {
      if (role === 'customer') return tr('ลูกค้า', 'Customer');
      if (role === 'rider') return tr('ไรเดอร์', 'Rider');
      if (role === 'merchant') return tr('ร้านค้า', 'Store');
      if (role === 'system') return tr('ระบบ', 'System');
      return ROLE_LABEL[role] || role;
    },
    [tr]
  );

  const orderIdNum = Number(params.orderId || 0);
  const martPhotoHint = params.martPhoto === '1';
  const rawTarget = String(params.target || '').toLowerCase();
  const targetRole: 'merchant' | 'rider' | 'customer' | null =
    rawTarget === 'merchant' || rawTarget === 'shop'
      ? 'merchant'
      : rawTarget === 'rider' || rawTarget === 'driver'
        ? 'rider'
        : rawTarget === 'customer'
          ? 'customer'
          : null;

  const senderRole: 'customer' | 'rider' | 'merchant' =
    profile?.role === 'rider'
      ? 'rider'
      : profile?.role === 'merchant'
        ? 'merchant'
        : 'customer';
  const senderName =
    profile?.full_name || getRoleLabel(senderRole) || tr('ผู้ใช้งาน DUMRI', 'DUMRI User');

  const [activeTarget, setActiveTarget] = useState<'merchant' | 'rider' | 'customer' | null>(
    targetRole
  );
  useEffect(() => {
    setActiveTarget(targetRole);
  }, [targetRole]);

  const [order, setOrder] = useState<any | null>(null);
  const [messages, setMessages] = useState<OrderChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
  const scrollRef = useRef<any>(null);

  const isSelfPickupOrder =
    String(order?.delivery_mode || order?.order?.delivery_mode || '').toLowerCase() === 'pickup';
  const noMerchantParty = Boolean(
    order && !Number(order?.merchant_id || order?.order?.merchant_id || 0)
  );

  useEffect(() => {
    if (!order) return;
    if (isSelfPickupOrder) {
      if (senderRole === 'customer' && activeTarget !== 'merchant') {
        setActiveTarget('merchant');
      } else if (senderRole === 'merchant' && activeTarget !== 'customer') {
        setActiveTarget('customer');
      }
      return;
    }
    if (noMerchantParty) {
      if (senderRole === 'customer' && activeTarget !== 'rider') {
        setActiveTarget('rider');
      } else if (senderRole === 'rider' && activeTarget !== 'customer') {
        setActiveTarget('customer');
      }
    }
  }, [order, isSelfPickupOrder, noMerchantParty, senderRole, activeTarget]);

  const effectiveTarget: 'merchant' | 'rider' | 'customer' | null = isSelfPickupOrder
    ? senderRole === 'customer'
      ? 'merchant'
      : senderRole === 'merchant'
        ? 'customer'
        : activeTarget
    : noMerchantParty
      ? senderRole === 'customer'
        ? 'rider'
        : senderRole === 'rider'
          ? 'customer'
          : activeTarget
      : activeTarget;

  const chatChannel: OrderChatChannel = isSelfPickupOrder
    ? 'customer_merchant'
    : noMerchantParty
      ? 'customer_rider'
      : resolveOrderChatChannel(senderRole, activeTarget);

  const effectiveChatOrderId =
    chatChannel === 'customer_rider' &&
    Array.isArray(order?.bundle_orders) &&
    order.bundle_orders.length >= 2
      ? resolveCanonicalBundleRiderChatOrderId(orderIdNum, order.bundle_orders)
      : orderIdNum;

  const bundleHasRider =
    Array.isArray(order?.bundle_orders) &&
    order.bundle_orders.some(
      (bo: any) =>
        Boolean(bo?.rider_id) &&
        !['cancelled', 'merchant_rejected'].includes(String(bo?.status || ''))
    );

  const canChatInActiveChannel = !order
    ? false
    : chatChannel === 'customer_rider' || chatChannel === 'rider_merchant'
      ? Boolean(order?.rider_id || (chatChannel === 'customer_rider' && bundleHasRider))
      : Boolean(order?.merchant_id);

  const goBackSafely = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace(
      (profile?.role === 'rider'
        ? '/(rider)'
        : profile?.role === 'merchant'
          ? '/(merchant)'
          : '/(customer)') as any
    );
  }, [profile?.role, router]);

  const isMartOrder =
    martPhotoHint ||
    order?.service_type === 'mart' ||
    (order as any)?.order?.service_type === 'mart' ||
    String(order?.order_type || '').toLowerCase() === 'mart' ||
    String(order?.delivery_mode || '').toLowerCase() === 'mart' ||
    String(order?.shop_name || '').toLowerCase().includes('mart') ||
    String(order?.note || '').includes('[ฝากซื้อ]');

  const isRideOrder =
    String(
      order?.service_type ||
        (order as any)?.order?.service_type ||
        order?.order_type ||
        ''
    ).toLowerCase() === 'ride';

  const orderStatusLower = String(
    order?.status || (order as any)?.order?.status || ''
  ).toLowerCase();

  const isRiderDeliveryProofPhase =
    senderRole === 'rider' &&
    chatChannel === 'customer_rider' &&
    !isRideOrder &&
    !isMartOrder &&
    (orderStatusLower === 'picked_up' || orderStatusLower === 'delivering');

  const [sentDeliveryProofInChatUrl, setSentDeliveryProofInChatUrl] = useState<string | null>(
    null
  );

  const pickedUpAtMs = (() => {
    const raw = order?.picked_up_at || (order as any)?.order?.picked_up_at;
    if (!raw) return 0;
    const ms = new Date(raw).getTime();
    return Number.isFinite(ms) ? ms : 0;
  })();

  const hasSentDropoffProofInChat = Boolean(
    sentDeliveryProofInChatUrl ||
      (isRiderDeliveryProofPhase &&
        messages.some((m) => {
          if (m.sender !== 'rider' || !m.image_url || !/^https?:\/\//i.test(m.image_url)) {
            return false;
          }
          if (String(m.text || '').startsWith('📸 รูปสินค้าจริงคู่กับป้าย QR')) return false;
          if (!pickedUpAtMs) return true;
          const msgMs = new Date(m.created_at || 0).getTime();
          return !Number.isFinite(msgMs) || msgMs >= pickedUpAtMs - 5000;
        }))
  );

  const loadOrderDetail = useCallback(async () => {
    if (!Number.isFinite(orderIdNum) || orderIdNum <= 0) {
      setOrder(null);
      setLoading(false);
      return;
    }
    try {
      setLoading(true);
      const detailRes = await supabase.rpc('fn_order_detail', { p_order_id: orderIdNum });
      if (!detailRes.error && detailRes.data) {
        const row = Array.isArray(detailRes.data)
          ? detailRes.data[0]
          : detailRes.data;
        setOrder(row || null);
      } else {
        setOrder(null);
      }
    } catch (err: any) {
      showAlert(
        tr('โหลดแชทไม่สำเร็จ', 'Failed to load chat'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      setLoading(false);
    }
  }, [orderIdNum]);

  useEffect(() => {
    setOrder(null);
    setMessages([]);
    void loadOrderDetail();
  }, [loadOrderDetail]);

  const loadChannelMessages = useCallback(async () => {
    if (!order || !Number.isFinite(effectiveChatOrderId) || effectiveChatOrderId <= 0) {
      return;
    }
    const orderIdNum = effectiveChatOrderId;
    try {
      setLoadingMessages(true);
      const msgs = await OrderChatService.getMessages(orderIdNum, { channel: chatChannel });
      setMessages(msgs);
      await OrderChatService.markAsRead(orderIdNum, senderRole, chatChannel);
    } catch (err: any) {
      showAlert(
        tr('โหลดข้อความแชทไม่สำเร็จ', 'Failed to load messages'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      setLoadingMessages(false);
    }
  }, [order, effectiveChatOrderId, senderRole, chatChannel]);

  useEffect(() => {
    if (!order || !Number.isFinite(effectiveChatOrderId) || effectiveChatOrderId <= 0) return;
    void loadChannelMessages();

    const unsub = OrderChatService.subscribe(
      effectiveChatOrderId,
      (latest) => {
        setMessages(latest);
        if (latest.some((m) => m.sender !== senderRole && !m.read)) {
          OrderChatService.markAsRead(effectiveChatOrderId, senderRole, chatChannel).catch(
            () => {}
          );
        }
      },
      chatChannel
    );
    return () => {
      unsub();
    };
  }, [order, loadChannelMessages, effectiveChatOrderId, senderRole, chatChannel]);

  useEffect(() => {
    if (messages.length > 0) {
      setTimeout(() => {
        scrollRef.current?.scrollToEnd({ animated: true });
      }, 80);
    }
  }, [messages.length]);

  const handleSendText = async () => {
    const clean = inputText.trim();
    if (!clean || sending || !orderIdNum) return;
    if (!canChatInActiveChannel) {
      showAlert(
        tr('ยังไม่มีไรเดอร์รับงาน', 'No Rider Assigned Yet'),
        tr(
          'กรุณารอไรเดอร์กดรับออเดอร์ก่อนส่งข้อความถึงไรเดอร์ หรือสลับไปแชทกับร้านค้าได้ทันทีครับ',
          'Please wait for a rider to accept the order before messaging them, or switch to Store Chat.'
        )
      );
      return;
    }
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Sign In Required'),
        tr('ต้องเข้าสู่ระบบก่อนส่งข้อความแชท', 'Please sign in before sending messages.')
      );
      return;
    }
    try {
      setSending(true);
      setInputText('');
      await OrderChatService.sendMessage(
        effectiveChatOrderId,
        clean,
        senderRole,
        senderName,
        { senderUserId: profile.id, channel: chatChannel }
      );
    } catch (err: any) {
      setInputText(clean);
      showAlert(
        tr('ส่งข้อความไม่สำเร็จ', 'Message Failed'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      setSending(false);
    }
  };

  const handleSendPhoto = async () => {
    if (uploadingPhoto || !orderIdNum) return;
    if (!canChatInActiveChannel) {
      showAlert(
        tr('ยังไม่มีไรเดอร์รับงาน', 'No Rider Assigned Yet'),
        tr(
          'กรุณารอไรเดอร์กดรับออเดอร์ก่อนส่งรูปภาพถึงไรเดอร์ หรือสลับไปแชทกับร้านค้าได้ทันทีครับ',
          'Please wait for a rider to accept the order before sending photos, or switch to Store Chat.'
        )
      );
      return;
    }
    if (!profile?.id) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Sign In Required'),
        tr('ต้องเข้าสู่ระบบก่อนส่งรูปภาพในแชท', 'Please sign in before sending photos.')
      );
      return;
    }
    try {
      // v7.41 Rule #29 & v7.67: Rider evidence on Mart orders AND drop-off proof phase MUST be a LIVE camera photo.
      const cameraOnly = senderRole === 'rider' && (isMartOrder || isRiderDeliveryProofPhase);
      const pickerOptions = {
        title: isMartOrder
          ? tr('📸 ถ่ายรูปสินค้าคู่ป้าย QR หน้าร้าน', '📸 Photo of Items with Store QR')
          : tr('เลือกรูปภาพส่งในแชท', 'Send Photo in Chat'),
        message: isMartOrder
          ? tr(
              'กรุณาถ่ายให้เห็นสินค้าจริงและชื่อบัญชีบนป้าย QR พร้อมเพย์ของร้านค้าชัดเจน',
              'Ensure both the items and the store PromptPay QR account name are clearly visible.'
            )
          : tr('ต้องการถ่ายรูปใหม่ด้วยกล้อง หรือเลือกจากคลังภาพ', 'Take a new photo or choose from gallery'),
        cameraLabel: tr('📷 ถ่ายรูปด้วยกล้อง', '📷 Take Photo'),
        libraryLabel: tr('🖼️ เลือกจากคลังภาพ', '🖼️ Choose from Gallery'),
        allowsEditing: false,
        preset: 'chat' as const,
        base64: true,
      };
      let asset: { uri: string; base64?: string | null } | null = null;
      if (cameraOnly) {
        if (Platform.OS === 'web') {
          // Web: request the device camera directly (no gallery choice offered)
          const camRes = await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            allowsEditing: false,
            quality: 0.7,
            base64: true,
          });
          asset = !camRes.canceled && camRes.assets?.[0] ? camRes.assets[0] : null;
        } else {
          asset = await pickImageFromSource('camera', pickerOptions);
        }
      } else {
        asset = await pickImageWithSourceChoice(pickerOptions);
      }
      if (!asset?.uri) return;

      setUploadingPhoto(true);
      const storagePath = `${profile.id}/${isRiderDeliveryProofPhase ? 'delivery' : 'chat'}_${orderIdNum}_${Date.now()}.jpg`;
      const uploadRes = await StorageUploadService.uploadImageToBucket({
        bucket: 'delivery-proofs',
        path: storagePath,
        uri: asset.uri,
        base64: asset.base64,
        compressionPreset: 'chat',
      });

      const defaultCaption = isMartOrder
        ? tr(
            '📸 รูปสินค้าจริงคู่กับป้าย QR พร้อมเพย์หน้าร้าน (กรุณาตรวจชื่อบัญชีให้ตรงกับร้านค้าก่อนโอนครับ)',
            '📸 Photo of items & store PromptPay QR (please verify account name matches the store before paying)'
          )
        : isRiderDeliveryProofPhase
          ? inputText.trim() ||
            tr(
              '📸 วางสินค้าไว้ ณ จุดที่ลูกค้าแจ้งเรียบร้อยครับ',
              '📸 Order placed at your requested drop-off spot.'
            )
          : inputText.trim() || tr('📸 ส่งรูปภาพประกอบออเดอร์', '📸 Sent an order photo');

      await OrderChatService.sendMessage(
        effectiveChatOrderId,
        defaultCaption,
        senderRole,
        senderName,
        { imageUrl: uploadRes.url, senderUserId: profile.id, channel: chatChannel }
      );
      if (isRiderDeliveryProofPhase) {
        setSentDeliveryProofInChatUrl(uploadRes.url);
      }
      if (inputText.trim() && !isMartOrder) setInputText('');
    } catch (err: any) {
      showAlert(
        tr('อัปโหลดรูปไม่สำเร็จ', 'Photo Upload Failed'),
        err?.message || tr('ไม่สามารถส่งรูปภาพได้ กรุณาลองใหม่อีกครั้ง', 'Could not send photo. Please try again.')
      );
    } finally {
      setUploadingPhoto(false);
    }
  };

  const shopPhone = order?.shop_phone || order?.merchant_phone || '';
  const riderPhone = order?.rider_phone || '';
  const customerPhone = order?.contact_phone || order?.customer_phone || '';

  const counterpartRole: 'customer' | 'rider' | 'merchant' =
    senderRole === 'customer'
      ? chatChannel === 'customer_merchant'
        ? 'merchant'
        : 'rider'
      : senderRole === 'rider'
        ? chatChannel === 'rider_merchant'
          ? 'merchant'
          : 'customer'
        : chatChannel === 'rider_merchant'
          ? 'rider'
          : 'customer';

  const channelTabs: Array<{
    target: 'merchant' | 'rider' | 'customer';
    label: string;
    active: boolean;
  }> = (
    senderRole === 'customer'
      ? [
          {
            target: 'merchant' as const,
            label: tr('🏪 แชทร้านค้า', '🏪 Store Chat'),
            active: chatChannel === 'customer_merchant',
          },
          {
            target: 'rider' as const,
            label: order?.rider_id
              ? tr('🛵 แชทไรเดอร์', '🛵 Rider Chat')
              : tr('🛵 แชทไรเดอร์ (รอรับงาน)', '🛵 Rider Chat (Assigning)'),
            active: chatChannel === 'customer_rider',
          },
        ]
      : senderRole === 'merchant'
        ? [
            {
              target: 'customer' as const,
              label: tr('👤 แชทลูกค้า', '👤 Customer Chat'),
              active: chatChannel === 'customer_merchant',
            },
            {
              target: 'rider' as const,
              label: order?.rider_id
                ? tr('🛵 แชทไรเดอร์', '🛵 Rider Chat')
                : tr('🛵 แชทไรเดอร์ (รอรับงาน)', '🛵 Rider Chat (Assigning)'),
              active: chatChannel === 'rider_merchant',
            },
          ]
        : [
            {
              target: 'customer' as const,
              label: tr('👤 แชทลูกค้า', '👤 Customer Chat'),
              active: chatChannel === 'customer_rider',
            },
            {
              target: 'merchant' as const,
              label: tr('🏪 แชทร้านค้า', '🏪 Store Chat'),
              active: chatChannel === 'rider_merchant',
            },
          ]
  ).filter(
    (tab) =>
      !(isSelfPickupOrder && tab.target === 'rider') &&
      !(noMerchantParty && tab.target === 'merchant')
  );

  const counterpartName =
    counterpartRole === 'merchant'
      ? order?.shop_name || tr('ร้านค้า', 'Store')
      : counterpartRole === 'rider'
        ? order?.rider_name || tr('กำลังจัดสรรไรเดอร์...', 'Assigning rider...')
        : order?.customer_name || tr('ลูกค้า Dumri', 'Dumri Customer');

  const contactPhone =
    counterpartRole === 'merchant'
      ? shopPhone
      : counterpartRole === 'rider'
        ? riderPhone
        : customerPhone;

  const callTargets: Array<{
    key: string;
    label: string;
    phone: string;
    targetName: string;
    waitingText?: string;
  }> = (
    senderRole === 'customer'
      ? [
          {
            key: 'shop',
            label: tr('📞 โทรร้าน', '📞 Call Store'),
            phone: shopPhone,
            targetName: order?.shop_name || tr('ร้านค้า', 'Store'),
          },
          {
            key: 'rider',
            label: tr('📞 โทรไรเดอร์', '📞 Call Rider'),
            phone: riderPhone,
            targetName: order?.rider_name || tr('ไรเดอร์', 'Rider'),
            waitingText: tr(
              'กำลังจัดสรรไรเดอร์ เมื่อไรเดอร์รับงานแล้วจะโทรได้ทันที',
              'Assigning a rider. Calling will be available as soon as a rider accepts.'
            ),
          },
        ]
      : senderRole === 'rider'
        ? [
            {
              key: 'customer',
              label: tr('📞 โทรลูกค้า', '📞 Call Customer'),
              phone: customerPhone,
              targetName: order?.customer_name || tr('ลูกค้า', 'Customer'),
            },
            {
              key: 'shop',
              label: tr('📞 โทรร้าน', '📞 Call Store'),
              phone: shopPhone,
              targetName: order?.shop_name || tr('ร้านค้า', 'Store'),
            },
          ]
        : [
            {
              key: 'customer',
              label: tr('📞 โทรลูกค้า', '📞 Call Customer'),
              phone: customerPhone,
              targetName: order?.customer_name || tr('ลูกค้า', 'Customer'),
            },
            {
              key: 'rider',
              label: tr('📞 โทรไรเดอร์', '📞 Call Rider'),
              phone: riderPhone,
              targetName: order?.rider_name || tr('ไรเดอร์', 'Rider'),
              waitingText: tr(
                'กำลังจัดสรรไรเดอร์ เมื่อไรเดอร์รับงานแล้วจะโทรได้ทันที',
                'Assigning a rider. Calling will be available as soon as a rider accepts.'
              ),
            },
          ]
  ).filter(
    (item) =>
      !(isSelfPickupOrder && item.key === 'rider') &&
      !(noMerchantParty && item.key === 'shop')
  );

  const handleCallTarget = (item: {
    phone: string;
    targetName: string;
    waitingText?: string;
  }) => {
    if (!item.phone) {
      if (item.waitingText) {
        showAlert(tr('กำลังจัดสรรไรเดอร์', 'Assigning Rider'), item.waitingText);
        return;
      }
      void callPhoneNumber('', item.targetName);
      return;
    }
    void callPhoneNumber(item.phone, item.targetName);
  };

  const resolveAvatarForRole = (role: string, isMe: boolean): string | null => {
    if (role === 'rider') return order?.rider_avatar_url || (isMe ? profile?.avatar_url || null : null);
    if (role === 'customer') return order?.customer_avatar_url || (isMe ? profile?.avatar_url || null : null);
    if (role === 'merchant') return order?.merchant_avatar_url || (isMe ? profile?.avatar_url || null : null);
    return isMe ? profile?.avatar_url || null : null;
  };

  const renderAvatarCircle = (
    uri: string | null | undefined,
    name: string | null | undefined,
    size: number,
    role: string
  ) => {
    const safeAvatarUri = sanitizeRemoteImageUrl(uri);
    const bg = role === 'rider' ? '#FEF08A' : role === 'merchant' ? '#DCFCE7' : '#DBEAFE';
    const initial = (name || ROLE_LABEL[role] || 'D').trim().slice(0, 1).toUpperCase();
    return (
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: 'hidden',
          backgroundColor: bg,
          alignItems: 'center',
          justifyContent: 'center',
          borderWidth: 1,
          borderColor: '#E2E8F0',
        }}
      >
        {safeAvatarUri ? (
          <Image
            source={{ uri: safeAvatarUri }}
            style={{ width: size, height: size }}
            resizeMode="cover"
          />
        ) : (
          <Text
            style={{
              fontSize: Math.max(11, Math.round(size * 0.42)),
              color: '#0F172A',
              ...makeFontStyle('800'),
            }}
          >
            {initial}
          </Text>
        )}
      </View>
    );
  };

  const counterpartAvatar = resolveAvatarForRole(counterpartRole, false);

  return (
    <SafeAreaView edges={['top']} style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={goBackSafely}
          activeOpacity={0.8}
          accessibilityLabel="ย้อนกลับ"
        >
          <Text style={styles.backText}>‹</Text>
        </TouchableOpacity>
        {renderAvatarCircle(counterpartAvatar, counterpartName, 38, counterpartRole)}
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>
            {counterpartName}
          </Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {tr('ออเดอร์', 'Order')} #{order?.order_no || orderIdNum || '-'}
            {order?.shop_name ? ` • ${order.shop_name}` : ''}
          </Text>
        </View>
        {contactPhone ? (
          <TouchableOpacity
            style={styles.iconBtn}
            onPress={() => callPhoneNumber(contactPhone, counterpartName)}
            activeOpacity={0.8}
            accessibilityLabel="โทร"
          >
            <Text style={{ fontSize: 16 }}>📞</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {/* Isolated Channel Switcher Bar (Separate Rooms: Customer<->Merchant, Customer<->Rider, Rider<->Merchant) */}
      {order ? (
        <View style={styles.channelSwitchBar}>
          {channelTabs.map((tab) => (
            <TouchableOpacity
              key={tab.target}
              style={[styles.channelTabBtn, tab.active && styles.channelTabBtnActive]}
              onPress={() => setActiveTarget(tab.target)}
              activeOpacity={0.82}
            >
              <Text
                style={[styles.channelTabText, tab.active && styles.channelTabTextActive]}
                numberOfLines={1}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {/* Direct Call Action Bar (Real SIM Dialer for All Order Participants) */}
      {order ? (
        <View style={styles.directCallBar}>
          {callTargets.map((item) => {
            const hasPhone = Boolean(item.phone);
            return (
              <TouchableOpacity
                key={item.key}
                style={[styles.directCallPill, !hasPhone && styles.directCallPillMuted]}
                onPress={() => handleCallTarget(item)}
                activeOpacity={0.82}
              >
                <Text
                  style={[styles.directCallPillText, !hasPhone && styles.directCallPillTextMuted]}
                  numberOfLines={1}
                >
                  {item.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      {/* Rule #29 Mart Warning Banner */}
      {isMartOrder && (
        <View style={styles.martWarningBanner}>
          <Text style={styles.martWarningText}>
            {tr(
              '⚠️ ฝากซื้อของ Mart: ชื่อบัญชีพร้อมเพย์ต้องตรงกับชื่อร้าน/แม่ค้า ห้ามโอนเข้าชื่อบัญชีไรเดอร์เด็ดขาด (ตรวจสอบรูปสินค้าจริงคู่กับป้าย QR หน้าร้านก่อนโอน)',
              '⚠️ Mart Order: The PromptPay account name MUST match the merchant/store. NEVER transfer item costs to a rider account (verify the photo of items & store QR first).'
            )}
          </Text>
        </View>
      )}

      {/* Prominent Mart Photo CTA for riders on Mart orders (live camera only — Rule #29) */}
      {(martPhotoHint || isMartOrder) && senderRole === 'rider' && (
        <TouchableOpacity
          style={styles.martPhotoCta}
          onPress={handleSendPhoto}
          disabled={uploadingPhoto}
          activeOpacity={0.85}
        >
          {uploadingPhoto ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Text style={styles.martPhotoCtaText}>
              {tr('📸 ถ่ายรูปสินค้าจริง + ป้าย QR หน้าร้านส่งทันที (กล้องสดเท่านั้น)', '📸 Take Photo of Items + Store QR Now (live camera only)')}
            </Text>
          )}
        </TouchableOpacity>
      )}

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {!Number.isFinite(orderIdNum) || orderIdNum <= 0 ? (
          <View style={styles.centerBox}>
            <Text style={styles.emptyTitle}>
              {tr('ไม่พบรหัสออเดอร์สำหรับห้องแชท', 'Order ID not found for chat')}
            </Text>
            <TouchableOpacity style={styles.primaryBtn} onPress={goBackSafely}>
              <Text style={styles.primaryBtnText}>{tr('กลับหน้าหลัก', 'Back to Home')}</Text>
            </TouchableOpacity>
          </View>
        ) : loading ? (
          <View style={styles.centerBox}>
            <ActivityIndicator size="small" color="#0F172A" />
            <Text style={[styles.subtitle, { marginTop: 8 }]}>
              {tr('กำลังโหลดข้อความแชท...', 'Loading chat messages...')}
            </Text>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={{ flex: 1, backgroundColor: '#F8FAFC' }}
            contentContainerStyle={styles.msgList}
            showsVerticalScrollIndicator={false}
          >
            {loadingMessages ? (
              <View style={{ paddingVertical: 14, alignItems: 'center' }}>
                <ActivityIndicator size="small" color="#0F172A" />
              </View>
            ) : null}
            {order && !canChatInActiveChannel ? (
              <View style={styles.waitingRiderBox}>
                <Text style={{ fontSize: 32 }}>🛵</Text>
                <Text style={styles.waitingRiderTitle}>
                  {tr('กำลังจัดสรรไรเดอร์...', 'Assigning a rider...')}
                </Text>
                <Text style={styles.waitingRiderSub}>
                  {tr(
                    'ยังไม่มีไรเดอร์รับออเดอร์นี้ จึงยังไม่สามารถส่งข้อความถึงไรเดอร์ได้ เมื่อไรเดอร์รับงานแล้วจะแชทและโทรหาได้ทันที',
                    'No rider has accepted this order yet. Once assigned, you can chat and call your rider right away.'
                  )}
                </Text>
                {senderRole === 'customer' && order?.merchant_id ? (
                  <TouchableOpacity
                    style={styles.switchToShopBtn}
                    onPress={() => setActiveTarget('merchant')}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.switchToShopBtnText}>
                      {tr('🏪 สลับไปแชทกับร้านค้าแทน →', '🏪 Switch to Store Chat →')}
                    </Text>
                  </TouchableOpacity>
                ) : senderRole === 'merchant' ? (
                  <TouchableOpacity
                    style={styles.switchToShopBtn}
                    onPress={() => setActiveTarget('customer')}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.switchToShopBtnText}>
                      {tr('👤 สลับไปแชทกับลูกค้าแทน →', '👤 Switch to Customer Chat →')}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : messages.length === 0 ? (
              <View style={styles.emptyChatBox}>
                <Text style={{ fontSize: 32 }}>💬</Text>
                <Text style={styles.emptyTitle}>
                  {tr(
                    `ยังไม่มีข้อความในห้องแชทกับ${getRoleLabel(counterpartRole)}`,
                    `No messages with ${getRoleLabel(counterpartRole)} yet`
                  )}
                </Text>
                <Text style={styles.emptySub}>
                  {isMartOrder
                    ? tr(
                        'ไรเดอร์สามารถกดปุ่มกล้องเพื่อถ่ายรูปสินค้าคู่กับป้าย QR หน้าร้านส่งให้ลูกค้าได้ทันที',
                        'Rider can tap the camera button to send a photo of items with the store PromptPay QR.'
                      )
                    : tr(
                        `ข้อความในห้องนี้จะส่งถึง${getRoleLabel(counterpartRole)}เท่านั้น (แยกห้องแชทอิสระ)`,
                        `Messages in this room go directly to ${getRoleLabel(counterpartRole)} only.`
                      )}
                </Text>
              </View>
            ) : (
              messages.map((msg) => {
                if (msg.sender === 'system') {
                  return (
                    <View key={msg.id} style={styles.systemBubble}>
                      <Text style={styles.systemText}>{msg.text}</Text>
                    </View>
                  );
                }
                const isMe =
                  (profile?.id && msg.sender_user_id === profile.id) ||
                  msg.sender === senderRole;
                const msgAvatar = resolveAvatarForRole(msg.sender, isMe);
                return (
                  <View
                    key={msg.id}
                    style={[
                      styles.bubbleRow,
                      isMe
                        ? { justifyContent: 'flex-end' }
                        : { justifyContent: 'flex-start' },
                    ]}
                  >
                    {!isMe &&
                      renderAvatarCircle(msgAvatar, msg.sender_name, 30, msg.sender)}
                    <View
                      style={[
                        styles.bubble,
                        isMe ? styles.bubbleMe : styles.bubbleOther,
                      ]}
                    >
                      {!isMe && (
                        <Text style={styles.senderMeta}>
                          {msg.sender_name} ({getRoleLabel(msg.sender)})
                        </Text>
                      )}
                      {(() => {
                        const safeChatImg = sanitizeRemoteImageUrl(msg.image_url);
                        if (!safeChatImg) return null;
                        return (
                          <TouchableOpacity
                            onPress={() => setPreviewImageUrl(safeChatImg)}
                            activeOpacity={0.9}
                          >
                            <Image
                              source={{ uri: safeChatImg }}
                              style={styles.chatImage}
                              resizeMode="cover"
                            />
                          </TouchableOpacity>
                        );
                      })()}
                      {msg.text ? (
                        <Text
                          style={[
                            styles.bubbleText,
                            isMe ? styles.bubbleTextMe : styles.bubbleTextOther,
                          ]}
                        >
                          {msg.text}
                        </Text>
                      ) : null}
                      <Text
                        style={[
                          styles.timeText,
                          isMe ? styles.timeTextMe : styles.timeTextOther,
                        ]}
                      >
                        {msg.time_label}
                      </Text>
                    </View>
                    {isMe &&
                      renderAvatarCircle(
                        msgAvatar,
                        senderName,
                        30,
                        senderRole
                      )}
                  </View>
                );
              })
            )}
          </ScrollView>
        )}

        {/* Return-to-close-job banner when rider sent live drop-off proof photo in chat */}
        {isRiderDeliveryProofPhase && hasSentDropoffProofInChat && (
          <TouchableOpacity
            style={{
              backgroundColor: '#FACC15',
              paddingHorizontal: 14,
              paddingVertical: 10,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderTopWidth: 1,
              borderTopColor: '#EAB308',
            }}
            onPress={goBackSafely}
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 12.5, color: '#0F172A', ...makeFontStyle('800'), flex: 1 }}>
              ✓ ส่งรูปจุดวางของในแชทแล้ว • แตะกลับไปกดปิดงานรับค่ารอบได้ทันที →
            </Text>
          </TouchableOpacity>
        )}

        {/* Composer */}
        <View style={[styles.composer, { paddingBottom: sheetBottomPad }]}>
          <TouchableOpacity
            style={[styles.photoBtn, !canChatInActiveChannel && { opacity: 0.4 }]}
            onPress={handleSendPhoto}
            disabled={uploadingPhoto || !orderIdNum || !canChatInActiveChannel}
            activeOpacity={0.8}
            accessibilityLabel="แนบรูปภาพ"
          >
            {uploadingPhoto ? (
              <ActivityIndicator size="small" color="#0F172A" />
            ) : (
              <Text style={{ fontSize: 18 }}>📷</Text>
            )}
          </TouchableOpacity>

          <TextInput
            style={[styles.input, !canChatInActiveChannel && { backgroundColor: '#F1F5F9', color: '#94A3B8' }]}
            placeholder={
              !canChatInActiveChannel
                ? tr('รอไรเดอร์รับงานก่อนส่งข้อความ...', 'Waiting for rider assignment...')
                : tr(
                    `พิมพ์ข้อความถึง${getRoleLabel(counterpartRole)}...`,
                    `Message ${getRoleLabel(counterpartRole)}...`
                  )
            }
            placeholderTextColor="#94A3B8"
            value={inputText}
            onChangeText={setInputText}
            onSubmitEditing={handleSendText}
            editable={canChatInActiveChannel}
            returnKeyType="send"
          />

          <TouchableOpacity
            style={[
              styles.sendBtn,
              (!inputText.trim() || sending || !orderIdNum || !canChatInActiveChannel) && { opacity: 0.45 },
            ]}
            onPress={handleSendText}
            disabled={!inputText.trim() || sending || !orderIdNum || !canChatInActiveChannel}
            activeOpacity={0.85}
          >
            {sending ? (
              <ActivityIndicator size="small" color="#111827" />
            ) : (
              <Text style={styles.sendText}>{tr('ส่ง', 'Send')}</Text>
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* Full-size Photo Viewer Modal */}
      <Modal
        visible={Boolean(previewImageUrl)}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUrl(null)}
      >
        <View style={styles.previewBackdrop}>
          <TouchableOpacity
            style={styles.previewCloseBtn}
            onPress={() => setPreviewImageUrl(null)}
            activeOpacity={0.8}
          >
            <Text style={styles.previewCloseText}>{tr('✕ ปิด', '✕ Close')}</Text>
          </TouchableOpacity>
          {sanitizeRemoteImageUrl(previewImageUrl) ? (
            <Image
              source={{ uri: sanitizeRemoteImageUrl(previewImageUrl)! }}
              style={styles.previewImage}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FFFFFF' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backText: { fontSize: 26, color: '#0F172A', lineHeight: 28, fontWeight: '600' },
  title: { fontSize: 15, color: '#0F172A', ...makeFontStyle('800') },
  subtitle: { fontSize: 12, color: '#64748B', marginTop: 1 },
  channelSwitchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  channelTabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  channelTabBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  channelTabText: {
    fontSize: 12.5,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  channelTabTextActive: {
    color: '#FACC15',
  },
  waitingRiderBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 16,
    padding: 20,
    marginTop: 24,
    gap: 8,
  },
  waitingRiderTitle: {
    fontSize: 15,
    color: '#92400E',
    ...makeFontStyle('800'),
    textAlign: 'center',
  },
  waitingRiderSub: {
    fontSize: 12.5,
    color: '#78350F',
    textAlign: 'center',
    lineHeight: 19,
  },
  switchToShopBtn: {
    marginTop: 6,
    backgroundColor: '#0F172A',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  switchToShopBtnText: {
    color: '#FACC15',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  directCallBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: '#F8FAFC',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  directCallPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF9C3',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  directCallPillMuted: {
    backgroundColor: '#F1F5F9',
    borderColor: '#E2E8F0',
  },
  directCallPillText: {
    fontSize: 12.5,
    color: '#0F172A',
    ...makeFontStyle('700'),
  },
  directCallPillTextMuted: {
    color: '#64748B',
  },
  martWarningBanner: {
    backgroundColor: '#FEF2F2',
    borderBottomWidth: 1,
    borderBottomColor: '#FECACA',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  martWarningText: {
    color: '#991B1B',
    fontSize: 12.5,
    lineHeight: 18,
    ...makeFontStyle('700'),
  },
  martPhotoCta: {
    marginHorizontal: 14,
    marginTop: 10,
    marginBottom: 4,
    backgroundColor: '#D97706',
    borderRadius: 12,
    paddingVertical: 11,
    alignItems: 'center',
  },
  martPhotoCtaText: {
    color: '#FFFFFF',
    fontSize: 13,
    ...makeFontStyle('800'),
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#F8FAFC',
  },
  emptyChatBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 48,
    paddingHorizontal: 24,
    gap: 8,
  },
  emptyTitle: { fontSize: 15, color: '#0F172A', ...makeFontStyle('700'), textAlign: 'center' },
  emptySub: { fontSize: 12.5, color: '#64748B', textAlign: 'center', lineHeight: 18 },
  primaryBtn: {
    marginTop: 14,
    backgroundColor: '#0F172A',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  primaryBtnText: { color: '#FACC15', fontSize: 13, ...makeFontStyle('700') },
  msgList: { padding: 14, gap: 10, flexGrow: 1 },
  systemBubble: {
    alignSelf: 'center',
    backgroundColor: '#E2E8F0',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    maxWidth: '90%',
  },
  systemText: { fontSize: 11, color: '#475569', textAlign: 'center' },
  bubbleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, width: '100%' },
  bubble: {
    maxWidth: '72%',
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 4,
  },
  bubbleMe: {
    backgroundColor: '#0F172A',
    borderBottomRightRadius: 4,
  },
  bubbleOther: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderBottomLeftRadius: 4,
  },
  senderMeta: {
    fontSize: 10.5,
    color: '#64748B',
    ...makeFontStyle('700'),
  },
  chatImage: {
    width: 210,
    height: 210,
    borderRadius: 10,
    backgroundColor: '#E2E8F0',
  },
  bubbleText: { fontSize: 13.5, lineHeight: 19 },
  bubbleTextMe: { color: '#FFFFFF' },
  bubbleTextOther: { color: '#0F172A' },
  timeText: { fontSize: 10, alignSelf: 'flex-end' },
  timeTextMe: { color: '#CBD5E1' },
  timeTextOther: { color: '#94A3B8' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    backgroundColor: '#FFFFFF',
  },
  photoBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 100,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#0F172A',
  },
  sendBtn: {
    height: 42,
    paddingHorizontal: 18,
    borderRadius: 21,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendText: { color: '#0F172A', fontSize: 13.5, ...makeFontStyle('800') },
  previewBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  previewCloseBtn: {
    position: 'absolute',
    top: 48,
    right: 20,
    zIndex: 10,
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  previewCloseText: { color: '#FFFFFF', fontSize: 13, ...makeFontStyle('700') },
  previewImage: { width: '100%', height: '80%' },
});
