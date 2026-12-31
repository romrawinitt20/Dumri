import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Image,
  KeyboardAvoidingView,
  Platform,
  Modal,
  Linking,
  ActivityIndicator,
  AppState,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useAuth } from '../../src/context/AuthContext';
import { supabase } from '../../src/lib/supabase';
import {
  ComplaintService,
  getComplaintCategoryLabel,
  getComplaintStatusLabel,
} from '../../src/services/complaintService';
import { DemoStore, type DemoOrder } from '../../src/services/demoStore';
import { getOrderDetail } from '../../src/services/orderService';
import { OrderChatService, type OrderChatMessage } from '../../src/services/orderChatService';
import { OrderVoiceAlertService } from '../../src/services/orderVoiceAlertService';
import { LaundryService } from '../../src/services/laundryService';
import {
  clearDeviceNotificationsAndBadge,
  markUserNotificationsRead,
} from '../../src/services/notificationService';
import { StorageUploadService } from '../../src/services/storageUploadService';
import { pickImageWithSourceChoice } from '../../src/utils/imagePickerHelper';
import { CleanLineIcon, ServiceTileSvgIcon } from '../../src/components/CustomerGrabIcons';
import { CompactSelectDropdown } from '../../src/components/CompactSelectDropdown';
import { ScreenGuideHelpButton } from '../../src/components/ScreenGuideHelpButton';
import { SosHeaderButton } from '../../src/components/SosHeaderButton';
import { getOrderDisplayMeta } from '../../src/utils/orderDisplayHelper';
import { callPhoneNumber } from '../../src/utils/phoneCall';
import { showAlert } from '../../src/utils/alert';
import { makeFontStyle } from '../../src/theme/typography';
import { useSafeSheetPadding } from '../../src/hooks/useSafeSheetPadding';
import { useFeatureFlag } from '../../src/hooks/useFeatureFlag';
import type {
  ComplaintCategory,
  ComplaintTicket,
} from '../../src/types/database.types';
import { useLanguage } from '../../src/context/LanguageContext';
import type { AppLanguage } from '../../src/i18n/customerTranslations';

const CATEGORIES: ComplaintCategory[] = [
  'food_quality',
  'wrong_order',
  'late_delivery',
  'payment',
  'rider_behavior',
  'merchant_behavior',
  'app_bug',
  'other',
];

const RIDER_QUICK_REPLIES = [
  'อยู่ที่หน้าบ้านแล้วครับ',
  'ฝากวางไว้ที่รั้วได้เลยครับ',
  'กำลังโอนเงินให้ครับ',
  'โทรหาผมได้เลยนะครับ',
  'วิดีโอคอลแจ้งยอดได้เลยครับ',
];

const RIDER_QUICK_REPLIES_EN: Record<string, string> = {
  'อยู่ที่หน้าบ้านแล้วครับ': "I'm outside the house now",
  'ฝากวางไว้ที่รั้วได้เลยครับ': 'Please leave it at the gate',
  'กำลังโอนเงินให้ครับ': 'Transferring payment now',
  'โทรหาผมได้เลยนะครับ': 'Feel free to call me',
  'วิดีโอคอลแจ้งยอดได้เลยครับ': 'Video call me for the total',
};

const COMPLAINT_CATEGORY_EN: Record<string, string> = {
  food_quality: 'Food Quality',
  wrong_order: 'Wrong / Missing Items',
  late_delivery: 'Late Delivery',
  payment: 'Payment Issue',
  rider_behavior: 'Rider Conduct',
  merchant_behavior: 'Store Conduct',
  app_bug: 'App Bug',
  other: 'Other',
};

const COMPLAINT_STATUS_EN: Record<string, string> = {
  open: 'Open',
  in_progress: 'In Progress',
  resolved: 'Resolved',
  closed: 'Closed',
};

function getOrderStatusBadge(
  status: string,
  vehicleTileType?: 'bike' | 'car',
  lang: AppLanguage = 'th',
  isSelfPickup = false
): { label: string; bg: string; text: string } {
  if (isSelfPickup) {
    switch (status) {
      case 'ready_for_pickup':
        return {
          label: lang === 'en' ? '🛍️ Ready for pickup at store' : '🛍️ อาหารเสร็จแล้ว (รับที่ร้าน)',
          bg: '#DCFCE7',
          text: '#15803D',
        };
      case 'merchant_accepted':
      case 'preparing':
        return {
          label: lang === 'en' ? '🍳 Preparing your pickup order' : '🍳 กำลังเตรียมอาหาร (รับที่ร้าน)',
          bg: '#FEF9C3',
          text: '#A16207',
        };
      case 'placed':
        return {
          label: lang === 'en' ? '⏳ Awaiting store confirmation' : '⏳ รอร้านค้าตอบรับ',
          bg: '#F1F5F9',
          text: '#475569',
        };
      default:
        return {
          label: lang === 'en' ? '🛍️ Self Pick-up in progress' : '🛍️ รับเองที่ร้าน (กำลังดำเนินการ)',
          bg: '#FEF08A',
          text: '#854D0E',
        };
    }
  }
  const isCar = vehicleTileType === 'car';
  const vIcon = isCar ? '🚗' : '🛵';
  const driverWord = lang === 'en' ? (isCar ? 'Driver' : 'Rider') : isCar ? 'คนขับ' : 'ไรเดอร์';

  switch (status) {
    case 'delivering':
    case 'picked_up':
    case 'arriving':
      return {
        label: lang === 'en' ? `${vIcon} On the way to you` : `${vIcon} กำลังนำส่งคุณ`,
        bg: '#DCFCE7',
        text: '#15803D',
      };
    case 'preparing':
      return {
        label: lang === 'en' ? '🍳 Preparing order' : '🍳 กำลังเตรียมสินค้า',
        bg: '#FEF9C3',
        text: '#A16207',
      };
    case 'ready_for_pickup':
      return {
        label: lang === 'en' ? `📦 Waiting for ${driverWord}` : `📦 รอ${driverWord}รับของ`,
        bg: '#FFEDD5',
        text: '#C2410C',
      };
    case 'rider_assigned':
      return {
        label: lang === 'en' ? `${vIcon} ${driverWord} assigned` : `${vIcon} ${driverWord}รับงานแล้ว`,
        bg: '#E0E7FF',
        text: '#4338CA',
      };
    case 'placed':
      return {
        label: lang === 'en' ? '⏳ Awaiting store confirmation' : '⏳ รอร้านค้าตอบรับ',
        bg: '#F1F5F9',
        text: '#475569',
      };
    default:
      return {
        label: lang === 'en' ? '⚡ In progress' : '⚡ กำลังดำเนินการ',
        bg: '#FEF08A',
        text: '#854D0E',
      };
  }
}

export default function CustomerSupportScreen() {
  const router = useRouter();
  const { language, tr } = useLanguage();
  const { profile } = useAuth();
  const { enabled: rideEnabled } = useFeatureFlag('RIDE_SERVICE_ENABLED');
  const params = useLocalSearchParams<{
    orderId?: string;
    orderNo?: string;
    tab?: string;
    openTicket?: string;
    complaintId?: string;
  }>();

  // Active top navigation tab: 'rider_chat' | 'admin_chat' | 'create_ticket'
  const [activeTab, setActiveTab] = useState<'rider_chat' | 'admin_chat' | 'create_ticket'>(
    params.tab === 'admin' ? 'admin_chat' : 'rider_chat'
  );

  // Active orders that are still ongoing (not finished yet)
  const [activeOrders, setActiveOrders] = useState<DemoOrder[]>([]);
  const [userOrders, setUserOrders] = useState<DemoOrder[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(true);

  // Rider Chat Modal state
  const [selectedRiderOrder, setSelectedRiderOrder] = useState<DemoOrder | null>(null);
  const [riderChatModalVisible, setRiderChatModalVisible] = useState(false);
  const [riderChatMessages, setRiderChatMessages] = useState<OrderChatMessage[]>([]);
  const [riderChatInput, setRiderChatInput] = useState('');
  const [riderChatSending, setRiderChatSending] = useState(false);
  const isSendingRiderMsgRef = useRef(false);
  const seenRiderChatMsgIdsRef = useRef<Set<string>>(new Set());
  const riderChatInitialLoadedRef = useRef(false);
  const [uploadingRiderPhoto, setUploadingRiderPhoto] = useState(false);
  const [previewChatImageUrl, setPreviewChatImageUrl] = useState<string | null>(null);
  const autoOpenedOrderIdRef = useRef<string | null>(null);
  const autoHandledOpenTicketKeyRef = useRef<string | null>(null);

  // Admin Tickets state
  const [tickets, setTickets] = useState<ComplaintTicket[]>([]);
  const [loadingTickets, setLoadingTickets] = useState(true);
  const [selectedTicket, setSelectedTicket] = useState<ComplaintTicket | null>(null);
  const [ticketReplyModalVisible, setTicketReplyModalVisible] = useState(false);
  const [ticketReplyInput, setTicketReplyInput] = useState('');
  const [ticketReplySending, setTicketReplySending] = useState(false);
  const isSendingTicketReplyRef = useRef(false);

  // Create Ticket Form state
  const [submitting, setSubmitting] = useState(false);
  const isSubmittingTicketRef = useRef(false);
  const [category, setCategory] = useState<ComplaintCategory>('food_quality');
  const [subject, setSubject] = useState('');
  const [detail, setDetail] = useState('');
  const [contactPhone, setContactPhone] = useState(profile?.phone || '');
  const contactPhoneRef = useRef(contactPhone);
  contactPhoneRef.current = contactPhone;
  const selectedRiderOrderIdRef = useRef<number | null>(null);
  selectedRiderOrderIdRef.current = selectedRiderOrder?.id ?? null;
  const ticketsLoadedRef = useRef(false);
  const [evidencePhotoUrl, setEvidencePhotoUrl] = useState<string | null>(null);
  const [uploadingEvidence, setUploadingEvidence] = useState(false);

  const initiateRiderCall = async (order: any) => {
    if (!order) return;
    const meta = getOrderDisplayMeta(order, language);
    let phone = order?.rider_phone || order?.driver_phone || '';
    if (!phone && order?.id) {
      try {
        const detail = await getOrderDetail(order.id);
        phone = detail?.rider_phone || '';
      } catch {}
    }
    if (!phone) {
      showAlert(
        tr('กำลังจัดสรรไรเดอร์', 'Finding a Rider'),
        tr(
          'กรุณารอไรเดอร์กดรับงานก่อนจึงจะโทรหาได้ หรือเลือกโทร/แชทกับร้านค้าได้ทันที',
          'Please wait for a rider to accept the order before calling, or chat/call the store now.'
        )
      );
      return;
    }
    await callPhoneNumber(phone, order?.rider_name || meta.driverLabel);
  };

  const initiateShopCall = async (order: any) => {
    if (!order) return;
    let phone = order?.shop_phone || order?.merchant_phone || '';
    if (!phone && order?.id) {
      try {
        const detail = await getOrderDetail(order.id);
        phone = detail?.shop_phone || detail?.merchant_phone || '';
      } catch {}
    }
    await callPhoneNumber(phone, order?.shop_name || tr('ร้านค้า', 'Store'));
  };

  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(
    params.orderId ? Number(params.orderId) : null
  );

  const activeUserId = profile?.id ?? null;
  const activeUserName = profile?.full_name || tr('ลูกค้า DUMRI', 'DUMRI Customer');
  const sheetBottomPad = useSafeSheetPadding(14);

  // Sync callback phone when profile?.phone finishes loading
  useEffect(() => {
    if (profile?.phone) {
      setContactPhone((prev) => (prev.trim() ? prev : profile.phone!));
    }
  }, [profile?.phone]);

  // Load orders and tickets (do NOT depend on selectedRiderOrder?.id so opening chat doesn't refetch)
  useEffect(() => {
    if (activeUserId) {
      void markUserNotificationsRead(activeUserId);
      void clearDeviceNotificationsAndBadge(0);
    }
    loadOrders();
    loadTickets();

    const unsubOrders = DemoStore.subscribeOrders(() => {
      loadOrders();
    });

    const unsubComplaints = ComplaintService.subscribe(() => {
      loadTickets();
    });

    const unsubGlobalChat = OrderChatService.subscribeGlobal(() => {
      const currentOrderId = selectedRiderOrderIdRef.current;
      if (currentOrderId) {
        OrderChatService.getMessages(currentOrderId, { channel: 'customer_rider' }).then(
          setRiderChatMessages
        );
      }
    });

    return () => {
      unsubOrders();
      unsubComplaints();
      unsubGlobalChat();
    };
  }, [activeUserId]);

  const loadOrders = async () => {
    try {
      setLoadingOrders(true);
      if (!activeUserId) {
        setUserOrders([]);
        setActiveOrders([]);
        return;
      }
      const all = await DemoStore.getOrders();
      const demoMyOrders = all.filter((o) => Number(o.customer_id) === Number(activeUserId));
      const mergedMap = new Map<number, DemoOrder>();
      demoMyOrders.forEach((o) => mergedMap.set(Number(o.id), o));

      try {
        const { data: liveRows } = await supabase
          .from('orders')
          .select(
            'id, order_no, customer_id, merchant_id, rider_id, service_type, vehicle_type, delivery_mode, status, total_amount, distance_km, pickup_address, drop_address, contact_phone, placed_at'
          )
          .eq('customer_id', activeUserId)
          .order('placed_at', { ascending: false })
          .limit(20);
        if (Array.isArray(liveRows)) {
          const metaByOrderId = new Map<number, any>();
          const liveOrderIds = liveRows
            .map((r: any) => Number(r.id))
            .filter((n: number) => Number.isFinite(n) && n > 0);
          if (liveOrderIds.length > 0) {
            try {
              const { data: metaRows, error: metaErr } = await supabase.rpc(
                'fn_get_orders_participant_meta',
                { p_order_ids: liveOrderIds }
              );
              if (!metaErr && Array.isArray(metaRows)) {
                for (const mr of metaRows) {
                  if (mr && mr.order_id != null) {
                    metaByOrderId.set(Number(mr.order_id), mr);
                  }
                }
              }
            } catch {}
          }
          for (const r of liveRows) {
            const oid = Number(r.id);
            const existing = mergedMap.get(oid);
            const pm = metaByOrderId.get(oid);
            mergedMap.set(oid, {
              ...(existing || ({} as DemoOrder)),
              id: oid,
              order_no: r.order_no || existing?.order_no || `DMR-${oid}`,
              customer_id: Number(r.customer_id || activeUserId),
              merchant_id: Number(r.merchant_id || existing?.merchant_id || 0),
              rider_id: r.rider_id ?? existing?.rider_id ?? null,
              order_type: (r.service_type || existing?.order_type || 'food') as any,
              vehicle_type: (r.vehicle_type || existing?.vehicle_type || 'motorcycle') as any,
              delivery_mode: (r.delivery_mode || (existing as any)?.delivery_mode || 'delivery') as any,
              status: r.status || existing?.status || 'placed',
              total_amount: Number(r.total_amount ?? existing?.total_amount ?? 0),
              distance_km: Number(r.distance_km ?? existing?.distance_km ?? 0),
              shop_name:
                pm?.shop_name ||
                existing?.shop_name ||
                r.pickup_address ||
                tr('ร้านค้าพาร์ทเนอร์', 'Partner Store'),
              shop_phone: pm?.shop_phone || (existing as any)?.shop_phone || null,
              rider_name: pm?.rider_name || (existing as any)?.rider_name || null,
              rider_phone: pm?.rider_phone || (existing as any)?.rider_phone || null,
              rider_plate: pm?.rider_plate || (existing as any)?.rider_plate || null,
              rider_avatar_url: pm?.rider_avatar_url || (existing as any)?.rider_avatar_url || null,
              contact_phone: r.contact_phone || (existing as any)?.contact_phone || null,
              delivery_address: r.drop_address || existing?.delivery_address || '',
              placed_at: r.placed_at || existing?.placed_at || new Date().toISOString(),
            } as DemoOrder);
          }
        }
      } catch {}

      const myOrders = Array.from(mergedMap.values()).sort(
        (a, b) => new Date(b.placed_at || 0).getTime() - new Date(a.placed_at || 0).getTime()
      );
      let laundryAsDemoOrders: DemoOrder[] = [];
      try {
        const laundryList = await LaundryService.listCustomerOrders(activeUserId);
        laundryAsDemoOrders = laundryList.slice(0, 10).map((lo) => ({
          id: Number(lo.ledger_order_id || -lo.id),
          order_no: lo.order_no,
          customer_id: Number(lo.customer_id || activeUserId),
          merchant_id: Number(lo.merchant_id || 0),
          rider_id: lo.leg2_rider_id ?? lo.leg1_rider_id ?? null,
          order_type: 'laundry' as any,
          status: lo.status as any,
          total_amount: Number(lo.total_amount || 0),
          distance_km: Number(lo.distance_km || 0),
          shop_name: lo.shop_name || tr('ร้านซัก-อบผ้า', 'Laundry Shop'),
          delivery_address: lo.pickup_address || '',
          placed_at: lo.created_at || new Date().toISOString(),
        })) as DemoOrder[];
      } catch {}
      const combinedUserOrders = [...myOrders, ...laundryAsDemoOrders]
        .sort((a, b) => new Date(b.placed_at || 0).getTime() - new Date(a.placed_at || 0).getTime())
        .slice(0, 20);
      setUserOrders(combinedUserOrders);

      // Filter only orders that are NOT completed yet (not delivered, not cancelled)
      const ongoing = myOrders.filter(
        (o) =>
          ![
            'delivered',
            'cancelled',
            'merchant_rejected',
          ].includes(o.status)
      );
      setActiveOrders(ongoing);
    } catch {} finally {
      setLoadingOrders(false);
    }
  };

  const loadTickets = async () => {
    if (!activeUserId) {
      setTickets([]);
      setLoadingTickets(false);
      ticketsLoadedRef.current = false;
      return;
    }
    if (!ticketsLoadedRef.current) {
      setLoadingTickets(true);
    }
    try {
      const myTickets = await ComplaintService.getComplaintsByReporter(
        activeUserId,
        contactPhoneRef.current || profile?.phone || ''
      );
      myTickets.sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      setTickets(myTickets);
      ticketsLoadedRef.current = true;

      setSelectedTicket((prev) => {
        if (!prev) return prev;
        const fresh = myTickets.find((t) => t.id === prev.id);
        return fresh || prev;
      });
    } catch {} finally {
      setLoadingTickets(false);
    }
  };

  // Sync selectedOrderId whenever a new valid orderId param arrives on an already-mounted tab
  useEffect(() => {
    const nextOrderId = Number(params.orderId || 0);
    if (Number.isFinite(nextOrderId) && nextOrderId > 0) {
      setSelectedOrderId(nextOrderId);
    }
  }, [params.orderId]);

  // Auto-switch tab and auto-open order chat once when navigated with ?tab=...&orderId=...
  useEffect(() => {
    if (params.openTicket === '1') {
      const targetComplaintId = Number(params.complaintId || 0);
      const targetOrderId = Number(params.orderId || 0);
      const openTicketKey = `${targetComplaintId}:${targetOrderId}`;
      if (loadingTickets) {
        setActiveTab('admin_chat');
        return;
      }
      if (autoHandledOpenTicketKeyRef.current === openTicketKey) {
        return;
      }
      const matchedTicket =
        (targetComplaintId > 0
          ? tickets.find((t) => Number(t.id) === targetComplaintId)
          : undefined) ||
        (targetOrderId > 0
          ? tickets.find((t) => Number(t.order_id) === targetOrderId)
          : undefined);
      autoHandledOpenTicketKeyRef.current = openTicketKey;
      if (matchedTicket) {
        setActiveTab('admin_chat');
        setSelectedTicket(matchedTicket);
        setTicketReplyModalVisible(true);
      } else {
        if (targetOrderId > 0) {
          setSelectedOrderId(targetOrderId);
        }
        setActiveTab('create_ticket');
      }
      return;
    }
    autoHandledOpenTicketKeyRef.current = null;
    if (params.tab === 'admin') {
      setActiveTab('admin_chat');
    } else if (params.tab === 'rider_chat' || params.tab === 'rider') {
      setActiveTab('rider_chat');
    } else if (params.tab === 'create_ticket') {
      setActiveTab('create_ticket');
    }
    const targetId = params.orderId ? String(params.orderId) : '';
    if (!targetId || autoOpenedOrderIdRef.current === targetId) return;
    const matched = activeOrders.find((o) => String(o.id) === targetId);
    if (matched) {
      autoOpenedOrderIdRef.current = targetId;
      if ((matched as any).delivery_mode === 'pickup') {
        router.push(`/chat?orderId=${matched.id}&target=merchant` as any);
        return;
      }
      setActiveTab('rider_chat');
      openRiderChat(matched);
    }
  }, [params.tab, params.orderId, params.openTicket, params.complaintId, activeOrders, tickets, loadingTickets]);

  // Live Realtime subscription while Rider Chat Modal is open (strictly isolated to customer_rider channel)
  useEffect(() => {
    if (!riderChatModalVisible || !selectedRiderOrder?.id) return;
    const activeOid = selectedRiderOrder.id;
    const unsub = OrderChatService.subscribe(
      activeOid,
      (msgs) => {
        if (!riderChatInitialLoadedRef.current) {
          for (const m of msgs) {
            if (m?.id) seenRiderChatMsgIdsRef.current.add(String(m.id));
          }
        } else {
          for (const m of msgs) {
            const mid = String(m?.id || '');
            if (!mid || seenRiderChatMsgIdsRef.current.has(mid)) continue;
            seenRiderChatMsgIdsRef.current.add(mid);
            if (m.sender !== 'customer' && m.sender !== 'system') {
              void OrderVoiceAlertService.triggerChatIncomingAlert({
                messageKey: `chat_msg_${mid}`,
                title: `💬 ${m.sender_name || tr('ข้อความใหม่จากไรเดอร์', 'New message from rider')}`,
                body: m.text || tr('📷 ส่งรูปภาพใหม่', '📷 Sent a photo'),
                data: {
                  event: 'order_chat_message',
                  order_id: activeOid,
                  chat_channel: 'customer_rider',
                  message_id: mid,
                },
                isViewingSameChatRoom:
                  AppState.currentState === 'active' && riderChatModalVisible,
              });
            }
          }
        }
        setRiderChatMessages(msgs);
        if (msgs.some((m) => m.sender !== 'customer' && !m.read)) {
          OrderChatService.markAsRead(activeOid, 'customer', 'customer_rider').catch(
            () => {}
          );
        }
      },
      'customer_rider'
    );
    return () => {
      unsub();
    };
  }, [riderChatModalVisible, selectedRiderOrder?.id]);

  // Open Rider Chat Modal (strictly isolated to customer_rider channel; routes pickup orders to Store Chat)
  const openRiderChat = async (order: DemoOrder) => {
    if ((order as any).delivery_mode === 'pickup') {
      router.push(`/chat?orderId=${order.id}&target=merchant` as any);
      return;
    }
    seenRiderChatMsgIdsRef.current = new Set();
    riderChatInitialLoadedRef.current = false;
    setSelectedRiderOrder(order);
    const meta = getOrderDisplayMeta(order);
    const msgs = await OrderChatService.getMessages(order.id, {
      orderNo: order.order_no,
      orderType: order.order_type,
      shopName: order.shop_name,
      riderName: (order as any).rider_name || meta.driverLabel,
      channel: 'customer_rider',
    });
    for (const m of msgs) {
      if (m?.id) seenRiderChatMsgIdsRef.current.add(String(m.id));
    }
    riderChatInitialLoadedRef.current = true;
    setRiderChatMessages(msgs);
    setRiderChatModalVisible(true);
    OrderChatService.markAsRead(order.id, 'customer', 'customer_rider').catch(() => {});
    if (activeUserId) {
      void markUserNotificationsRead(activeUserId);
    }
    getOrderDetail(order.id)
      .then((detail) => {
        if (!detail) return;
        setSelectedRiderOrder((prev) =>
          prev && prev.id === order.id
            ? ({
                ...prev,
                shop_phone: detail.shop_phone || (prev as any).shop_phone || null,
                rider_phone: detail.rider_phone || (prev as any).rider_phone || null,
                rider_name: detail.rider_name || (prev as any).rider_name,
                rider_plate: detail.rider_plate || (prev as any).rider_plate,
                rider_model: detail.rider_model || (prev as any).rider_model,
                rider_avatar_url: detail.rider_avatar_url || (prev as any).rider_avatar_url || null,
                merchant_avatar_url:
                  detail.merchant_avatar_url || (prev as any).merchant_avatar_url || null,
                customer_avatar_url:
                  detail.customer_avatar_url || (prev as any).customer_avatar_url || null,
              } as any)
            : prev
        );
      })
      .catch(() => {});
  };

  const handleSendRiderPhoto = async () => {
    if (!selectedRiderOrder || !activeUserId || uploadingRiderPhoto) return;
    if (!selectedRiderOrder.rider_id) {
      showAlert(
        tr('กำลังจัดสรรไรเดอร์', 'Assigning Rider'),
        tr(
          'ยังไม่มีไรเดอร์รับออเดอร์นี้ จึงยังส่งรูปให้ไรเดอร์ไม่ได้ สามารถเปิดแชทกับร้านค้าแทนได้ครับ',
          'No rider assigned yet. You can chat with the store in the meantime.'
        )
      );
      return;
    }
    try {
      const asset = await pickImageWithSourceChoice({
        title: tr('ส่งรูปภาพให้ไรเดอร์', 'Send photo to rider'),
        message: tr('ถ่ายภาพหรือเลือกจากอัลบั้มเพื่อแนบในแชท', 'Take a photo or choose from gallery'),
        preset: 'chat',
        base64: true,
        allowsEditing: false,
      });
      if (!asset?.uri) return;
      setUploadingRiderPhoto(true);
      const storagePath = `${activeUserId}/chat_${selectedRiderOrder.id}_${Date.now()}.jpg`;
      const uploadRes = await StorageUploadService.uploadImageToBucket({
        bucket: 'delivery-proofs',
        path: storagePath,
        uri: asset.uri,
        base64: asset.base64,
        compressionPreset: 'chat',
      });
      const caption = riderChatInput.trim() || tr('📸 ส่งรูปภาพประกอบออเดอร์', '📸 Sent order photo');
      await OrderChatService.sendMessage(
        selectedRiderOrder.id,
        caption,
        'customer',
        activeUserName,
        {
          imageUrl: uploadRes.url,
          senderUserId: activeUserId,
          channel: 'customer_rider',
        }
      );
      if (riderChatInput.trim()) setRiderChatInput('');
      const refreshed = await OrderChatService.getMessages(selectedRiderOrder.id, {
        channel: 'customer_rider',
      });
      setRiderChatMessages(refreshed);
    } catch (err: any) {
      showAlert(
        tr('อัปโหลดรูปไม่สำเร็จ', 'Upload Failed'),
        err?.message || tr('ไม่สามารถส่งรูปภาพได้ กรุณาลองใหม่อีกครั้ง', 'Could not send photo. Please try again.')
      );
    } finally {
      setUploadingRiderPhoto(false);
    }
  };

  // Send message to rider (strictly customer_rider channel; requires assigned rider)
  const handleSendRiderMessage = async (customText?: string) => {
    const textToSend = (customText || riderChatInput).trim();
    if (!textToSend || !selectedRiderOrder || riderChatSending || isSendingRiderMsgRef.current) return;
    if (!selectedRiderOrder.rider_id) {
      showAlert(
        tr('กำลังจัดสรรไรเดอร์', 'Assigning Rider'),
        tr(
          'ยังไม่มีไรเดอร์รับออเดอร์นี้ จึงยังส่งข้อความถึงไรเดอร์ไม่ได้ กรุณารอไรเดอร์รับงานหรือกดแชทกับร้านค้าแทนครับ',
          'No rider assigned yet. Please wait for a rider or chat with the store instead.'
        )
      );
      return;
    }

    isSendingRiderMsgRef.current = true;
    try {
      setRiderChatSending(true);
      if (!customText) setRiderChatInput('');
      const meta = getOrderDisplayMeta(selectedRiderOrder);

      await OrderChatService.sendMessage(
        selectedRiderOrder.id,
        textToSend,
        'customer',
        activeUserName,
        {
          orderNo: selectedRiderOrder.order_no,
          orderType: selectedRiderOrder.order_type,
          shopName: selectedRiderOrder.shop_name,
          riderName: (selectedRiderOrder as any).rider_name || meta.driverLabel,
          channel: 'customer_rider',
        }
      );

      const refreshed = await OrderChatService.getMessages(selectedRiderOrder.id, {
        channel: 'customer_rider',
      });
      setRiderChatMessages(refreshed);
    } catch (err: any) {
      showAlert(
        tr('ส่งข้อความไม่สำเร็จ', 'Message Failed'),
        err?.message || tr('กรุณาลองใหม่อีกครั้ง', 'Please try again')
      );
    } finally {
      isSendingRiderMsgRef.current = false;
      setRiderChatSending(false);
    }
  };

  // Open Ticket Reply Modal
  const openTicketModal = (ticket: ComplaintTicket) => {
    setSelectedTicket(ticket);
    setTicketReplyModalVisible(true);
  };

  // Send reply to admin on a ticket
  const handleSendTicketReply = async () => {
    if (!activeUserId) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Sign In Required'),
        tr('กรุณาเข้าสู่ระบบก่อนส่งข้อความถึงแอดมิน', 'Please sign in before messaging support.')
      );
      return;
    }
    if (!ticketReplyInput.trim() || !selectedTicket || ticketReplySending || isSendingTicketReplyRef.current) return;

    isSendingTicketReplyRef.current = true;
    try {
      setTicketReplySending(true);
      await ComplaintService.addCustomerReply(
        selectedTicket.id,
        activeUserId,
        activeUserName,
        ticketReplyInput.trim()
      );
      setTicketReplyInput('');
      await loadTickets();
    } catch (err: any) {
      showAlert(
        tr('เกิดข้อผิดพลาด', 'Error'),
        err?.message || tr('ไม่สามารถส่งข้อความได้', 'Could not send message')
      );
    } finally {
      isSendingTicketReplyRef.current = false;
      setTicketReplySending(false);
    }
  };

  const handlePickEvidencePhoto = async () => {
    if (!activeUserId || uploadingEvidence) return;
    try {
      const asset = await pickImageWithSourceChoice({
        title: tr('แนบรูปหลักฐานปัญหา', 'Attach Evidence Photo'),
        message: tr('ถ่ายภาพหรือเลือกจากอัลบั้มเพื่อแนบประกอบเรื่องร้องเรียน', 'Take a photo or choose from gallery'),
        preset: 'chat',
        base64: true,
        allowsEditing: false,
      });
      if (!asset?.uri) return;
      setUploadingEvidence(true);
      const storagePath = `${activeUserId}/complaints/ticket_${Date.now()}.jpg`;
      const uploadRes = await StorageUploadService.uploadImageToBucket({
        bucket: 'delivery-proofs',
        path: storagePath,
        uri: asset.uri,
        base64: asset.base64,
        compressionPreset: 'chat',
      });
      setEvidencePhotoUrl(uploadRes.url);
    } catch (err: any) {
      showAlert(
        tr('อัปโหลดรูปไม่สำเร็จ', 'Upload Failed'),
        err?.message || tr('ไม่สามารถแนบรูปหลักฐานได้ กรุณาลองใหม่', 'Could not attach evidence photo.')
      );
    } finally {
      setUploadingEvidence(false);
    }
  };

  // Submit new ticket
  const handleSubmitTicket = async () => {
    if (isSubmittingTicketRef.current) return;
    if (!activeUserId) {
      showAlert(
        tr('กรุณาเข้าสู่ระบบ', 'Sign In Required'),
        tr('กรุณาเข้าสู่ระบบก่อนส่งเรื่องร้องเรียน', 'Please sign in before submitting a ticket.')
      );
      return;
    }
    if (!subject.trim() || !detail.trim()) {
      showAlert(
        tr('ข้อมูลไม่ครบถ้วน', 'Missing Information'),
        tr('กรุณาระบุหัวข้อและรายละเอียดปัญหาที่ต้องการแจ้ง', 'Please enter a subject and issue description.')
      );
      return;
    }

    isSubmittingTicketRef.current = true;
    try {
      setSubmitting(true);
      const linkedOrder = selectedOrderId
        ? userOrders.find((o) => Number(o.id) === Number(selectedOrderId)) || null
        : null;
      await ComplaintService.createComplaint({
        reporterId: activeUserId,
        reporterRole: 'customer',
        reporterName: activeUserName,
        reporterPhone: contactPhone,
        orderId: selectedOrderId && selectedOrderId > 0 ? selectedOrderId : null,
        orderNo: linkedOrder?.order_no ?? undefined,
        merchantId: linkedOrder?.merchant_id ?? undefined,
        merchantName: linkedOrder?.shop_name ?? undefined,
        riderId: linkedOrder?.rider_id ?? undefined,
        riderName: (linkedOrder as any)?.rider_name ?? undefined,
        addressText: linkedOrder?.delivery_address || linkedOrder?.shop_address || undefined,
        lat: linkedOrder?.drop_lat ?? linkedOrder?.pickup_lat ?? undefined,
        lng: linkedOrder?.drop_lng ?? linkedOrder?.pickup_lng ?? undefined,
        category,
        subject: subject.trim(),
        detail: detail.trim(),
        images: evidencePhotoUrl ? [evidencePhotoUrl] : [],
      });
      setSubject('');
      setDetail('');
      setEvidencePhotoUrl(null);
      showAlert(
        tr('ส่งเรื่องเรียบร้อยแล้ว', 'Ticket Submitted'),
        tr(
          'เจ้าหน้าที่ได้รับเรื่องแล้วและจะตรวจสอบพร้อมตอบกลับในห้องแชทโดยเร็วที่สุด',
          'Our team received your report and will respond in chat shortly.'
        )
      );
      await loadTickets();
      setActiveTab('admin_chat');
    } catch (e: any) {
      showAlert(tr('เกิดข้อผิดพลาด', 'Error'), e.message);
    } finally {
      isSubmittingTicketRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView edges={['top']} style={styles.safeContainer}>
      {/* Header */}
      <View
        style={[
          styles.topHeader,
          { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
        ]}
      >
        <View style={{ flex: 1 }}>
          <Text style={styles.headerTitle}>{tr('ข้อความ & ติดต่อ', 'Messages & Support')}</Text>
          <Text style={styles.headerSubtitle}>
            {tr(
              'แชทกับไรเดอร์ระหว่างส่งของ และติดต่อประสานงานกับแอดมิน',
              'Chat with your active rider or contact DUMRI support 24/7'
            )}
          </Text>
        </View>
        <SosHeaderButton />
      </View>

      {/* Modern Segmented Navigation Tabs */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{
          flexGrow: 0,
          backgroundColor: '#FFFFFF',
          borderBottomWidth: 1,
          borderBottomColor: '#F1F5F9',
        }}
        contentContainerStyle={styles.tabsRow}
      >
        <TouchableOpacity
          style={[styles.tabPill, activeTab === 'rider_chat' && styles.tabPillActive]}
          onPress={() => setActiveTab('rider_chat')}
          activeOpacity={0.8}
        >
          <Text style={{ fontSize: 15, marginRight: 6 }}>
            {activeOrders.length > 0 && activeOrders.every((o) => (o as any).delivery_mode === 'pickup')
              ? '🏪'
              : '🛵'}
          </Text>
          <Text
            style={[
              styles.tabPillText,
              activeTab === 'rider_chat' && styles.tabPillTextActive,
            ]}
          >
            {activeOrders.length > 0 && activeOrders.every((o) => (o as any).delivery_mode === 'pickup')
              ? tr('แชทกับร้านค้า', 'Store Chat')
              : tr('แชทกับไรเดอร์', 'Rider Chat')}
          </Text>
          {activeOrders.length > 0 && (
            <View style={styles.countBadge}>
              <Text style={styles.countBadgeText}>{activeOrders.length}</Text>
            </View>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabPill, activeTab === 'admin_chat' && styles.tabPillActive]}
          onPress={() => setActiveTab('admin_chat')}
          activeOpacity={0.8}
        >
          <Text style={{ fontSize: 15, marginRight: 6 }}>🎧</Text>
          <Text
            style={[
              styles.tabPillText,
              activeTab === 'admin_chat' && styles.tabPillTextActive,
            ]}
          >
            {tr('คุยกับแอดมิน', 'Support Chat')}
          </Text>
          {tickets.length > 0 && (
            <View style={[styles.countBadge, { backgroundColor: '#3B82F6' }]}>
              <Text style={styles.countBadgeText}>{tickets.length}</Text>
            </View>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.tabPill, activeTab === 'create_ticket' && styles.tabPillActive]}
          onPress={() => setActiveTab('create_ticket')}
          activeOpacity={0.8}
        >
          <Text
            style={[
              styles.tabPillText,
              activeTab === 'create_ticket' && styles.tabPillTextActive,
            ]}
          >
            {tr('+ แจ้งเรื่องใหม่', '+ New Issue')}
          </Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Main Content Area */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {/* ==================== TAB 1: แชทกับไรเดอร์ (ออเดอร์ที่ยังไม่จบงาน) ==================== */}
        {activeTab === 'rider_chat' && (
          <View style={{ gap: 14 }}>
            {loadingOrders ? (
              <View style={styles.emptyBox}>
                <ActivityIndicator size="small" color="#FACC15" />
                <Text style={[styles.emptySub, { marginTop: 10 }]}>
                  {tr('กำลังโหลดข้อมูลออเดอร์...', 'Loading active orders...')}
                </Text>
              </View>
            ) : activeOrders.length === 0 ? (
              <View style={styles.emptyBox}>
                <View style={styles.emptyIconCircle}>
                  <Text style={{ fontSize: 38 }}>🛵</Text>
                </View>
                <Text style={styles.emptyTitle}>
                  {tr('ไม่มีออเดอร์ที่อยู่ระหว่างจัดส่งในขณะนี้', 'No active deliveries right now')}
                </Text>
                <Text style={styles.emptySub}>
                  {rideEnabled
                    ? tr(
                        'เมื่อคุณสั่งอาหาร สินค้าร้านค้า เรียกรถ หรือส่งพัสดุ และมีไรเดอร์รับงานแล้ว หน้าต่างแชทเพื่อพูดคุยวิดีโอคอลกับไรเดอร์จะปรากฏขึ้นที่นี่ทันที',
                        'Once you place an order, ride, or express parcel and a rider accepts, live chat will appear right here.'
                      )
                    : tr(
                        'เมื่อคุณสั่งอาหาร สินค้าร้านค้า หรือส่งพัสดุ และมีไรเดอร์รับงานแล้ว หน้าต่างแชทเพื่อพูดคุยวิดีโอคอลกับไรเดอร์จะปรากฏขึ้นที่นี่ทันที',
                        'Once you order food, store items, or express parcel and a rider accepts, live chat appears here.'
                      )}
                </Text>

                <View style={styles.emptyQuickBtns}>
                  <TouchableOpacity
                    style={[styles.emptyActionBtn, { backgroundColor: '#111827' }]}
                    onPress={() => router.push('/(customer)')}
                    activeOpacity={0.85}
                  >
                    <Text style={[styles.emptyActionBtnText, { color: '#FACC15' }]}>
                      {tr('🍔 สั่งอาหารอร่อย', '🍔 Order Food')}
                    </Text>
                  </TouchableOpacity>

                  {rideEnabled && (
                    <TouchableOpacity
                      style={styles.emptyActionBtn}
                      onPress={() => router.push('/ride')}
                      activeOpacity={0.85}
                    >
                      <Text style={styles.emptyActionBtnText}>{tr('🚗 เรียกรถเดินทาง', '🚗 Book a Ride')}</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            ) : (
              activeOrders.map((order) => {
                const isSelfPickupOrder = (order as any).delivery_mode === 'pickup';
                const meta = getOrderDisplayMeta(order, language);
                const badge = getOrderStatusBadge(
                  order.status,
                  meta.vehicleTileType,
                  language,
                  isSelfPickupOrder
                );
                const hasAssignedRider = Boolean(order.rider_id);
                const riderName = !isSelfPickupOrder && hasAssignedRider
                  ? (order as any).rider_name ||
                    (meta.vehicleTileType === 'car'
                      ? tr('คนขับ Dumri Car', 'Dumri Car Driver')
                      : tr('คนขับ/ไรเดอร์ ดำริ', 'DUMRI Rider'))
                  : tr('กำลังจัดสรรไรเดอร์...', 'Assigning rider...');
                const riderPhone = (order as any).rider_phone || '';
                const riderPlate = hasAssignedRider ? (order as any).rider_plate || '-' : '';

                return (
                  <View key={order.id} style={styles.riderOrderCard}>
                    {/* Header info */}
                    <View style={styles.cardHeaderRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text style={styles.orderTypeTag}>
                          {isSelfPickupOrder ? tr('รับเองที่ร้าน', 'Self Pick-up') : meta.typeTag}
                        </Text>
                        <Text style={styles.orderNumberText}>
                          #{order.order_no || order.id}
                        </Text>
                      </View>
                      <View style={[styles.statusBadgePill, { backgroundColor: badge.bg }]}>
                        <Text style={[styles.statusBadgeText, { color: badge.text }]}>
                          {badge.label}
                        </Text>
                      </View>
                    </View>

                    {/* Shop & Destination */}
                    <View style={styles.routeRow}>
                      <Text style={styles.shopNameText} numberOfLines={1}>
                        {meta.shopEmoji} {order.shop_name || tr('ร้านค้าพาร์ทเนอร์', 'Partner Store')}
                      </Text>
                      <Text style={styles.destText} numberOfLines={1}>
                        {isSelfPickupOrder
                          ? tr('🛍️ รับอาหารด้วยตนเองที่หน้าร้าน (Self Pick-up)', '🛍️ Self Pick-up directly at the store')
                          : tr(
                              `📍 ส่งที่: ${order.delivery_address || 'ที่อยู่ของคุณ'} (${order.distance_km ?? 0} กม.)`,
                              `📍 Deliver to: ${order.delivery_address || 'Your address'} (${order.distance_km ?? 0} km)`
                            )}
                      </Text>
                    </View>

                    {isSelfPickupOrder ? (
                      <>
                        {/* Store Contact Strip for Self-Pickup (No Rider UI) */}
                        <View style={styles.riderInfoStrip}>
                          <View style={[styles.riderAvatarCircle, { backgroundColor: '#DCFCE7' }]}>
                            <Text style={{ fontSize: 20 }}>🏪</Text>
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.riderNameText}>
                              {order.shop_name || tr('ร้านค้าพาร์ทเนอร์', 'Partner Store')}
                            </Text>
                            <Text style={styles.riderSubText}>
                              {tr(
                                'ออเดอร์รับเองที่ร้าน — แชทหรือโทรติดต่อร้านค้าได้โดยตรง',
                                'Self Pick-up order — chat or call the store directly'
                              )}
                            </Text>
                          </View>
                          <TouchableOpacity
                            style={styles.callCircleBtn}
                            onPress={() => void initiateShopCall(order)}
                            activeOpacity={0.8}
                            accessibilityLabel={tr('โทรหาร้านค้า', 'Call store')}
                          >
                            <CleanLineIcon name="phone" size={17} color="#475569" />
                          </TouchableOpacity>
                        </View>

                        <View style={styles.cardActionRow}>
                          {Number(order.merchant_id) > 0 && (
                            <TouchableOpacity
                              style={styles.openChatMainBtn}
                              onPress={() =>
                                router.push(`/chat?orderId=${order.id}&target=merchant` as any)
                              }
                              activeOpacity={0.85}
                            >
                              <Text style={styles.openChatMainBtnText}>
                                {tr('💬 แชทกับร้านค้า', '💬 Chat Store')}
                              </Text>
                            </TouchableOpacity>
                          )}

                          {Number(order.merchant_id) > 0 && (
                            <TouchableOpacity
                              style={styles.viewMapSubBtn}
                              onPress={() => void initiateShopCall(order)}
                              activeOpacity={0.85}
                            >
                              <Text style={styles.viewMapSubBtnText}>
                                {tr('📞 โทรร้านค้า', '📞 Call Store')}
                              </Text>
                            </TouchableOpacity>
                          )}

                          <TouchableOpacity
                            style={styles.viewMapSubBtn}
                            onPress={() => router.push(`/order?id=${order.id}`)}
                            activeOpacity={0.85}
                          >
                            <Text style={styles.viewMapSubBtnText}>
                              {tr('🛍️ ออเดอร์', '🛍️ Order')}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </>
                    ) : (
                      <>
                        {/* Rider Contact Strip */}
                        <View style={styles.riderInfoStrip}>
                          <View style={[styles.riderAvatarCircle, { overflow: 'hidden' }]}>
                            {(order as any).rider_avatar_url ? (
                              <Image
                                source={{ uri: (order as any).rider_avatar_url }}
                                style={{ width: 40, height: 40, borderRadius: 20 }}
                                resizeMode="cover"
                              />
                            ) : (
                              <ServiceTileSvgIcon type={meta.vehicleTileType} size={24} />
                            )}
                          </View>
                          <View style={{ flex: 1 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                              <Text style={styles.riderNameText}>{riderName}</Text>
                              {riderPlate ? <Text style={styles.riderPlateText}>({riderPlate})</Text> : null}
                            </View>
                            <Text style={styles.riderSubText}>
                              {!hasAssignedRider
                                ? tr(
                                    'รอไรเดอร์รับงาน — ระหว่างนี้แชทหรือโทรหาร้านค้าได้ทันที',
                                    'Waiting for a rider — you can chat or call the store now'
                                  )
                                : tr(`${meta.driverLabel}ประจำออเดอร์นี้ แชทหรือโทรติดต่อได้ตลอดเวลา`, `Assigned ${meta.driverLabel} — chat or call anytime`)}
                            </Text>
                          </View>

                          <TouchableOpacity
                            style={styles.callCircleBtn}
                            onPress={() => initiateRiderCall(order)}
                            activeOpacity={0.8}
                            accessibilityLabel={tr('โทรหาไรเดอร์', 'Call rider')}
                          >
                            <CleanLineIcon name="phone" size={17} color="#475569" />
                          </TouchableOpacity>
                        </View>

                        {/* Action Buttons */}
                        <View style={styles.cardActionRow}>
                          <TouchableOpacity
                            style={styles.openChatMainBtn}
                            onPress={() => openRiderChat(order)}
                            activeOpacity={0.85}
                          >
                            <Text style={styles.openChatMainBtnText}>{tr('💬 แชทไรเดอร์', '💬 Chat Rider')}</Text>
                          </TouchableOpacity>

                          {Number(order.merchant_id) > 0 && (
                            <TouchableOpacity
                              style={styles.viewMapSubBtn}
                              onPress={() => router.push(`/chat?orderId=${order.id}&target=merchant` as any)}
                              activeOpacity={0.85}
                            >
                              <Text style={styles.viewMapSubBtnText}>{tr('💬 แชทร้าน', '💬 Chat Store')}</Text>
                            </TouchableOpacity>
                          )}
                        </View>

                        <View style={[styles.cardActionRow, { marginTop: 8 }]}>
                          {Number(order.merchant_id) > 0 && (
                            <TouchableOpacity
                              style={styles.viewMapSubBtn}
                              onPress={() => void initiateShopCall(order)}
                              activeOpacity={0.85}
                            >
                              <Text style={styles.viewMapSubBtnText}>{tr('📞 โทรร้านค้า', '📞 Call Store')}</Text>
                            </TouchableOpacity>
                          )}

                          <TouchableOpacity
                            style={styles.viewMapSubBtn}
                            onPress={() => void initiateRiderCall(order)}
                            activeOpacity={0.85}
                          >
                            <Text style={styles.viewMapSubBtnText}>{tr('📞 โทรไรเดอร์', '📞 Call Rider')}</Text>
                          </TouchableOpacity>

                          <TouchableOpacity
                            style={styles.viewMapSubBtn}
                            onPress={() => router.push(`/order?id=${order.id}`)}
                            activeOpacity={0.85}
                          >
                            <Text style={styles.viewMapSubBtnText}>{tr('🗺️ ออเดอร์', '🗺️ Order')}</Text>
                          </TouchableOpacity>
                        </View>
                      </>
                    )}
                  </View>
                );
              })
            )}
          </View>
        )}

        {/* ==================== TAB 2: คุยกับแอดมิน (แจ้งเรื่องต่างๆ & ดูแลลูกค้า 24 ชม.) ==================== */}
        {activeTab === 'admin_chat' && (
          <View style={{ gap: 14 }}>
            {/* Admin Support Channel Banner */}
            <View style={styles.adminBannerCard}>
              <View style={styles.adminBannerIconCircle}>
                <Text style={{ fontSize: 26 }}>🎧</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.adminBannerTitle}>
                  {tr('ศูนย์ดูแลลูกค้า ดัมริ (แอดมิน 24 ชม.)', 'DUMRI Customer Support (24/7)')}
                </Text>
                <Text style={styles.adminBannerDesc}>
                  {tr(
                    'คุณสามารถปรึกษาปัญหาการสั่งซื้อ แจ้งเรื่องร้องเรียน ติดตามสถานะเงินคืน หรือคุยสอบถามกับทีมงานได้โดยตรง',
                    'Get help with orders, submit feedback, track refunds, or chat directly with our team.'
                  )}
                </Text>
              </View>
            </View>

            <TouchableOpacity
              style={{
                backgroundColor: '#FEF9C3',
                borderWidth: 1.2,
                borderColor: '#FACC15',
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
              onPress={() => router.push('/user-guide?app=customer' as any)}
              activeOpacity={0.85}
            >
              <Text style={{ fontSize: 12.5, color: '#854D0E', ...makeFontStyle('800'), flex: 1 }}>
                {tr(
                  '📖 เปิดคู่มือภาพสอนใช้งานแอป Dumri ทุกหน้า',
                  '📖 Open Visual User Guide (All 12 Screens)'
                )}
              </Text>
              <Text style={{ fontSize: 14, color: '#854D0E', ...makeFontStyle('900') }}>→</Text>
            </TouchableOpacity>

            {/* List of Tickets / Issues */}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
              <Text style={styles.sectionHeaderTitle}>
                {tr(`เรื่องที่คุณแจ้งไว้ (${tickets.length})`, `Your Support Tickets (${tickets.length})`)}
              </Text>
              <TouchableOpacity
                onPress={() => setActiveTab('create_ticket')}
                activeOpacity={0.7}
              >
                <Text style={styles.newTicketLinkText}>{tr('+ แจ้งปัญหาใหม่', '+ New Ticket')}</Text>
              </TouchableOpacity>
            </View>

            {loadingTickets && tickets.length === 0 ? (
              <View style={styles.emptyBox}>
                <ActivityIndicator size="small" color="#FACC15" />
                <Text style={[styles.emptySub, { marginTop: 10 }]}>
                  {tr('กำลังโหลดรายการแจ้งปัญหา...', 'Loading your support tickets...')}
                </Text>
              </View>
            ) : tickets.length === 0 ? (
              <View style={styles.emptyBox}>
                <View style={[styles.emptyIconCircle, { backgroundColor: '#EFF6FF' }]}>
                  <Text style={{ fontSize: 34 }}>💬</Text>
                </View>
                <Text style={styles.emptyTitle}>{tr('ยังไม่มีประวัติการแจ้งปัญหา', 'No support tickets yet')}</Text>
                <Text style={styles.emptySub}>
                  {tr(
                    'หากพบปัญหาเรื่องอาหารผิด จัดส่งล่าช้า หรือต้องการความช่วยเหลือ สามารถกดปุ่ม "+ แจ้งปัญหาใหม่" เพื่อเปิดแชทกับทีมงานได้ทันที',
                    'If you have an issue with an order or delivery, tap "+ New Issue" to start a chat with our support team.'
                  )}
                </Text>
                <TouchableOpacity
                  style={[styles.emptyActionBtn, { backgroundColor: '#FACC15', marginTop: 14 }]}
                  onPress={() => setActiveTab('create_ticket')}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.emptyActionBtnText, { color: '#111827' }]}>
                    {tr('+ แจ้งปัญหาใหม่กับแอดมิน', '+ Contact Support')}
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              tickets.map((tk) => {
                const isResolved = tk.status === 'resolved' || tk.status === 'closed';
                const hasAdminMessage = tk.messages && tk.messages.some((m) => m.sender_role === 'admin');

                return (
                  <TouchableOpacity
                    key={tk.id}
                    style={styles.ticketCard}
                    onPress={() => openTicketModal(tk)}
                    activeOpacity={0.85}
                  >
                    <View style={styles.ticketTopRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.ticketCodeText}>
                          {tk.ticket_code} {tk.order_no ? `• ${tr('ออเดอร์', 'Order')} #${tk.order_no}` : ''}
                        </Text>
                        <Text style={styles.ticketSubjectText}>{tk.subject}</Text>
                      </View>
                      <View
                        style={[
                          styles.ticketStatusPill,
                          { backgroundColor: isResolved ? '#DCFCE7' : '#FEF3C7' },
                        ]}
                      >
                        <Text
                          style={[
                            styles.ticketStatusText,
                            { color: isResolved ? '#15803D' : '#B45309' },
                          ]}
                        >
                          {language === 'en'
                            ? COMPLAINT_STATUS_EN[tk.status] || getComplaintStatusLabel(tk.status)
                            : getComplaintStatusLabel(tk.status)}
                        </Text>
                      </View>
                    </View>

                    <Text style={styles.ticketDescText} numberOfLines={2}>
                      {tk.detail}
                    </Text>

                    <View style={styles.ticketBottomRow}>
                      <Text style={styles.ticketMetaText}>
                        {tr('หมวดหมู่: ', 'Category: ')}
                        {language === 'en'
                          ? COMPLAINT_CATEGORY_EN[tk.category] || getComplaintCategoryLabel(tk.category)
                          : getComplaintCategoryLabel(tk.category)}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        {hasAdminMessage && (
                          <View style={styles.adminRepliedBadge}>
                            <Text style={styles.adminRepliedBadgeText}>{tr('แอดมินตอบแล้ว', 'Replied')}</Text>
                          </View>
                        )}
                        <Text style={styles.ticketActionBtnText}>{tr('แชทคุยต่อ ›', 'Open Chat ›')}</Text>
                      </View>
                    </View>
                  </TouchableOpacity>
                );
              })
            )}
          </View>
        )}

        {/* ==================== TAB 3: + แจ้งเรื่องใหม่ ==================== */}
        {activeTab === 'create_ticket' && (
          <View style={styles.formCard}>
            <Text style={styles.formSectionTitle}>{tr('กรอกข้อมูลแจ้งปัญหาหรือร้องเรียน', 'Report an Issue')}</Text>
            <Text style={styles.formSectionSub}>
              {tr(
                'ทีมแอดมินประจำพื้นที่ได้รับข้อมูลแล้วจะเร่งตรวจสอบและตอบกลับผ่านห้องแชททันที',
                'Our local support team will review your report and reply in chat right away.'
              )}
            </Text>

            {/* Category selection (Rule #53 Compact Dropdown) */}
            <CompactSelectDropdown
              label={tr('เลือกหมวดหมู่ปัญหา', 'Select Issue Category')}
              title={tr('เลือกหมวดหมู่ปัญหา', 'Select Issue Category')}
              options={CATEGORIES.map((cat) => ({
                label:
                  language === 'en'
                    ? COMPLAINT_CATEGORY_EN[cat] || getComplaintCategoryLabel(cat)
                    : getComplaintCategoryLabel(cat),
                value: cat,
              }))}
              value={category}
              onSelect={(v) => setCategory(v as ComplaintCategory)}
              style={{ marginBottom: 14 }}
            />

            {/* Order selection (CompactSelectDropdown — Rule #53) */}
            {userOrders.length > 0 && (
              <CompactSelectDropdown
                label={tr('ออเดอร์ที่เกี่ยวข้อง (เลือกออเดอร์ที่มีปัญหา)', 'Related Order (optional)')}
                title={tr('เลือกออเดอร์ที่เกี่ยวข้อง', 'Select Related Order')}
                value={selectedOrderId === null ? 'none' : String(selectedOrderId)}
                options={[
                  {
                    value: 'none',
                    label: tr('เรื่องทั่วไป (ไม่ระบุออเดอร์)', 'General Inquiry (No specific order)'),
                  },
                  ...userOrders.map((ord) => ({
                    value: String(ord.id),
                    label:
                      (ord.order_type as string) === 'laundry'
                        ? `🧺 #${ord.order_no || ord.id} • ${ord.shop_name}`
                        : `#${ord.order_no || ord.id} • ${ord.shop_name}`,
                  })),
                ]}
                onSelect={(val) => {
                  setSelectedOrderId(val === 'none' ? null : Number(val));
                }}
                style={{ marginBottom: 14 }}
              />
            )}

            {/* Subject */}
            <Text style={styles.formLabel}>{tr('หัวข้อเรื่อง', 'Subject')}</Text>
            <TextInput
              style={styles.input}
              placeholder={tr('เช่น อาหารไม่ครบขาด 1 กล่อง, ไรเดอร์ส่งผิดบ้าน...', 'e.g. Missing item, wrong drop-off location...')}
              placeholderTextColor="#9CA3AF"
              value={subject}
              onChangeText={setSubject}
            />

            {/* Detail */}
            <Text style={styles.formLabel}>{tr('รายละเอียดที่พบ', 'Details')}</Text>
            <TextInput
              style={[styles.input, { height: 110, textAlignVertical: 'top' }]}
              multiline
              placeholder={tr(
                'ระบุรายละเอียดเพิ่มเติมเพื่อให้แอดมินประสานงานแก้ไขปัญหาและดำเนินการช่วยเหลือคุณได้อย่างรวดเร็ว...',
                'Describe the issue so our support team can resolve it quickly...'
              )}
              placeholderTextColor="#9CA3AF"
              value={detail}
              onChangeText={setDetail}
            />

            {/* Evidence Photo Attachment (Optional) */}
            <Text style={styles.formLabel}>{tr('แนบรูปภาพหลักฐาน (ไม่บังคับ)', 'Attach Evidence Photo (optional)')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <TouchableOpacity
                onPress={handlePickEvidencePhoto}
                disabled={uploadingEvidence || submitting}
                activeOpacity={0.85}
                style={{
                  flex: 1,
                  borderWidth: 1,
                  borderColor: evidencePhotoUrl ? '#22C55E' : '#CBD5E1',
                  borderStyle: 'dashed',
                  borderRadius: 12,
                  paddingVertical: 12,
                  paddingHorizontal: 14,
                  backgroundColor: evidencePhotoUrl ? '#F0FDF4' : '#F8FAFC',
                  alignItems: 'center',
                }}
              >
                {uploadingEvidence ? (
                  <ActivityIndicator size="small" color="#0F172A" />
                ) : (
                  <Text style={{ fontSize: 13, fontWeight: '700', color: evidencePhotoUrl ? '#15803D' : '#334155' }}>
                    {evidencePhotoUrl
                      ? tr('✅ แนบภาพหลักฐานแล้ว (แตะเพื่อเปลี่ยน)', '✅ Photo attached (tap to change)')
                      : tr('📷 ถ่ายรูป / เลือกรูปหลักฐานอาหารหรือสลิป', '📷 Take or pick an evidence photo')}
                  </Text>
                )}
              </TouchableOpacity>
              {evidencePhotoUrl ? (
                <TouchableOpacity onPress={() => setPreviewChatImageUrl(evidencePhotoUrl)} activeOpacity={0.85}>
                  <Image
                    source={{ uri: evidencePhotoUrl }}
                    style={{ width: 52, height: 52, borderRadius: 10, backgroundColor: '#E2E8F0' }}
                    resizeMode="cover"
                  />
                </TouchableOpacity>
              ) : null}
            </View>

            {/* Phone */}
            <Text style={styles.formLabel}>{tr('เบอร์โทรศัพท์ติดต่อกลับ', 'Callback Phone Number')}</Text>
            <TextInput
              style={styles.input}
              keyboardType="phone-pad"
              placeholder={tr('ระบุเบอร์โทรศัพท์ติดต่อกลับ', 'Enter contact phone number')}
              placeholderTextColor="#9CA3AF"
              value={contactPhone}
              onChangeText={setContactPhone}
            />

            <TouchableOpacity
              style={styles.submitYellowBtn}
              onPress={handleSubmitTicket}
              disabled={submitting}
              activeOpacity={0.85}
            >
              <Text style={styles.submitYellowText}>
                {submitting
                  ? tr('กำลังส่งเรื่องให้แอดมิน...', 'Submitting ticket...')
                  : tr('ส่งเรื่องให้แอดมินดำเนินการ', 'Submit Support Ticket')}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
      </KeyboardAvoidingView>

      {/* ==================== MODAL 1: LIVE RIDER CHAT MODAL ==================== */}
      <Modal
        visible={riderChatModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setRiderChatModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.chatModalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.chatModalContainer}>
            {/* Modal Top Bar */}
            <View style={styles.chatModalHeader}>
              <View style={styles.chatModalHeaderLeft}>
                <View style={[styles.chatRiderAvatar, { overflow: 'hidden' }]}>
                  {(selectedRiderOrder as any)?.rider_avatar_url ? (
                    <Image
                      source={{ uri: (selectedRiderOrder as any).rider_avatar_url }}
                      style={{ width: 44, height: 44, borderRadius: 22 }}
                      resizeMode="cover"
                    />
                  ) : (
                    <ServiceTileSvgIcon
                      type={getOrderDisplayMeta(selectedRiderOrder, language).vehicleTileType}
                      size={24}
                    />
                  )}
                </View>
                <View>
                  <Text style={styles.chatRiderName}>
                    {selectedRiderOrder?.rider_id
                      ? (selectedRiderOrder as any)?.rider_name ||
                        getOrderDisplayMeta(selectedRiderOrder, language).driverLabel
                      : tr('กำลังจัดสรรไรเดอร์...', 'Assigning rider...')}
                  </Text>
                  <Text style={styles.chatRiderSub}>
                    {tr('ออเดอร์', 'Order')} #{selectedRiderOrder?.order_no || selectedRiderOrder?.id}
                    {(selectedRiderOrder as any)?.rider_plate
                      ? ` • ${(selectedRiderOrder as any).rider_plate}`
                      : ''}
                  </Text>
                </View>
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <TouchableOpacity
                  style={styles.chatHeaderIconBtn}
                  onPress={() => {
                    setRiderChatModalVisible(false);
                    router.push(`/order?id=${selectedRiderOrder?.id}`);
                  }}
                  activeOpacity={0.8}
                  accessibilityLabel={tr('ดูบนแมพ', 'View on map')}
                >
                  <Text style={{ fontSize: 16 }}>🗺️</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.chatHeaderIconBtn}
                  onPress={() => initiateRiderCall(selectedRiderOrder)}
                  activeOpacity={0.8}
                  accessibilityLabel={tr('โทรหาไรเดอร์', 'Call rider')}
                >
                  <CleanLineIcon name="phone" size={17} color="#475569" />
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.chatHeaderCloseBtn}
                  onPress={() => setRiderChatModalVisible(false)}
                  activeOpacity={0.8}
                >
                  <Text style={styles.chatHeaderCloseText}>✕</Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* Quick Order Info Pill + Direct Real-Call Bar */}
            {selectedRiderOrder && (
              <>
                <View style={styles.chatOrderStatusBar}>
                  <Text style={styles.chatOrderStatusText}>
                    📍 {selectedRiderOrder.shop_name} → {selectedRiderOrder.delivery_address} (
                    {selectedRiderOrder.distance_km ?? 0} {tr('กม.', 'km')})
                  </Text>
                </View>
                <View
                  style={{
                    flexDirection: 'row',
                    gap: 8,
                    paddingHorizontal: 14,
                    paddingVertical: 8,
                    backgroundColor: '#F8FAFC',
                    borderBottomWidth: 1,
                    borderBottomColor: '#E2E8F0',
                  }}
                >
                  {Number(selectedRiderOrder.merchant_id) > 0 && (
                    <TouchableOpacity
                      style={{
                        flex: 1,
                        backgroundColor: '#FEF9C3',
                        borderWidth: 1,
                        borderColor: '#FACC15',
                        borderRadius: 10,
                        paddingVertical: 7,
                        alignItems: 'center',
                      }}
                      onPress={() => void initiateShopCall(selectedRiderOrder)}
                      activeOpacity={0.82}
                    >
                      <Text style={{ fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') }}>
                        {tr('📞 โทรร้านค้า', '📞 Call Store')}
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      backgroundColor: '#FEF9C3',
                      borderWidth: 1,
                      borderColor: '#FACC15',
                      borderRadius: 10,
                      paddingVertical: 7,
                      alignItems: 'center',
                    }}
                    onPress={() => void initiateRiderCall(selectedRiderOrder)}
                    activeOpacity={0.82}
                  >
                    <Text style={{ fontSize: 12.5, color: '#0F172A', ...makeFontStyle('700') }}>
                      {tr('📞 โทรไรเดอร์', '📞 Call Rider')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            )}

            {/* Message Bubble List */}
            {(() => {
              const hasModalRider = Boolean(selectedRiderOrder?.rider_id);
              return (
                <>
                  <ScrollView
                    style={styles.chatMessageScroll}
                    contentContainerStyle={{ padding: 16, gap: 10 }}
                    showsVerticalScrollIndicator={false}
                  >
                    {!hasModalRider ? (
                      <View
                        style={{
                          backgroundColor: '#FFFBEB',
                          borderWidth: 1,
                          borderColor: '#FCD34D',
                          borderRadius: 14,
                          padding: 16,
                          alignItems: 'center',
                          gap: 8,
                          marginTop: 12,
                        }}
                      >
                        <Text style={{ fontSize: 30 }}>🛵</Text>
                        <Text
                          style={{
                            fontSize: 14.5,
                            color: '#92400E',
                            textAlign: 'center',
                            ...makeFontStyle('800'),
                          }}
                        >
                          {tr('กำลังจัดสรรไรเดอร์...', 'Assigning a Rider...')}
                        </Text>
                        <Text
                          style={{
                            fontSize: 12.5,
                            color: '#78350F',
                            textAlign: 'center',
                            lineHeight: 18,
                          }}
                        >
                          {tr(
                            'ยังไม่มีไรเดอร์รับออเดอร์นี้ จึงยังส่งข้อความหาไรเดอร์ไม่ได้ เมื่อไรเดอร์รับงานแล้วจะแชทและโทรหาได้ทันที',
                            'No rider has accepted yet. Chat and calling will unlock once a rider accepts.'
                          )}
                        </Text>
                        {selectedRiderOrder?.id && Number(selectedRiderOrder.merchant_id) > 0 ? (
                          <TouchableOpacity
                            style={{
                              marginTop: 4,
                              backgroundColor: '#0F172A',
                              paddingHorizontal: 16,
                              paddingVertical: 10,
                              borderRadius: 10,
                            }}
                            onPress={() => {
                              const oid = selectedRiderOrder.id;
                              setRiderChatModalVisible(false);
                              router.push(`/chat?orderId=${oid}&target=merchant` as any);
                            }}
                            activeOpacity={0.85}
                          >
                            <Text style={{ color: '#FACC15', fontSize: 13, ...makeFontStyle('800') }}>
                              {tr('🏪 เปิดแชทกับร้านค้าแทน →', '🏪 Chat with Store Instead →')}
                            </Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    ) : null}
                    {riderChatMessages.map((msg) => {
                if (msg.sender === 'system') {
                  return (
                    <View key={msg.id} style={styles.systemBubble}>
                      <Text style={styles.systemBubbleText}>{msg.text}</Text>
                    </View>
                  );
                }

                const isMe = msg.sender === 'customer';
                const isFromMerchant = msg.sender === 'merchant';
                return (
                  <View
                    key={msg.id}
                    style={[
                      styles.chatBubbleRow,
                      isMe ? { justifyContent: 'flex-end' } : { justifyContent: 'flex-start' },
                    ]}
                  >
                    {!isMe && (
                      <View
                        style={[
                          styles.bubbleRiderIconCircle,
                          {
                            overflow: 'hidden',
                            width: 30,
                            height: 30,
                            borderRadius: 15,
                            backgroundColor: isFromMerchant ? '#DCFCE7' : '#FEF9C3',
                          },
                        ]}
                      >
                        {isFromMerchant ? (
                          <Text style={{ fontSize: 14 }}>🏪</Text>
                        ) : (selectedRiderOrder as any)?.rider_avatar_url ? (
                          <Image
                            source={{ uri: (selectedRiderOrder as any).rider_avatar_url }}
                            style={{ width: 30, height: 30, borderRadius: 15 }}
                            resizeMode="cover"
                          />
                        ) : (
                          <ServiceTileSvgIcon
                            type={getOrderDisplayMeta(selectedRiderOrder, language).vehicleTileType}
                            size={16}
                          />
                        )}
                      </View>
                    )}
                    <View
                      style={[
                        styles.chatBubble,
                        isMe ? styles.chatBubbleMe : styles.chatBubbleOther,
                      ]}
                    >
                      {!isMe && isFromMerchant ? (
                        <Text style={{ fontSize: 10.5, color: '#15803D', marginBottom: 2, ...makeFontStyle('700') }}>
                          {msg.sender_name} ({tr('ร้านค้า', 'Store')})
                        </Text>
                      ) : null}
                      {msg.image_url ? (
                        <TouchableOpacity
                          onPress={() => setPreviewChatImageUrl(msg.image_url || null)}
                          activeOpacity={0.9}
                          style={{ marginBottom: msg.text ? 6 : 0 }}
                        >
                          <Image
                            source={{ uri: msg.image_url }}
                            style={{
                              width: 196,
                              height: 196,
                              borderRadius: 10,
                              backgroundColor: '#E2E8F0',
                            }}
                            resizeMode="cover"
                          />
                        </TouchableOpacity>
                      ) : null}
                      {msg.text ? (
                        <Text
                          style={[
                            styles.chatBubbleText,
                            isMe ? styles.chatBubbleTextMe : styles.chatBubbleTextOther,
                          ]}
                        >
                          {msg.text}
                        </Text>
                      ) : null}
                      <Text
                        style={[
                          styles.chatBubbleTime,
                          isMe ? styles.chatBubbleTimeMe : styles.chatBubbleTimeOther,
                        ]}
                      >
                        {msg.time_label}
                      </Text>
                    </View>
                    {isMe && (
                      <View
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: 15,
                          overflow: 'hidden',
                          backgroundColor: '#DBEAFE',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderWidth: 1,
                          borderColor: '#E2E8F0',
                        }}
                      >
                        {profile?.avatar_url ? (
                          <Image
                            source={{ uri: profile.avatar_url }}
                            style={{ width: 30, height: 30, borderRadius: 15 }}
                            resizeMode="cover"
                          />
                        ) : (
                          <Text style={{ fontSize: 12, color: '#0F172A', ...makeFontStyle('800') }}>
                            {(activeUserName || 'C').trim().slice(0, 1).toUpperCase()}
                          </Text>
                        )}
                      </View>
                    )}
                  </View>
                );
              })}
            </ScrollView>

            {/* Quick Replies Row (only enabled once a rider is assigned) */}
            {hasModalRider ? (
              <View style={styles.quickRepliesWrap}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, paddingHorizontal: 14 }}
                >
                  {RIDER_QUICK_REPLIES.map((qr) => {
                    const label = tr(qr, RIDER_QUICK_REPLIES_EN[qr] || qr);
                    return (
                      <TouchableOpacity
                        key={qr}
                        style={[styles.quickReplyChip, riderChatSending && { opacity: 0.5 }]}
                        onPress={() => handleSendRiderMessage(label)}
                        disabled={riderChatSending}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.quickReplyText}>{label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            {/* Chat Input Bar */}
            <View style={[styles.chatInputBar, { paddingBottom: sheetBottomPad }]}>
              <TouchableOpacity
                style={[
                  {
                    width: 40,
                    height: 40,
                    borderRadius: 20,
                    backgroundColor: '#F1F5F9',
                    alignItems: 'center',
                    justifyContent: 'center',
                  },
                  !hasModalRider && { opacity: 0.4 },
                ]}
                onPress={handleSendRiderPhoto}
                disabled={uploadingRiderPhoto || !selectedRiderOrder || !hasModalRider}
                activeOpacity={0.8}
                accessibilityLabel={tr('แนบรูปภาพ', 'Attach photo')}
              >
                {uploadingRiderPhoto ? (
                  <ActivityIndicator size="small" color="#0F172A" />
                ) : (
                  <Text style={{ fontSize: 18 }}>📷</Text>
                )}
              </TouchableOpacity>
              <TextInput
                style={[
                  styles.chatTextInput,
                  !hasModalRider && { backgroundColor: '#F1F5F9', color: '#94A3B8' },
                ]}
                placeholder={
                  hasModalRider
                    ? tr('พิมพ์ข้อความถึงไรเดอร์...', 'Type a message to your rider...')
                    : tr('รอไรเดอร์รับงานก่อนส่งข้อความ...', 'Waiting for rider to accept...')
                }
                placeholderTextColor="#9CA3AF"
                value={riderChatInput}
                onChangeText={setRiderChatInput}
                onSubmitEditing={() => handleSendRiderMessage()}
                editable={hasModalRider}
              />
              <TouchableOpacity
                style={[
                  styles.chatSendBtn,
                  (!riderChatInput.trim() || !hasModalRider) && { opacity: 0.5 },
                ]}
                onPress={() => handleSendRiderMessage()}
                disabled={!riderChatInput.trim() || riderChatSending || !hasModalRider}
                activeOpacity={0.8}
              >
                {riderChatSending ? (
                  <ActivityIndicator size="small" color="#111827" />
                ) : (
                  <Text style={styles.chatSendBtnIcon}>➤</Text>
                )}
              </TouchableOpacity>
            </View>
                </>
              );
            })()}
          </View>

          {previewChatImageUrl ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  zIndex: 9999,
                  backgroundColor: 'rgba(0,0,0,0.92)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 16,
                },
              ]}
            >
              <TouchableOpacity
                style={{
                  position: 'absolute',
                  top: 48,
                  right: 20,
                  zIndex: 10,
                  backgroundColor: 'rgba(255,255,255,0.2)',
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 999,
                }}
                onPress={() => setPreviewChatImageUrl(null)}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 13, ...makeFontStyle('700') }}>
                  ✕ {tr('ปิด', 'Close')}
                </Text>
              </TouchableOpacity>
              <Image
                source={{ uri: previewChatImageUrl }}
                style={{ width: '100%', height: '80%' }}
                resizeMode="contain"
              />
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Modal>

      {/* ==================== MODAL 2: TICKET THREAD / ADMIN CHAT MODAL ==================== */}
      <Modal
        visible={Boolean(previewChatImageUrl) && !riderChatModalVisible && !ticketReplyModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewChatImageUrl(null)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: 'rgba(0,0,0,0.92)',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
        >
          <TouchableOpacity
            style={{
              position: 'absolute',
              top: 48,
              right: 20,
              zIndex: 10,
              backgroundColor: 'rgba(255,255,255,0.2)',
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 999,
            }}
            onPress={() => setPreviewChatImageUrl(null)}
          >
            <Text style={{ color: '#FFFFFF', fontSize: 13, ...makeFontStyle('700') }}>
              ✕ {tr('ปิด', 'Close')}
            </Text>
          </TouchableOpacity>
          {previewChatImageUrl ? (
            <Image
              source={{ uri: previewChatImageUrl }}
              style={{ width: '100%', height: '80%' }}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>

      <Modal
        visible={ticketReplyModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setTicketReplyModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.chatModalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.chatModalContainer}>
            {/* Modal Top Bar */}
            <View style={styles.chatModalHeader}>
              <View style={styles.chatModalHeaderLeft}>
                <View style={[styles.chatRiderAvatar, { backgroundColor: '#DBEAFE' }]}>
                  <Text style={{ fontSize: 20 }}>🎧</Text>
                </View>
                <View>
                  <Text style={styles.chatRiderName}>
                    {selectedTicket?.subject || tr('เรื่องที่แจ้ง', 'Support Ticket')}
                  </Text>
                  <Text style={styles.chatRiderSub}>
                    {selectedTicket?.ticket_code} •{' '}
                    {selectedTicket
                      ? language === 'en'
                        ? COMPLAINT_STATUS_EN[selectedTicket.status] ||
                          getComplaintStatusLabel(selectedTicket.status)
                        : getComplaintStatusLabel(selectedTicket.status)
                      : ''}
                  </Text>
                </View>
              </View>

              <TouchableOpacity
                style={styles.chatHeaderCloseBtn}
                onPress={() => setTicketReplyModalVisible(false)}
                activeOpacity={0.8}
              >
                <Text style={styles.chatHeaderCloseText}>✕</Text>
              </TouchableOpacity>
            </View>

            {/* Ticket details summary banner */}
            {selectedTicket && (
              <View style={styles.ticketBannerStrip}>
                <Text style={styles.ticketBannerText}>
                  {tr('📋 รายละเอียด: ', '📋 Details: ')}{selectedTicket.detail}
                </Text>
                {Array.isArray(selectedTicket.images) && selectedTicket.images.length > 0 && (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, marginTop: 8 }}>
                    {selectedTicket.images.map((imgUrl, idx) => (
                      <TouchableOpacity
                        key={`${selectedTicket.id}-ev-${idx}`}
                        onPress={() => setPreviewChatImageUrl(imgUrl)}
                        activeOpacity={0.85}
                      >
                        <Image
                          source={{ uri: imgUrl }}
                          style={{ width: 64, height: 64, borderRadius: 8, backgroundColor: '#E2E8F0' }}
                          resizeMode="cover"
                        />
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                )}
                {selectedTicket.resolution && (
                  <Text style={[styles.ticketBannerText, { color: '#16A34A', marginTop: 4 }]}>
                    {tr('✓ คำตอบจากแอดมิน: ', '✓ Support Reply: ')}{selectedTicket.resolution}
                  </Text>
                )}
              </View>
            )}

            {/* Messages Scroll (hide admin internal notes from reporter) */}
            <ScrollView
              style={styles.chatMessageScroll}
              contentContainerStyle={{ padding: 16, gap: 10 }}
              showsVerticalScrollIndicator={false}
            >
              {(selectedTicket?.messages || [])
                .filter((m) => !m.is_internal)
                .map((m) => {
                const isMe = m.sender_role === 'customer';
                return (
                  <View
                    key={m.id}
                    style={[
                      styles.chatBubbleRow,
                      isMe ? { justifyContent: 'flex-end' } : { justifyContent: 'flex-start' },
                    ]}
                  >
                    {!isMe && (
                      <View style={[styles.bubbleRiderIconCircle, { backgroundColor: '#DBEAFE' }]}>
                        <Text style={{ fontSize: 13 }}>🎧</Text>
                      </View>
                    )}
                    <View
                      style={[
                        styles.chatBubble,
                        isMe ? styles.chatBubbleMe : styles.chatBubbleOther,
                      ]}
                    >
                      <Text style={styles.chatBubbleSenderName}>
                        {m.sender_name || (isMe ? tr('คุณ', 'You') : tr('แอดมิน', 'Support'))}
                      </Text>
                      <Text
                        style={[
                          styles.chatBubbleText,
                          isMe ? styles.chatBubbleTextMe : styles.chatBubbleTextOther,
                        ]}
                      >
                        {m.message}
                      </Text>
                      <Text
                        style={[
                          styles.chatBubbleTime,
                          isMe ? styles.chatBubbleTimeMe : styles.chatBubbleTimeOther,
                        ]}
                      >
                        {m.created_at
                          ? new Date(m.created_at).toLocaleTimeString(
                              language === 'en' ? 'en-US' : 'th-TH',
                              { hour: '2-digit', minute: '2-digit' }
                            )
                          : ''}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </ScrollView>

            {/* Reply Input Bar (locked once case is resolved/rejected/closed) */}
            {selectedTicket && ['resolved', 'rejected', 'closed'].includes(selectedTicket.status) ? (
              <View
                style={[
                  styles.chatInputBar,
                  { paddingBottom: sheetBottomPad, justifyContent: 'center', backgroundColor: '#F8FAFC' },
                ]}
              >
                <Text style={{ fontSize: 12.5, color: '#64748B', fontWeight: '700' }}>
                  {tr(
                    '🔒 เคสนี้ปิดเรื่องแล้ว หากพบปัญหาใหม่กรุณาเปิดเรื่องใหม่ในแท็บ "+ แจ้งเรื่องใหม่"',
                    '🔒 This case is closed. Please open a new ticket for another issue.'
                  )}
                </Text>
              </View>
            ) : (
              <View style={[styles.chatInputBar, { paddingBottom: sheetBottomPad }]}>
                <TextInput
                  style={styles.chatTextInput}
                  placeholder={tr('พิมพ์ข้อความคุยกับแอดมิน...', 'Type a message to support...')}
                  placeholderTextColor="#9CA3AF"
                  value={ticketReplyInput}
                  onChangeText={setTicketReplyInput}
                  onSubmitEditing={handleSendTicketReply}
                />
                <TouchableOpacity
                  style={[
                    styles.chatSendBtn,
                    !ticketReplyInput.trim() && { opacity: 0.5 },
                  ]}
                  onPress={handleSendTicketReply}
                  disabled={!ticketReplyInput.trim() || ticketReplySending}
                  activeOpacity={0.8}
                >
                  {ticketReplySending ? (
                    <ActivityIndicator size="small" color="#111827" />
                  ) : (
                    <Text style={styles.chatSendBtnIcon}>➤</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>

          {previewChatImageUrl ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  zIndex: 9999,
                  backgroundColor: 'rgba(0,0,0,0.92)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 16,
                },
              ]}
            >
              <TouchableOpacity
                style={{
                  position: 'absolute',
                  top: 48,
                  right: 20,
                  zIndex: 10,
                  backgroundColor: 'rgba(255,255,255,0.2)',
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 999,
                }}
                onPress={() => setPreviewChatImageUrl(null)}
              >
                <Text style={{ color: '#FFFFFF', fontSize: 13, ...makeFontStyle('700') }}>
                  ✕ {tr('ปิด', 'Close')}
                </Text>
              </TouchableOpacity>
              <Image
                source={{ uri: previewChatImageUrl }}
                style={{ width: '100%', height: '80%' }}
                resizeMode="contain"
              />
            </View>
          ) : null}
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  topHeader: {
    paddingHorizontal: 20,
    paddingTop: Platform.OS === 'web' ? 16 : 10,
    paddingBottom: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerTitle: {
    fontSize: 22,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  headerSubtitle: {
    fontSize: 12.5,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  tabPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  tabPillActive: {
    backgroundColor: '#FACC15',
  },
  tabPillText: {
    fontSize: 13,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  tabPillTextActive: {
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  countBadge: {
    marginLeft: 6,
    backgroundColor: '#EF4444',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
  },
  countBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    ...makeFontStyle('900', 'inter'),
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    paddingBottom: 100,
  },
  riderOrderCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 3,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  orderTypeTag: {
    fontSize: 12.5,
    color: '#475569',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    ...makeFontStyle('700'),
  },
  orderNumberText: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  statusBadgePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusBadgeText: {
    fontSize: 12,
    ...makeFontStyle('800'),
  },
  routeRow: {
    marginBottom: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 10,
  },
  shopNameText: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  destText: {
    fontSize: 12.5,
    color: '#64748B',
    ...makeFontStyle('500'),
  },
  riderInfoStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FEF9C3',
    borderRadius: 14,
    padding: 10,
    marginBottom: 12,
    gap: 10,
  },
  riderAvatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  riderNameText: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  riderPlateText: {
    fontSize: 12,
    color: '#475569',
    ...makeFontStyle('600'),
  },
  riderSubText: {
    fontSize: 11.5,
    color: '#713F12',
    marginTop: 2,
    lineHeight: 16,
    ...makeFontStyle('500'),
  },
  callCircleBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 2,
    elevation: 1,
  },
  cardActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  openChatMainBtn: {
    flex: 1,
    backgroundColor: '#FACC15',
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  openChatMainBtnText: {
    fontSize: 13.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  viewMapSubBtn: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewMapSubBtnText: {
    fontSize: 13,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  adminBannerCard: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    gap: 14,
  },
  adminBannerIconCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  adminBannerTitle: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800'),
    marginBottom: 4,
  },
  adminBannerDesc: {
    fontSize: 12.5,
    color: '#64748B',
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  sectionHeaderTitle: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  newTicketLinkText: {
    fontSize: 13,
    color: '#2563EB',
    ...makeFontStyle('700'),
  },
  ticketCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  ticketTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 6,
  },
  ticketCodeText: {
    fontSize: 12,
    color: '#64748B',
    ...makeFontStyle('700'),
    marginBottom: 2,
  },
  ticketSubjectText: {
    fontSize: 14.5,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  ticketStatusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  ticketStatusText: {
    fontSize: 11.5,
    ...makeFontStyle('800'),
  },
  ticketDescText: {
    fontSize: 13,
    color: '#475569',
    lineHeight: 18,
    marginBottom: 10,
  },
  ticketBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 8,
  },
  ticketMetaText: {
    fontSize: 12,
    color: '#94A3B8',
    ...makeFontStyle('600'),
  },
  adminRepliedBadge: {
    backgroundColor: '#DBEAFE',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
  },
  adminRepliedBadgeText: {
    fontSize: 11,
    color: '#1D4ED8',
    ...makeFontStyle('700'),
  },
  ticketActionBtnText: {
    fontSize: 13,
    color: '#2563EB',
    ...makeFontStyle('800'),
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 28,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  emptyIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  emptyTitle: {
    fontSize: 16,
    color: '#0F172A',
    textAlign: 'center',
    marginBottom: 6,
    ...makeFontStyle('800'),
  },
  emptySub: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 20,
    maxWidth: 320,
  },
  emptyQuickBtns: {
    width: '100%',
    gap: 8,
    marginTop: 20,
  },
  emptyActionBtn: {
    backgroundColor: '#F1F5F9',
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyActionBtnText: {
    fontSize: 13.5,
    color: '#1E293B',
    ...makeFontStyle('800'),
  },
  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  formSectionTitle: {
    fontSize: 16,
    color: '#0F172A',
    ...makeFontStyle('800'),
    marginBottom: 2,
  },
  formSectionSub: {
    fontSize: 12.5,
    color: '#64748B',
    marginBottom: 16,
  },
  formLabel: {
    fontSize: 13.5,
    color: '#0F172A',
    marginBottom: 8,
    ...makeFontStyle('700'),
  },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: '#F1F5F9',
  },
  catChipActive: {
    backgroundColor: '#FEF08A',
    borderWidth: 1,
    borderColor: '#FACC15',
  },
  catChipText: {
    fontSize: 12.5,
    color: '#334155',
    ...makeFontStyle('600'),
  },
  catChipTextActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    color: '#0F172A',
    marginBottom: 16,
  },
  submitYellowBtn: {
    backgroundColor: '#FACC15',
    paddingVertical: 15,
    borderRadius: 16,
    alignItems: 'center',
    marginTop: 6,
  },
  submitYellowText: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
  /* ==================== CHAT MODAL STYLES ==================== */
  chatModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  chatModalContainer: {
    backgroundColor: '#F8FAFC',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    height: 600,
  },
  chatModalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  chatModalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  chatRiderAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatRiderName: {
    fontSize: 15,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  chatRiderSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 1,
    ...makeFontStyle('500'),
  },
  chatHeaderIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatHeaderCloseBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatHeaderCloseText: {
    fontSize: 16,
    color: '#475569',
    ...makeFontStyle('800'),
  },
  chatOrderStatusBar: {
    backgroundColor: '#FFFBEB',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#FEF08A',
  },
  chatOrderStatusText: {
    fontSize: 12,
    color: '#92400E',
    ...makeFontStyle('600'),
  },
  ticketBannerStrip: {
    backgroundColor: '#EFF6FF',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#DBEAFE',
  },
  ticketBannerText: {
    fontSize: 12.5,
    color: '#1E40AF',
    lineHeight: 18,
    ...makeFontStyle('500'),
  },
  chatMessageScroll: {
    flex: 1,
  },
  systemBubble: {
    alignSelf: 'center',
    backgroundColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
    marginVertical: 4,
  },
  systemBubbleText: {
    fontSize: 11,
    color: '#475569',
    ...makeFontStyle('600'),
  },
  chatBubbleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  bubbleRiderIconCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#FEF9C3',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatBubble: {
    maxWidth: '75%',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 18,
  },
  chatBubbleMe: {
    backgroundColor: '#FACC15',
    borderBottomRightRadius: 4,
  },
  chatBubbleOther: {
    backgroundColor: '#FFFFFF',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  chatBubbleSenderName: {
    fontSize: 11,
    color: '#2563EB',
    marginBottom: 2,
    ...makeFontStyle('700'),
  },
  chatBubbleText: {
    fontSize: 13.5,
    lineHeight: 19,
  },
  chatBubbleTextMe: {
    color: '#0F172A',
    ...makeFontStyle('600'),
  },
  chatBubbleTextOther: {
    color: '#0F172A',
    ...makeFontStyle('500'),
  },
  chatBubbleTime: {
    fontSize: 10,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  chatBubbleTimeMe: {
    color: 'rgba(15, 23, 42, 0.6)',
    ...makeFontStyle('600', 'inter'),
  },
  chatBubbleTimeOther: {
    color: '#94A3B8',
    ...makeFontStyle('500', 'inter'),
  },
  quickRepliesWrap: {
    paddingVertical: 8,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  quickReplyChip: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  quickReplyText: {
    fontSize: 12,
    color: '#334155',
    ...makeFontStyle('600'),
  },
  chatInputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    gap: 10,
  },
  chatTextInput: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0F172A',
  },
  chatSendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FACC15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatSendBtnIcon: {
    fontSize: 16,
    color: '#0F172A',
    ...makeFontStyle('900'),
  },
});
