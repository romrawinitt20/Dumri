/**
 * DUMRI (ดำริ) Thermal Receipt & ESC/POS Engine (Pure TypeScript, Cross-Platform)
 *
 * Standards:
 *  - Supports 58mm (32 chars / 384px) & 80mm (48 chars / 576px) thermal paper
 *  - Separates 3 ticket types following GrabMerchant / LINE MAN Wongnai standards:
 *      1. 'bag'      -> Customer & Rider Bag Slip (BIG queue #, payment status, ZERO GP leakage)
 *      2. 'kitchen'  -> Kitchen Ticket (NO prices, NO GP, bold highlighted customer notes)
 *      3. 'merchant' -> Merchant Settlement Copy (subtotal, GP %, merchant fee, net payout)
 *  - Generates both crisp HTML/CSS (@page 58mm/80mm) and raw ESC/POS binary bytes
 *    with Thai TIS-620 (CP874) encoding, double-size queue header, optional cash drawer kick,
 *    and GS V auto-cut command.
 *  - Enforces deterministic idempotency keys & primary-device lock to prevent duplicate prints.
 */

export type ReceiptTicketType = 'bag' | 'kitchen' | 'merchant';
export type PaperWidthMm = 58 | 80;
export type PrinterConnectionType =
  | 'bluetooth'
  | 'lan_tcp'
  | 'sunmi_builtin'
  | 'os_print'
  | 'rawbt_android';
export type DetectedPrinterTransport =
  | 'usb'
  | 'sunmi'
  | 'bluetooth'
  | 'rawbt'
  | 'lan'
  | 'os_print'
  | 'none';
export type AutoPrintTrigger = 'on_accept' | 'on_incoming';
export type ThaiRenderMode = 'bitmap' | 'tis620';
export type PosProviderType =
  | 'none'
  | 'sunmi'
  | 'wongnai'
  | 'foodstory'
  | 'loyverse'
  | 'ocha'
  | 'storehub'
  | 'silom_pos'
  | 'custom_webhook';

export interface ReceiptItemOption {
  option_name: string;
  extra_price?: number;
}

export interface ReceiptOrderItem {
  id: number | string;
  item_name: string;
  quantity: number;
  line_total: number;
  note?: string | null;
  order_item_options?: ReceiptItemOption[];
}

export interface ReceiptOrderInput {
  id: number | string;
  order_no: string;
  shop_order_seq?: number;
  shop_name: string;
  shop_address?: string;
  delivery_mode: 'delivery' | 'pickup';
  payment_method: 'promptpay' | 'cash' | 'wallet' | string;
  payment_status?: string;
  customer_name: string;
  contact_phone?: string;
  drop_address?: string;
  drop_detail?: string;
  distance_km?: number;
  subtotal: number;
  merchant_discount_amount?: number;
  vat_enabled?: boolean;
  vat_rate?: number;
  vat_mode?: 'exclusive' | 'inclusive';
  pre_vat_subtotal?: number;
  vat_amount?: number;
  merchant_tax_id?: string;
  merchant_tax_name?: string;
  merchant_tax_branch?: string;
  delivery_fee: number;
  platform_fee: number;
  gp_percent: number;
  gp_amount: number;
  merchant_platform_fee: number;
  merchant_payout: number;
  total_amount: number;
  created_at: string;
  order_items: ReceiptOrderItem[];
}

export interface MerchantPrinterConfig {
  autoDetectEnabled: boolean;
  detectedTransport?: DetectedPrinterTransport;
  usbDeviceName?: string;
  connectionType: PrinterConnectionType;
  printerName: string;
  bluetoothAddress: string;
  lanIp: string;
  lanPort: number;
  bridgeUrl: string;
  paperWidthMm: PaperWidthMm;
  thaiRenderMode: ThaiRenderMode;
  autoPrintEnabled: boolean;
  autoPrintTrigger: AutoPrintTrigger;
  printKitchenCopy: boolean;
  printBagCopy: boolean;
  printMerchantCopy: boolean;
  kitchenCopies: number;
  bagCopies: number;
  merchantCopies: number;
  openCashDrawer: boolean;
  primaryDeviceOnly: boolean;
  primaryDeviceId: string | null;
  primaryDeviceLabel: string;
  headerNote: string;
  footerNote: string;
}

export interface MerchantPosIntegration {
  provider: PosProviderType;
  isEnabled: boolean;
  webhookUrl: string;
  apiKeyPrefix: string;
  webhookSecret: string;
  autoPushOnIncoming: boolean;
  autoAcceptFromPos: boolean;
  allowTwoWayStatus: boolean;
  allowMenu86Sync: boolean;
  lastPingStatus: string | null;
  lastPingAt: string | null;
  lastPingLatencyMs: number | null;
}

export interface PrintJobRecord {
  id: number | string;
  order_id: number | null;
  order_no: string;
  ticket_type: ReceiptTicketType | 'test';
  paper_width_mm: PaperWidthMm;
  trigger_source: 'manual' | 'auto_accept' | 'auto_incoming' | 'pos_webhook' | 'test';
  driver_used: string;
  device_id?: string | null;
  status: 'queued' | 'printed' | 'failed' | 'skipped_non_primary';
  error_message?: string | null;
  printed_at?: string | null;
  created_at: string;
}

export interface PosWebhookLogRecord {
  id: number | string;
  order_id: number | null;
  direction: 'outbound' | 'inbound';
  event_type: string;
  provider: string;
  endpoint_url?: string | null;
  http_status?: number | null;
  latency_ms?: number | null;
  success: boolean;
  response_excerpt?: string | null;
  created_at: string;
}

export type PrinterConnectionStatusCode = 'connected' | 'ready' | 'disconnected' | 'checking';

export interface PrinterStatusProbeInput {
  nativeConnected?: boolean;
  nativeDeviceName?: string;
  nativeTransport?: 'sunmi' | 'bluetooth' | 'usb' | 'lan';
  usbConnected?: boolean;
  usbDeviceName?: string;
  rawBtInstalled?: boolean;
  bridgeReachable?: boolean;
  osPrintAvailable?: boolean;
  latencyMs?: number;
  errorDetail?: string;
  platformOs?: string;
}

export interface PrinterLiveStatus {
  status: PrinterConnectionStatusCode;
  printerName: string;
  statusLabel: string;
  detail: string;
  connectionType: PrinterConnectionType;
  detectedTransport?: DetectedPrinterTransport;
  transportBadge?: string;
  paperWidthMm: PaperWidthMm;
  autoPrintEnabled: boolean;
  latencyMs?: number;
  checkedAt: string;
}

export interface PrinterDiagnosticIssue {
  code:
    | 'android_bt_permission'
    | 'android_nearby_wifi'
    | 'not_on_wifi'
    | 'web_insecure_context'
    | 'web_mixed_content_lan';
  severity: 'action' | 'warning' | 'info';
  title: string;
  detail: string;
}

export interface PrinterEnvironmentDiagnosticInput {
  platformOs: string;
  androidApiLevel?: number;
  bluetoothPermissionGranted?: boolean;
  nearbyWifiPermissionGranted?: boolean;
  wifiConnected?: boolean;
  networkIp?: string | null;
  hasLanBridgeConfigured?: boolean;
  bridgeUrl?: string;
  webIsSecureContext?: boolean;
  webProtocol?: string;
}

export interface PrinterEnvironmentDiagnostics {
  ok: boolean;
  needsPermission: boolean;
  canOpenSettings: boolean;
  wifiConnected: boolean;
  networkIp: string | null;
  issues: PrinterDiagnosticIssue[];
}

export const DEFAULT_PRINTER_CONFIG: MerchantPrinterConfig = {
  autoDetectEnabled: true,
  detectedTransport: 'none',
  usbDeviceName: '',
  connectionType: 'os_print',
  printerName: 'เครื่องปริ้นมาตรฐาน',
  bluetoothAddress: '',
  lanIp: '192.168.1.200',
  lanPort: 9100,
  bridgeUrl: '',
  paperWidthMm: 80,
  thaiRenderMode: 'bitmap',
  autoPrintEnabled: false,
  autoPrintTrigger: 'on_accept',
  printKitchenCopy: true,
  printBagCopy: true,
  printMerchantCopy: false,
  kitchenCopies: 1,
  bagCopies: 1,
  merchantCopies: 0,
  openCashDrawer: false,
  primaryDeviceOnly: true,
  primaryDeviceId: null,
  primaryDeviceLabel: '',
  headerNote: '',
  footerNote: 'ขอบคุณที่ใช้บริการ DUMRI',
};

export const DEFAULT_POS_INTEGRATION: MerchantPosIntegration = {
  provider: 'none',
  isEnabled: false,
  webhookUrl: '',
  apiKeyPrefix: '',
  webhookSecret: '',
  autoPushOnIncoming: true,
  autoAcceptFromPos: false,
  allowTwoWayStatus: true,
  allowMenu86Sync: true,
  lastPingStatus: null,
  lastPingAt: null,
  lastPingLatencyMs: null,
};

export interface PosProviderPreset {
  id: PosProviderType;
  label: string;
  subtitle: string;
  sampleWebhook: string;
  guideText: string;
}

export const POS_PROVIDER_PRESETS: PosProviderPreset[] = [
  {
    id: 'sunmi',
    label: 'Sunmi / Android POS',
    subtitle: 'เครื่อง POS พกพา/ตั้งโต๊ะ มีหัวพิมพ์ในตัว',
    sampleWebhook: 'https://pos.yourshop.th/webhooks/dumri/sunmi',
    guideText: 'เลือกโหมด Sunmi ในหน้าเครื่องปริ้น หรือใส่ Webhook Bridge หากใช้ซอฟต์แวร์ POS บนเครื่อง Sunmi',
  },
  {
    id: 'wongnai',
    label: 'Wongnai POS',
    subtitle: 'เชื่อมบิลและสถานะออเดอร์ 2 ทาง',
    sampleWebhook: 'https://pos-bridge.yourshop.th/wongnai/dumri-webhook',
    guideText: 'คัดลอก API Key และตั้งค่า Webhook URL จากตัวเชื่อม Wongnai POS Partner Bridge',
  },
  {
    id: 'foodstory',
    label: 'FoodStory POS',
    subtitle: 'ส่งรายการเข้าครัวและตัดสต็อกหน้าร้าน',
    sampleWebhook: 'https://pos-bridge.yourshop.th/foodstory/dumri',
    guideText: 'รองรับการรับออเดอร์อัตโนมัติ (order.created) และปิดเมนูหมด (86) ย้อนกลับมาที่ DUMRI',
  },
  {
    id: 'loyverse',
    label: 'Loyverse POS',
    subtitle: 'POS ยอดนิยมร้านกาแฟ/อาหารตามสั่ง',
    sampleWebhook: 'https://pos-bridge.yourshop.th/loyverse/dumri',
    guideText: 'เชื่อมต่อผ่าน Loyverse Webhook Connector เพื่อพิมพ์บิลครัวและรวมยอดขายในเครื่องเดียว',
  },
  {
    id: 'ocha',
    label: 'Ocha POS',
    subtitle: 'ร้านอาหารและเครื่องดื่มหน้าร้าน',
    sampleWebhook: 'https://pos-bridge.yourshop.th/ocha/dumri',
    guideText: 'สามารถต่อเครื่องปริ้น LAN/BT ของ Ocha โดยตรง หรือเชื่อมผ่าน Cloud Webhook',
  },
  {
    id: 'storehub',
    label: 'StoreHub / Silom POS',
    subtitle: 'รองรับหลายสาขาและซิงก์เมนู 2 ทาง',
    sampleWebhook: 'https://pos-bridge.yourshop.th/storehub/dumri',
    guideText: 'ตรวจสอบลายเซ็น HMAC-SHA256 จาก Header X-Dumri-Signature ก่อนรับออเดอร์เข้าเครื่อง POS',
  },
  {
    id: 'custom_webhook',
    label: 'Custom POS Open API',
    subtitle: 'เชื่อมกับซอฟต์แวร์ POS หรือระบบ ERP ของร้านเอง',
    sampleWebhook: 'https://api.your-pos-server.com/webhooks/dumri',
    guideText: 'รองรับ REST API (X-Dumri-Api-Key) + Signed HMAC Webhook มาตรฐาน Grab/LINE MAN',
  },
];

export function escapeHtml(input: unknown): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function normalizeReceiptOrder(raw: any, fallbackShopName = 'ร้านค้า DUMRI'): ReceiptOrderInput {
  const rawItems: any[] = Array.isArray(raw?.order_items)
    ? raw.order_items
    : Array.isArray(raw?.items)
    ? raw.items
    : [];

  const orderItems: ReceiptOrderItem[] = rawItems.map((it, idx) => {
    const qty = Math.max(1, Number(it?.quantity ?? 1));
    const lineTotal =
      it?.line_total !== undefined && it?.line_total !== null
        ? Number(it.line_total)
        : Number(it?.price ?? 0) * qty;
    const rawOpts = Array.isArray(it?.order_item_options)
      ? it.order_item_options
      : Array.isArray(it?.options)
      ? it.options.map((o: any) =>
          typeof o === 'string' ? { option_name: o, extra_price: 0 } : o
        )
      : [];

    return {
      id: it?.id ?? idx + 1,
      item_name: String(it?.item_name || it?.name || 'รายการอาหาร'),
      quantity: qty,
      line_total: Number(lineTotal.toFixed(2)),
      note: it?.note ? String(it.note) : '',
      order_item_options: rawOpts
        .map((o: any) => ({
          option_name: String(o?.option_name || o?.name || '').trim(),
          extra_price: Number(o?.extra_price || 0),
        }))
        .filter((o: ReceiptItemOption) => o.option_name.length > 0),
    };
  });

  const subtotal = Number(
    raw?.subtotal ?? orderItems.reduce((sum, it) => sum + Number(it.line_total || 0), 0)
  );
  const merchantDiscountAmount = Math.max(
    0,
    Number(Number(raw?.merchant_discount_amount ?? 0).toFixed(2))
  );
  const vatEnabled = Boolean(raw?.vat_enabled) && Number(raw?.vat_amount ?? 0) > 0;
  const vatRate = vatEnabled ? Number(raw?.vat_rate ?? 7) : 0;
  const vatMode: 'exclusive' | 'inclusive' =
    raw?.vat_mode === 'inclusive' ? 'inclusive' : 'exclusive';
  const vatAmount = vatEnabled ? Number(Number(raw?.vat_amount ?? 0).toFixed(2)) : 0;
  const preVatSubtotal = vatEnabled
    ? Number(
        raw?.pre_vat_subtotal !== undefined && raw?.pre_vat_subtotal !== null
          ? Number(raw.pre_vat_subtotal)
          : vatMode === 'inclusive'
          ? Math.max(0, subtotal - vatAmount)
          : subtotal
      )
    : subtotal;
  const deliveryMode: 'delivery' | 'pickup' =
    raw?.delivery_mode === 'pickup' ? 'pickup' : 'delivery';
  const deliveryFee = deliveryMode === 'pickup' ? 0 : Number(raw?.delivery_fee ?? 0);
  const platformFee = Number(raw?.platform_fee ?? 2);
  const gpPercent = Number(raw?.gp_percent ?? 5);
  // Fair DUMRI rule: GP calculated on pre-VAT food subtotal only; 100% VAT passed through to merchant
  const gpAmount = Number(
    raw?.gp_amount ?? Number(((preVatSubtotal * gpPercent) / 100).toFixed(2))
  );
  const merchantPlatformFee = Number(raw?.merchant_platform_fee ?? 2);
  const merchantPayout = Number(
    raw?.merchant_payout ??
      Number(
        Math.max(
          0,
          preVatSubtotal - merchantDiscountAmount - gpAmount - merchantPlatformFee + vatAmount
        ).toFixed(2)
      )
  );
  const foodTotalWithVat =
    vatEnabled && vatMode === 'exclusive'
      ? Number(Math.max(0, preVatSubtotal - merchantDiscountAmount + vatAmount).toFixed(2))
      : Math.max(0, Number((subtotal - merchantDiscountAmount).toFixed(2)));
  const totalAmount = Number(
    raw?.total_amount ?? Number((foodTotalWithVat + deliveryFee + platformFee).toFixed(2))
  );

  const rawOrderNo = String(raw?.order_no || raw?.id || '001').replace(/^#/, '');

  return {
    id: raw?.id ?? rawOrderNo,
    order_no: rawOrderNo,
    shop_order_seq: raw?.shop_order_seq ? Number(raw.shop_order_seq) : undefined,
    shop_name: String(raw?.shop_name || fallbackShopName),
    shop_address: String(raw?.shop_address || 'อ.ศรีธาตุ - อ.ท่าคันโท'),
    delivery_mode: deliveryMode,
    payment_method: String(raw?.payment_method || 'promptpay'),
    payment_status: String(raw?.payment_status || (deliveryMode === 'pickup' ? 'paid' : 'pending')),
    customer_name: String(raw?.customer_name || 'ลูกค้า DUMRI'),
    contact_phone: raw?.contact_phone || raw?.customer_phone || '',
    drop_address: raw?.drop_address || raw?.delivery_address || '',
    drop_detail: raw?.drop_detail || raw?.delivery_detail || '',
    distance_km: raw?.distance_km !== undefined && raw?.distance_km !== null ? Number(raw.distance_km) : undefined,
    subtotal,
    merchant_discount_amount: merchantDiscountAmount,
    vat_enabled: vatEnabled,
    vat_rate: vatRate,
    vat_mode: vatMode,
    pre_vat_subtotal: preVatSubtotal,
    vat_amount: vatAmount,
    merchant_tax_id: raw?.merchant_tax_id ? String(raw.merchant_tax_id) : '',
    merchant_tax_name: raw?.merchant_tax_name ? String(raw.merchant_tax_name) : '',
    merchant_tax_branch: raw?.merchant_tax_branch ? String(raw.merchant_tax_branch) : 'สำนักงานใหญ่',
    delivery_fee: deliveryFee,
    platform_fee: platformFee,
    gp_percent: gpPercent,
    gp_amount: gpAmount,
    merchant_platform_fee: merchantPlatformFee,
    merchant_payout: merchantPayout,
    total_amount: totalAmount,
    created_at: String(raw?.created_at || raw?.placed_at || new Date().toISOString()),
    order_items: orderItems,
  };
}

export function buildPrintIdempotencyKey(
  orderId: number | string,
  ticketType: ReceiptTicketType | 'test',
  triggerSource: string
): string {
  const cleanOrder = String(orderId ?? 'unknown').trim();
  const cleanTicket = String(ticketType).trim();
  const cleanTrigger = String(triggerSource).trim();
  if (cleanTrigger === 'manual' || cleanTrigger === 'test') {
    return `order:${cleanOrder}:ticket:${cleanTicket}:trigger:${cleanTrigger}:${Date.now()}`;
  }
  return `order:${cleanOrder}:ticket:${cleanTicket}:trigger:${cleanTrigger}`;
}

export function shouldExecuteAutoPrint(
  config: MerchantPrinterConfig,
  currentDeviceId: string,
  trigger: AutoPrintTrigger
): boolean {
  if (!config || !config.autoPrintEnabled) return false;
  if (config.autoPrintTrigger !== trigger) return false;
  if (config.primaryDeviceOnly && config.primaryDeviceId) {
    if (!currentDeviceId || config.primaryDeviceId !== currentDeviceId) {
      return false;
    }
  }
  return true;
}

/**
 * Keeps the Orders screen 100% uncluttered for shops without a printer/POS.
 * Only surfaces the live printer strip when a real printer is connected OR auto-print/POS is enabled.
 */
export function shouldShowOrdersPrinterStrip(
  status: PrinterLiveStatus | null,
  config: MerchantPrinterConfig,
  posEnabled = false
): boolean {
  if (status && status.status === 'connected') return true;
  if (config && config.autoPrintEnabled) return true;
  if (posEnabled) return true;
  return false;
}

/**
 * Pure cross-platform diagnostic evaluator checking OS permissions, Wi-Fi vs Cellular,
 * Web HTTPS Secure Context, and Mixed Content blocks for printer/LAN discovery.
 */
export function evaluatePrinterEnvironmentDiagnostics(
  input: PrinterEnvironmentDiagnosticInput
): PrinterEnvironmentDiagnostics {
  const issues: PrinterDiagnosticIssue[] = [];
  let needsPermission = false;
  let canOpenSettings = false;
  const api = Number(input.androidApiLevel || 0);

  if (input.platformOs === 'android' && api >= 31) {
    if (input.bluetoothPermissionGranted === false) {
      needsPermission = true;
      canOpenSettings = true;
      issues.push({
        code: 'android_bt_permission',
        severity: 'action',
        title: 'ยังไม่ได้อนุญาตสิทธิ์ค้นหา Bluetooth',
        detail:
          'กดปุ่มอนุญาตสิทธิ์เพื่อให้ระบบค้นหาเครื่องปริ้น Bluetooth ใกล้เคียงอัตโนมัติ (เฉพาะร้านที่มีเครื่องปริ้น)',
      });
    }
    if (api >= 33 && input.nearbyWifiPermissionGranted === false) {
      needsPermission = true;
      canOpenSettings = true;
      issues.push({
        code: 'android_nearby_wifi',
        severity: 'action',
        title: 'ยังไม่ได้อนุญาตสิทธิ์อุปกรณ์ Wi-Fi ใกล้เคียง',
        detail: 'อนุญาตสิทธิ์นี้เพื่อให้ระบบค้นหาเครื่องปริ้นในวง Wi-Fi ของร้านได้อัตโนมัติ',
      });
    }
  }

  if (input.hasLanBridgeConfigured && input.wifiConnected === false) {
    issues.push({
      code: 'not_on_wifi',
      severity: 'warning',
      title: 'เครื่องนี้ไม่ได้เชื่อมต่อ Wi-Fi ของร้าน',
      detail:
        'กรุณาเชื่อมต่อ Wi-Fi วงเดียวกับเครื่องปริ้น/POS ของร้าน (ขณะนี้ต่อเน็ตมือถือหรือออฟไลน์อยู่)',
    });
  }

  if (input.platformOs === 'web') {
    if (input.webIsSecureContext === false) {
      issues.push({
        code: 'web_insecure_context',
        severity: 'info',
        title: 'กำลังเปิดผ่าน HTTP (ไม่ใช่ HTTPS)',
        detail:
          'เบราว์เซอร์จะปิดการเชื่อมต่อสาย USB ตรง (WebUSB) เมื่อไม่ได้เปิดผ่าน HTTPS/localhost แต่ยังพิมพ์ผ่านระบบเครื่องได้ปกติ',
      });
    }
    const bridge = String(input.bridgeUrl || '').trim().toLowerCase();
    const isLocalhostBridge =
      bridge.startsWith('http://localhost') || bridge.startsWith('http://127.0.0.1');
    if (
      input.webProtocol === 'https:' &&
      input.hasLanBridgeConfigured &&
      bridge.startsWith('http://') &&
      !isLocalhostBridge
    ) {
      issues.push({
        code: 'web_mixed_content_lan',
        severity: 'warning',
        title: 'เบราว์เซอร์บล็อก Mixed Content (HTTPS → HTTP)',
        detail:
          'หน้าเว็บ HTTPS ไม่สามารถเรียก LAN Bridge แบบ http:// ข้ามเครื่องได้ ให้ใช้ https:// หรือรัน Bridge บน localhost / ใช้แอป Android',
      });
    }
  }

  return {
    ok: issues.length === 0,
    needsPermission,
    canOpenSettings,
    wifiConnected: input.wifiConnected ?? true,
    networkIp: input.networkIp ?? null,
    issues,
  };
}

/**
 * Pure honest evaluator for live printer status (Rule #52: never fakes connected).
 * Returns exact printerName + connected/ready/disconnected state from real hardware/bridge probes.
 */
export function evaluatePrinterConnectionState(
  config: MerchantPrinterConfig,
  probe: PrinterStatusProbeInput
): PrinterLiveStatus {
  const checkedAt = new Date().toISOString();
  const baseName = (config.printerName || '').trim();
  const base = {
    connectionType: config.connectionType,
    paperWidthMm: config.paperWidthMm,
    autoPrintEnabled: config.autoPrintEnabled,
    latencyMs: probe.latencyMs,
    checkedAt,
  };

  if (config.connectionType === 'bluetooth') {
    const btAddr = (config.bluetoothAddress || '').trim();
    if (probe.nativeConnected) {
      return {
        ...base,
        status: 'connected',
        printerName: (probe.nativeDeviceName || '').trim() || baseName || btAddr || 'Bluetooth Printer',
        statusLabel: 'เชื่อมต่อแล้ว',
        detail: btAddr
          ? `เชื่อมต่อ Bluetooth (${btAddr}) • ${config.paperWidthMm}mm พร้อมพิมพ์`
          : `เชื่อมต่อหัวพิมพ์ Bluetooth • ${config.paperWidthMm}mm พร้อมพิมพ์`,
      };
    }
    if (probe.rawBtInstalled && btAddr.length > 0) {
      return {
        ...base,
        status: 'connected',
        printerName: baseName || btAddr,
        statusLabel: 'เชื่อมต่อแล้ว (RawBT)',
        detail: `พร้อมส่งพิมพ์ Bluetooth (${btAddr}) ผ่าน RawBT • ${config.paperWidthMm}mm`,
      };
    }
    return {
      ...base,
      status: 'disconnected',
      printerName: baseName || btAddr || 'เครื่องปริ้น Bluetooth',
      statusLabel: 'ยังไม่เชื่อมต่อ',
      detail: !btAddr
        ? 'ยังไม่ได้ระบุชื่อหรือ MAC ของเครื่องปริ้น Bluetooth'
        : probe.platformOs && probe.platformOs !== 'android'
        ? 'Bluetooth ตรงบนเบราว์เซอร์/iOS ต้องใช้ผ่านแอป Android (RawBT) หรือ Native Build'
        : 'ไม่พบการเชื่อมต่อ Bluetooth หรือยังไม่ได้ติดตั้ง RawBT Print Service',
    };
  }

  if (config.connectionType === 'sunmi_builtin') {
    if (probe.nativeConnected) {
      return {
        ...base,
        status: 'connected',
        printerName: (probe.nativeDeviceName || '').trim() || baseName || 'Sunmi Built-in Printer',
        statusLabel: 'เชื่อมต่อแล้ว',
        detail: `ตรวจพบหัวพิมพ์ Sunmi ในตัว • ${config.paperWidthMm}mm พร้อมพิมพ์`,
      };
    }
    if (probe.rawBtInstalled) {
      return {
        ...base,
        status: 'connected',
        printerName: baseName || 'Sunmi Built-in Printer',
        statusLabel: 'เชื่อมต่อแล้ว (RawBT)',
        detail: `เชื่อมต่อหัวพิมพ์ Sunmi ผ่าน RawBT • ${config.paperWidthMm}mm`,
      };
    }
    return {
      ...base,
      status: 'disconnected',
      printerName: baseName || 'Sunmi Built-in Printer',
      statusLabel: 'ยังไม่เชื่อมต่อ',
      detail: 'ไม่พบหัวพิมพ์ Sunmi ในตัวบนอุปกรณ์นี้',
    };
  }

  if (config.connectionType === 'lan_tcp') {
    const ip = (config.lanIp || '').trim();
    const port = Number(config.lanPort || 9100);
    const bridge = (config.bridgeUrl || '').trim();
    const displayName = baseName || (ip ? `LAN POS (${ip}:${port})` : 'เครื่องปริ้น LAN');

    if (bridge) {
      if (probe.bridgeReachable) {
        return {
          ...base,
          status: 'connected',
          printerName: displayName,
          statusLabel: 'เชื่อมต่อแล้ว',
          detail: `LAN ${ip || 'POS'}:${port}${probe.latencyMs ? ` • ${probe.latencyMs}ms` : ''} พร้อมพิมพ์`,
        };
      }
      return {
        ...base,
        status: 'disconnected',
        printerName: displayName,
        statusLabel: 'ยังไม่เชื่อมต่อ',
        detail: probe.errorDetail
          ? `ติดต่อ LAN Print Bridge ไม่ได้ (${probe.errorDetail})`
          : `ไม่สามารถติดต่อเครื่องปริ้น LAN ${ip}:${port} ได้`,
      };
    }

    if (probe.rawBtInstalled && ip.length > 0) {
      return {
        ...base,
        status: 'connected',
        printerName: displayName,
        statusLabel: 'เชื่อมต่อแล้ว (RawBT)',
        detail: `พร้อมส่งพิมพ์ LAN ${ip}:${port} ผ่าน RawBT • ${config.paperWidthMm}mm`,
      };
    }

    return {
      ...base,
      status: 'disconnected',
      printerName: displayName,
      statusLabel: 'ยังไม่เชื่อมต่อ',
      detail: ip
        ? `กรุณาระบุ Local Print Bridge URL หรือติดตั้ง RawBT เพื่อเชื่อมต่อ LAN ${ip}:${port}`
        : 'กรุณาระบุ IP เครื่องปริ้น LAN ของร้าน',
    };
  }

  if (config.connectionType === 'rawbt_android') {
    if (probe.rawBtInstalled) {
      return {
        ...base,
        status: 'connected',
        printerName: baseName || 'RawBT Thermal Printer',
        statusLabel: 'เชื่อมต่อแล้ว',
        detail: `ตรวจพบแอป RawBT Print Service บน Android • ${config.paperWidthMm}mm พร้อมพิมพ์`,
      };
    }
    return {
      ...base,
      status: 'disconnected',
      printerName: baseName || 'RawBT Thermal Printer',
      statusLabel: 'ยังไม่เชื่อมต่อ',
      detail:
        probe.platformOs && probe.platformOs !== 'android'
          ? 'โหมด RawBT ใช้ได้เฉพาะเครื่อง Android'
          : 'ไม่พบแอป RawBT Print Service บนเครื่องนี้',
    };
  }

  // os_print
  if (probe.osPrintAvailable) {
    return {
      ...base,
      status: 'ready',
      printerName: baseName || 'เครื่องปริ้นระบบ',
      statusLabel: 'พร้อมพิมพ์ผ่านระบบเครื่อง',
      detail:
        probe.platformOs === 'web'
          ? `พร้อมพิมพ์บิล ${config.paperWidthMm}mm ผ่านระบบพิมพ์ของเบราว์เซอร์`
          : `พร้อมส่งพิมพ์บิล ${config.paperWidthMm}mm ผ่านระบบเครื่อง`,
    };
  }

  return {
    ...base,
    status: 'disconnected',
    printerName: baseName || 'เครื่องปริ้นระบบ',
    statusLabel: 'ยังไม่เชื่อมต่อ',
    detail: 'ไม่พบบริการพิมพ์ของระบบบนอุปกรณ์นี้',
  };
}

/**
 * Zero-Config Auto-Detection Waterfall (Rule #52: 100% real probe, zero fake connections).
 * Automatically picks the highest-priority real connected printer:
 *   1. Native Hardware (Sunmi / Bluetooth / USB Host)
 *   2. Plugged-in WebUSB Thermal Printer
 *   3. Android RawBT Service (USB-OTG / Bluetooth / LAN)
 *   4. Reachable LAN POS Bridge
 *   5. OS / Browser Print Fallback ('ready')
 *   6. Otherwise honestly reports 'disconnected'
 */
export function evaluateAutoDetectedPrinter(
  config: MerchantPrinterConfig,
  probe: PrinterStatusProbeInput
): PrinterLiveStatus {
  const checkedAt = new Date().toISOString();
  const base = {
    connectionType: config.connectionType,
    paperWidthMm: config.paperWidthMm,
    autoPrintEnabled: config.autoPrintEnabled,
    latencyMs: probe.latencyMs,
    checkedAt,
  };

  if (probe.nativeConnected) {
    const transport: DetectedPrinterTransport = probe.nativeTransport || 'sunmi';
    const badge =
      transport === 'sunmi'
        ? 'Sunmi'
        : transport === 'usb'
        ? 'USB'
        : transport === 'bluetooth'
        ? 'Bluetooth'
        : 'LAN POS';
    return {
      ...base,
      status: 'connected',
      detectedTransport: transport,
      transportBadge: badge,
      printerName: (probe.nativeDeviceName || '').trim() || config.printerName || `เครื่องปริ้น ${badge}`,
      statusLabel: `เชื่อมต่ออัตโนมัติแล้ว (${badge})`,
      detail: `ตรวจพบและเชื่อมต่อ ${badge} อัตโนมัติ • ${config.paperWidthMm}mm พร้อมพิมพ์ทันที`,
    };
  }

  if (probe.usbConnected) {
    const usbName =
      (probe.usbDeviceName || '').trim() ||
      (config.usbDeviceName || '').trim() ||
      'เครื่องปริ้น USB';
    return {
      ...base,
      status: 'connected',
      detectedTransport: 'usb',
      transportBadge: 'USB',
      printerName: usbName,
      statusLabel: 'เชื่อมต่ออัตโนมัติแล้ว (USB)',
      detail: `ตรวจพบสาย USB (${usbName}) • สั่งพิมพ์ ESC/POS ${config.paperWidthMm}mm อัตโนมัติ`,
    };
  }

  if (probe.rawBtInstalled && probe.platformOs === 'android') {
    const name =
      (config.printerName && config.printerName !== DEFAULT_PRINTER_CONFIG.printerName
        ? config.printerName
        : 'เครื่องปริ้นความร้อน (Android)');
    return {
      ...base,
      status: 'connected',
      detectedTransport: 'rawbt',
      transportBadge: 'USB/BT',
      printerName: name,
      statusLabel: 'เชื่อมต่ออัตโนมัติแล้ว (USB/BT)',
      detail: `เชื่อมต่อผ่าน RawBT อัตโนมัติ รองรับ USB-OTG / Bluetooth / LAN (${config.paperWidthMm}mm)`,
    };
  }

  if (probe.bridgeReachable) {
    const lanLabel =
      (config.printerName && config.printerName !== DEFAULT_PRINTER_CONFIG.printerName
        ? config.printerName
        : `LAN POS (${config.lanIp || '192.168.1.200'}:${config.lanPort || 9100})`);
    return {
      ...base,
      status: 'connected',
      detectedTransport: 'lan',
      transportBadge: 'LAN POS',
      printerName: lanLabel,
      statusLabel: 'เชื่อมต่ออัตโนมัติแล้ว (LAN)',
      detail: `เชื่อมต่อเครื่องปริ้น LAN อัตโนมัติ${
        probe.latencyMs ? ` • ${probe.latencyMs}ms` : ''
      } (${config.paperWidthMm}mm)`,
    };
  }

  if (probe.osPrintAvailable) {
    const fallbackName =
      config.printerName && config.printerName !== DEFAULT_PRINTER_CONFIG.printerName
        ? config.printerName
        : 'เครื่องปริ้นระบบ';
    return {
      ...base,
      status: 'ready',
      detectedTransport: 'os_print',
      transportBadge: 'ระบบเครื่อง',
      printerName: fallbackName,
      statusLabel: 'พร้อมพิมพ์ผ่านระบบเครื่อง',
      detail:
        probe.platformOs === 'web'
          ? `เสียบสาย USB เพื่อเชื่อมอัตโนมัติ หรือพิมพ์บิล ${config.paperWidthMm}mm ผ่านระบบเครื่องได้ทันที`
          : `ต่อเครื่องปริ้น USB/Bluetooth เพื่อเชื่อมอัตโนมัติ หรือพิมพ์ผ่านระบบเครื่องได้ทันที`,
    };
  }

  return {
    ...base,
    status: 'disconnected',
    detectedTransport: 'none',
    transportBadge: 'ยังไม่ต่อ',
    printerName: 'ยังไม่พบเครื่องปริ้น',
    statusLabel: 'ยังไม่เชื่อมต่อ',
    detail: 'เสียบสาย USB หรือเปิดเครื่องปริ้น Bluetooth/Sunmi ระบบจะเชื่อมต่อให้อัตโนมัติ',
  };
}

function formatThaiTimestamp(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('th-TH', {
      day: '2-digit',
      month: '2-digit',
      year: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso.slice(0, 16).replace('T', ' ');
  }
}

function formatBaht(val: number): string {
  const num = Number(val || 0);
  return Number.isInteger(num) ? `${num}` : num.toFixed(2);
}

function formatReceiptTaxId(raw?: string): string {
  const d = String(raw || '').replace(/[^0-9]/g, '');
  if (d.length !== 13) return d;
  return `${d[0]}-${d.slice(1, 5)}-${d.slice(5, 10)}-${d.slice(10, 12)}-${d[12]}`;
}

function getPaymentBannerText(order: ReceiptOrderInput): { label: string; isCashDue: boolean } {
  const method = String(order.payment_method || '').toLowerCase();
  const status = String(order.payment_status || '').toLowerCase();
  if (order.delivery_mode === 'pickup') {
    return { label: 'ชำระพร้อมเพย์แล้ว (รับเองที่ร้าน)', isCashDue: false };
  }
  if (method === 'cash' && status !== 'paid') {
    return { label: `เก็บเงินสดจากลูกค้า ฿${formatBaht(order.total_amount)}`, isCashDue: true };
  }
  return { label: 'ชำระพร้อมเพย์แล้ว (ไม่ต้องเก็บเงิน)', isCashDue: false };
}

/**
 * Generates crisp 58mm or 80mm thermal receipt HTML ready for OS Print / Web Print / PDF / Preview.
 * Privacy guarantee: 'bag' and 'kitchen' tickets NEVER render GP or merchant payout numbers.
 */
export function buildThermalReceiptHtml(
  orderRaw: any,
  ticketType: ReceiptTicketType,
  paperWidthMm: PaperWidthMm = 80,
  opts?: { headerNote?: string; footerNote?: string; shopName?: string }
): string {
  const order = normalizeReceiptOrder(orderRaw, opts?.shopName);
  const widthCss = paperWidthMm === 58 ? '58mm' : '80mm';
  const baseFontPx = paperWidthMm === 58 ? 11 : 12;
  const queueFontPx = paperWidthMm === 58 ? 22 : 28;
  const timestamp = formatThaiTimestamp(order.created_at);
  const totalQty = order.order_items.reduce((s, it) => s + it.quantity, 0);
  const seqText = order.shop_order_seq ? ` • บิลที่ ${order.shop_order_seq}` : '';
  const modeBox =
    order.delivery_mode === 'pickup'
      ? '<div class="mode-badge mode-pickup">รับเองที่ร้าน (ชำระแล้ว)</div>'
      : '<div class="mode-badge">ไรเดอร์ DUMRI มารับ</div>';

  const headerNoteHtml = opts?.headerNote
    ? `<div class="muted center">${escapeHtml(opts.headerNote)}</div>`
    : '';
  const footerNoteText = opts?.footerNote || 'ขอบคุณที่ใช้บริการ DUMRI';

  let bodyHtml = '';

  if (ticketType === 'kitchen') {
    const itemsHtml = order.order_items
      .map((it) => {
        const optHtml = (it.order_item_options || [])
          .map((o) => `<div class="opt">+ ${escapeHtml(o.option_name)}</div>`)
          .join('');
        const noteHtml = it.note
          ? `<div class="note-invert">หมายเหตุ: ${escapeHtml(it.note)}</div>`
          : '';
        return `
          <div class="kitchen-item">
            <div class="kitchen-name">${it.quantity}x ${escapeHtml(it.item_name)}</div>
            ${optHtml}
            ${noteHtml}
          </div>
        `;
      })
      .join('');

    bodyHtml = `
      <div class="center divider-strong">
        <div class="bold">*** ใบสั่งครัว (KITCHEN) ***</div>
        <div class="queue-no">#${escapeHtml(order.order_no)}</div>
        <div class="muted">${escapeHtml(timestamp)}${escapeHtml(seqText)}</div>
        ${modeBox}
      </div>
      <div class="section divider-strong">${itemsHtml}</div>
      <div class="center bold footer">รวมทั้งหมด ${totalQty} รายการ • ตรวจสอบก่อนปิดถุง</div>
    `;
  } else if (ticketType === 'merchant') {
    const itemsHtml = order.order_items
      .map(
        (it) => `
          <div class="row">
            <span class="item-col">${it.quantity}x ${escapeHtml(it.item_name)}</span>
            <span class="price-col">฿${formatBaht(it.line_total)}</span>
          </div>
        `
      )
      .join('');

    const preVatVal = order.vat_enabled ? Number(order.pre_vat_subtotal ?? order.subtotal) : order.subtotal;
    const discountLineMerchant =
      Number(order.merchant_discount_amount || 0) > 0
        ? `<div class="row"><span>-ส่วนลดโปรโมชั่นร้าน</span><span>-฿${formatBaht(order.merchant_discount_amount || 0)}</span></div>`
        : '';
    const vatLineMerchant = order.vat_enabled
      ? `<div class="row"><span>ภาษีมูลค่าเพิ่ม (VAT ${order.vat_rate}% คืนร้าน 100%)</span><span>+฿${formatBaht(order.vat_amount || 0)}</span></div>`
      : '';

    bodyHtml = `
      <div class="center divider">
        <div class="bold title">DUMRI • สำเนาร้านค้า</div>
        <div class="bold">${escapeHtml(order.merchant_tax_name || order.shop_name)}</div>
        ${order.vat_enabled && order.merchant_tax_id ? `<div class="muted">TAX ID: ${escapeHtml(formatReceiptTaxId(order.merchant_tax_id))} (${escapeHtml(order.merchant_tax_branch || 'สำนักงานใหญ่')})</div>` : ''}
        <div class="queue-no">#${escapeHtml(order.order_no)}</div>
        <div class="muted">${escapeHtml(timestamp)}${escapeHtml(seqText)}</div>
      </div>
      <div class="section divider">${itemsHtml}</div>
      <div class="section divider">
        <div class="row bold"><span>${order.vat_enabled ? 'ยอดขายอาหาร (ก่อน VAT)' : 'ยอดขายค่าอาหาร'}</span><span>฿${formatBaht(preVatVal)}</span></div>
        ${discountLineMerchant}
        <div class="row"><span>หัก GP (${order.gp_percent}%)</span><span>-฿${formatBaht(order.gp_amount)}</span></div>
        <div class="row"><span>ค่าบริการระบบร้าน</span><span>-฿${formatBaht(order.merchant_platform_fee)}</span></div>
        ${vatLineMerchant}
        <div class="row net-row"><span>ร้านรับสุทธิ</span><span>฿${formatBaht(order.merchant_payout)}</span></div>
      </div>
      <div class="center muted footer">สำหรับร้านค้าเก็บตรวจสอบยอดเท่านั้น</div>
    `;
  } else {
    // 'bag' — Customer & Rider Bag Slip (auto-upgrades to ABB Tax Invoice for VAT shops; ZERO GP!)
    const payInfo = getPaymentBannerText(order);
    const isAbb = Boolean(order.vat_enabled && Number(order.vat_amount || 0) > 0);
    const itemsHtml = order.order_items
      .map((it) => {
        const optHtml = (it.order_item_options || [])
          .map((o) => `<div class="opt">+ ${escapeHtml(o.option_name)}</div>`)
          .join('');
        const noteHtml = it.note
          ? `<div class="note-line">* ${escapeHtml(it.note)}</div>`
          : '';
        return `
          <div class="bag-item">
            <div class="row">
              <span class="item-col bold">${it.quantity}x ${escapeHtml(it.item_name)}</span>
              <span class="price-col bold">฿${formatBaht(it.line_total)}</span>
            </div>
            ${optHtml}
            ${noteHtml}
          </div>
        `;
      })
      .join('');

    const deliveryFeeLine =
      order.delivery_mode === 'pickup'
        ? ''
        : `<div class="row"><span>ค่าส่ง${
            order.distance_km ? ` (${order.distance_km.toFixed(1)} กม.)` : ''
          }</span><span>฿${formatBaht(order.delivery_fee)}</span></div>`;

    const abbHeaderHtml = isAbb
      ? `<div class="bold">ใบเสร็จรับเงิน / ใบกำกับภาษีอย่างย่อ (ABB)</div>
         <div class="bold">${escapeHtml(order.merchant_tax_name || order.shop_name)}</div>
         <div class="muted">${escapeHtml(order.merchant_tax_branch || 'สำนักงานใหญ่')}</div>
         ${order.merchant_tax_id ? `<div class="muted bold">TAX ID: ${escapeHtml(formatReceiptTaxId(order.merchant_tax_id))}</div>` : ''}`
      : `<div class="bold">${escapeHtml(order.shop_name)}</div>`;

    const discountLineBag =
      Number(order.merchant_discount_amount || 0) > 0
        ? `<div class="row"><span>-ส่วนลดโปรโมชั่นร้าน</span><span>-฿${formatBaht(order.merchant_discount_amount || 0)}</span></div>`
        : '';

    const foodSummaryLines = isAbb
      ? `<div class="row"><span>ค่าอาหาร (ก่อน VAT • ${totalQty} รายการ)</span><span>฿${formatBaht(order.pre_vat_subtotal ?? order.subtotal)}</span></div>
         ${discountLineBag}
         <div class="row"><span>ภาษีมูลค่าเพิ่ม (VAT ${order.vat_rate}%)</span><span>฿${formatBaht(order.vat_amount || 0)}</span></div>
         <div class="row bold"><span>รวมค่าอาหาร (รวม VAT)</span><span>฿${formatBaht(Number(Math.max(0, Number(order.pre_vat_subtotal ?? order.subtotal) - Number(order.merchant_discount_amount || 0) + Number(order.vat_amount || 0)).toFixed(2)))}</span></div>`
      : `<div class="row"><span>ค่าอาหาร (${totalQty} รายการ)</span><span>฿${formatBaht(order.subtotal)}</span></div>${discountLineBag}`;

    bodyHtml = `
      <div class="center divider">
        <div class="brand">DUMRI ดำริ</div>
        ${abbHeaderHtml}
        <div class="muted">${escapeHtml(order.shop_address || '')}</div>
        ${headerNoteHtml}
        <div class="queue-no">#${escapeHtml(order.order_no)}</div>
        ${modeBox}
      </div>
      <div class="section divider muted">
        <div>ลูกค้า: ${escapeHtml(order.customer_name)}${
      order.contact_phone ? ` (${escapeHtml(order.contact_phone)})` : ''
    }</div>
        <div>เวลาสั่ง: ${escapeHtml(timestamp)}${escapeHtml(seqText)}</div>
        ${
          order.delivery_mode === 'delivery' && order.drop_address
            ? `<div>ส่งที่: ${escapeHtml(order.drop_address)}</div>`
            : ''
        }
      </div>
      <div class="section divider">${itemsHtml}</div>
      <div class="section divider">
        ${foodSummaryLines}
        ${deliveryFeeLine}
        <div class="row"><span>ค่าระบบแพลตฟอร์ม</span><span>฿${formatBaht(order.platform_fee)}</span></div>
        <div class="row net-row"><span>รวมสุทธิ</span><span>฿${formatBaht(order.total_amount)}</span></div>
        <div class="pay-box ${payInfo.isCashDue ? 'pay-cash' : ''}">${escapeHtml(payInfo.label)}</div>
      </div>
      <div class="center muted footer">
        <div>${escapeHtml(footerNoteText)}</div>
        <div class="barcode">[||| || ||| || ||| #${escapeHtml(order.order_no)}]</div>
      </div>
    `;
  }

  return `<!DOCTYPE html>
<html lang="th">
<head>
  <meta charset="UTF-8" />
  <title>DUMRI Bill #${escapeHtml(order.order_no)}</title>
  <style>
    @page { size: ${widthCss} auto; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: ${widthCss};
      background: #FFFFFF;
      color: #000000;
      font-family: 'Noto Sans Thai', 'Prompt', 'Sarabun', sans-serif;
      font-size: ${baseFontPx}px;
      line-height: 1.38;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .receipt { width: ${widthCss}; padding: 3mm 2.5mm 6mm; }
    .center { text-align: center; }
    .bold { font-weight: 800; }
    .muted { font-size: ${Math.max(10, baseFontPx - 1)}px; color: #222222; }
    .brand { font-size: ${baseFontPx + 4}px; font-weight: 900; letter-spacing: 0.6px; }
    .title { font-size: ${baseFontPx + 2}px; }
    .queue-no { font-size: ${queueFontPx}px; font-weight: 900; margin: 3px 0; letter-spacing: 0.5px; }
    .divider { border-bottom: 1px dashed #000000; padding-bottom: 6px; margin-bottom: 6px; }
    .divider-strong { border-bottom: 2px dashed #000000; padding-bottom: 6px; margin-bottom: 6px; }
    .mode-badge {
      margin: 4px 0 2px;
      padding: 3px 4px;
      border: 2px solid #000000;
      font-weight: 900;
      text-align: center;
    }
    .mode-pickup { background: #000000; color: #FFFFFF; }
    .section { margin-bottom: 6px; }
    .row { display: flex; justify-content: space-between; align-items: flex-start; gap: 6px; margin-bottom: 2px; }
    .item-col { flex: 1; }
    .price-col { white-space: nowrap; }
    .bag-item { margin-bottom: 5px; }
    .kitchen-item { margin-bottom: 8px; }
    .kitchen-name { font-size: ${baseFontPx + 3}px; font-weight: 900; }
    .opt { padding-left: 10px; font-weight: 700; }
    .note-line { padding-left: 10px; font-weight: 800; }
    .note-invert {
      margin-top: 3px;
      padding: 3px 6px;
      background: #000000;
      color: #FFFFFF;
      font-weight: 800;
    }
    .net-row {
      margin-top: 4px;
      padding-top: 4px;
      border-top: 1px solid #000000;
      font-size: ${baseFontPx + 2}px;
      font-weight: 900;
    }
    .pay-box {
      margin-top: 6px;
      padding: 4px;
      border: 1.5px solid #000000;
      text-align: center;
      font-weight: 900;
    }
    .pay-cash { background: #000000; color: #FFFFFF; }
    .footer { padding-top: 4px; }
    .barcode { margin-top: 4px; font-family: monospace; font-weight: 700; }
  </style>
</head>
<body>
  <div class="receipt">${bodyHtml}</div>
</body>
</html>`;
}

/**
 * Encodes Thai & ASCII strings into TIS-620 / Windows-874 single-byte array
 * supported natively by Xprinter, Gprinter, Epson TM, and Sunmi thermal printers.
 */
export function encodeTextToTis620Bytes(text: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || code === 0x0d || (code >= 0x20 && code <= 0x7e)) {
      out.push(code);
    } else if (code >= 0x0e01 && code <= 0x0e5b) {
      // Standard Thai Unicode U+0E01..U+0E5B maps linearly to TIS-620 0xA1..0xFB
      out.push(code - 0x0e00 + 0xa0);
    } else if (code === 0x0e3f) {
      // Thai Baht sign ฿ -> 0xDF in TIS-620
      out.push(0xdf);
    } else if (code === 0x2022) {
      out.push(0x2d); // bullet -> '-'
    } else {
      out.push(0x20);
    }
  }
  return new Uint8Array(out);
}

function concatByteArrays(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const res = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    res.set(c, offset);
    offset += c.length;
  }
  return res;
}

function padTwoCol(left: string, right: string, cols: number): string {
  const gap = Math.max(1, cols - left.length - right.length);
  return `${left}${' '.repeat(gap)}${right}`;
}

/**
 * Generates raw ESC/POS binary byte buffer for 58mm (32-col) or 80mm (48-col) thermal printers.
 * Ready for RawBT Android Intent, LAN TCP Port 9100 Bridge, Bluetooth SPP, and Sunmi Native SDK.
 */
export function buildEscPosReceiptBytes(
  orderRaw: any,
  ticketType: ReceiptTicketType,
  paperWidthMm: PaperWidthMm = 80,
  opts?: { openCashDrawer?: boolean; headerNote?: string; footerNote?: string; shopName?: string }
): Uint8Array {
  const order = normalizeReceiptOrder(orderRaw, opts?.shopName);
  const cols = paperWidthMm === 58 ? 32 : 48;
  const lineSep = '-'.repeat(cols);
  const eqSep = '='.repeat(cols);
  const chunks: Uint8Array[] = [];

  const pushCmd = (...bytes: number[]) => chunks.push(new Uint8Array(bytes));
  const pushLine = (txt = '') => chunks.push(encodeTextToTis620Bytes(`${txt}\n`));

  // ESC @ (Initialize printer) + ESC t 21 (Thai CP874 / TIS-620 codepage)
  pushCmd(0x1b, 0x40);
  pushCmd(0x1b, 0x74, 0x15);

  // Align Center
  pushCmd(0x1b, 0x61, 0x01);
  if (ticketType === 'kitchen') {
    pushCmd(0x1b, 0x45, 0x01); // Bold ON
    pushLine('*** ใบสั่งครัว (KITCHEN) ***');
  } else if (ticketType === 'merchant') {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine('DUMRI - สำเนาร้านค้า');
    pushLine(order.shop_name);
  } else {
    pushCmd(0x1b, 0x45, 0x01);
    pushLine('DUMRI ดำริ');
    if (order.vat_enabled && Number(order.vat_amount || 0) > 0) {
      pushLine('ใบเสร็จรับเงิน/ใบกำกับภาษีอย่างย่อ (ABB)');
      pushLine(order.merchant_tax_name || order.shop_name);
      if (order.merchant_tax_id) {
        pushLine(`TAX ID: ${formatReceiptTaxId(order.merchant_tax_id)}`);
      }
      if (order.merchant_tax_branch) pushLine(order.merchant_tax_branch);
    } else {
      pushLine(order.shop_name);
    }
    if (opts?.headerNote) pushLine(opts.headerNote);
  }

  // Double-size Queue Number (GS ! 0x11)
  pushCmd(0x1d, 0x21, 0x11);
  pushLine(`#${order.order_no}`);
  pushCmd(0x1d, 0x21, 0x00); // Normal size
  pushCmd(0x1b, 0x45, 0x00); // Bold OFF
  pushLine(formatThaiTimestamp(order.created_at));
  pushLine(order.delivery_mode === 'pickup' ? '[ รับเองที่ร้าน - ชำระแล้ว ]' : '[ ไรเดอร์ DUMRI มารับ ]');
  pushLine(eqSep);

  // Align Left
  pushCmd(0x1b, 0x61, 0x00);

  if (ticketType === 'bag') {
    pushLine(`ลูกค้า: ${order.customer_name}`);
    if (order.contact_phone) pushLine(`โทร: ${order.contact_phone}`);
    if (order.delivery_mode === 'delivery' && order.drop_address) {
      pushLine(`ส่งที่: ${order.drop_address.slice(0, cols - 6)}`);
    }
    pushLine(lineSep);
  }

  // Items
  for (const it of order.order_items) {
    if (ticketType === 'kitchen') {
      pushCmd(0x1b, 0x45, 0x01);
      pushLine(`${it.quantity}x ${it.item_name}`);
      pushCmd(0x1b, 0x45, 0x00);
    } else {
      pushLine(padTwoCol(`${it.quantity}x ${it.item_name}`, `${formatBaht(it.line_total)}B`, cols));
    }
    for (const opt of it.order_item_options || []) {
      pushLine(`  + ${opt.option_name}`);
    }
    if (it.note) {
      pushCmd(0x1b, 0x45, 0x01);
      pushLine(`  * หมายเหตุ: ${it.note}`);
      pushCmd(0x1b, 0x45, 0x00);
    }
  }

  pushLine(lineSep);

  if (ticketType === 'kitchen') {
    const qty = order.order_items.reduce((s, i) => s + i.quantity, 0);
    pushCmd(0x1b, 0x61, 0x01);
    pushLine(`รวม ${qty} รายการ - ตรวจครบก่อนปิดถุง`);
  } else if (ticketType === 'merchant') {
    const preVatEsc =
      order.vat_enabled && order.vat_mode === 'inclusive'
        ? Number(order.pre_vat_subtotal ?? order.subtotal)
        : order.subtotal;
    pushLine(
      padTwoCol(
        order.vat_enabled ? 'ยอดขายอาหาร (ก่อน VAT)' : 'ยอดขายค่าอาหาร',
        `${formatBaht(preVatEsc)}B`,
        cols
      )
    );
    if (Number(order.merchant_discount_amount || 0) > 0) {
      pushLine(
        padTwoCol(
          '-ส่วนลดโปรโมชั่นร้าน',
          `-${formatBaht(order.merchant_discount_amount || 0)}B`,
          cols
        )
      );
    }
    pushLine(padTwoCol(`หัก GP (${order.gp_percent}%)`, `-${formatBaht(order.gp_amount)}B`, cols));
    pushLine(padTwoCol('ค่าบริการระบบร้าน', `-${formatBaht(order.merchant_platform_fee)}B`, cols));
    if (order.vat_enabled && order.vat_mode === 'exclusive' && Number(order.vat_amount || 0) > 0) {
      pushLine(
        padTwoCol(
          `+VAT ${order.vat_rate || 7}% (คืนร้าน 100%)`,
          `+${formatBaht(order.vat_amount || 0)}B`,
          cols
        )
      );
    } else if (order.vat_enabled && Number(order.vat_amount || 0) > 0) {
      pushLine(
        padTwoCol(
          `+VAT ${order.vat_rate || 7}% (คืนร้าน 100%)`,
          `+${formatBaht(order.vat_amount || 0)}B`,
          cols
        )
      );
    }
    pushLine(lineSep);
    pushCmd(0x1b, 0x45, 0x01);
    pushLine(padTwoCol('ร้านรับสุทธิ', `${formatBaht(order.merchant_payout)}B`, cols));
    pushCmd(0x1b, 0x45, 0x00);
  } else {
    // Bag slip: ZERO GP (with ABB VAT breakdown & merchant promo discount when present)
    if (order.vat_enabled && Number(order.vat_amount || 0) > 0) {
      pushLine(padTwoCol('ค่าอาหาร (ก่อน VAT)', `${formatBaht(order.pre_vat_subtotal ?? order.subtotal)}B`, cols));
      if (Number(order.merchant_discount_amount || 0) > 0) {
        pushLine(
          padTwoCol(
            '-ส่วนลดโปรโมชั่นร้าน',
            `-${formatBaht(order.merchant_discount_amount || 0)}B`,
            cols
          )
        );
      }
      if (order.vat_mode === 'exclusive') {
        pushLine(padTwoCol(`+VAT ${order.vat_rate}%`, `+${formatBaht(order.vat_amount || 0)}B`, cols));
      } else {
        pushLine(padTwoCol(`VAT ${order.vat_rate}%`, `${formatBaht(order.vat_amount || 0)}B`, cols));
      }
    } else {
      pushLine(padTwoCol('ค่าอาหาร', `${formatBaht(order.subtotal)}B`, cols));
      if (Number(order.merchant_discount_amount || 0) > 0) {
        pushLine(
          padTwoCol(
            '-ส่วนลดโปรโมชั่นร้าน',
            `-${formatBaht(order.merchant_discount_amount || 0)}B`,
            cols
          )
        );
      }
    }
    if (order.delivery_mode === 'delivery') {
      pushLine(padTwoCol('ค่าส่ง', `${formatBaht(order.delivery_fee)}B`, cols));
    }
    pushLine(padTwoCol('ค่าระบบแพลตฟอร์ม', `${formatBaht(order.platform_fee)}B`, cols));
    pushLine(lineSep);
    pushCmd(0x1b, 0x45, 0x01);
    pushLine(padTwoCol('รวมสุทธิ', `${formatBaht(order.total_amount)}B`, cols));
    pushCmd(0x1b, 0x61, 0x01);
    pushLine(getPaymentBannerText(order).label);
    pushCmd(0x1b, 0x45, 0x00);
    pushLine(opts?.footerNote || 'ขอบคุณที่ใช้บริการ DUMRI');
  }

  // Feed 4 lines
  pushLine('');
  pushLine('');
  pushLine('');
  pushLine('');

  // Optional Cash Drawer Kick (ESC p 0 25 250)
  if (opts?.openCashDrawer) {
    pushCmd(0x1b, 0x70, 0x00, 0x19, 0xfa);
  }

  // GS V 66 0 (Partial Cut)
  pushCmd(0x1d, 0x56, 0x42, 0x00);

  return concatByteArrays(chunks);
}

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out +=
      BASE64_CHARS[(n >> 18) & 63] +
      BASE64_CHARS[(n >> 12) & 63] +
      BASE64_CHARS[(n >> 6) & 63] +
      BASE64_CHARS[n & 63];
  }
  if (i < bytes.length) {
    const rem = bytes.length - i;
    const n = (bytes[i] << 16) | (rem === 2 ? bytes[i + 1] << 8 : 0);
    out += BASE64_CHARS[(n >> 18) & 63] + BASE64_CHARS[(n >> 12) & 63];
    out += rem === 2 ? BASE64_CHARS[(n >> 6) & 63] + '=' : '==';
  }
  return out;
}

/**
 * GrabMerchant / LINE MAN-compatible canonical JSON payload sent to external POS Webhooks.
 */
export function buildCanonicalPosOrderPayload(orderRaw: any, fallbackShopName?: string) {
  const order = normalizeReceiptOrder(orderRaw, fallbackShopName);
  return {
    order_id: order.id,
    order_no: order.order_no,
    shop_order_seq: order.shop_order_seq ?? null,
    shop_name: order.shop_name,
    delivery_mode: order.delivery_mode,
    payment_method: order.payment_method,
    payment_status: order.payment_status,
    customer: {
      name: order.customer_name,
      phone: order.contact_phone || null,
      address: order.drop_address || null,
      detail: order.drop_detail || null,
    },
    pricing: {
      currency: 'THB',
      subtotal: order.subtotal,
      delivery_fee: order.delivery_fee,
      platform_fee: order.platform_fee,
      total_amount: order.total_amount,
    },
    items: order.order_items.map((it) => ({
      id: it.id,
      name: it.item_name,
      quantity: it.quantity,
      line_total: it.line_total,
      note: it.note || null,
      modifiers: (it.order_item_options || []).map((o) => ({
        name: o.option_name,
        extra_price: o.extra_price || 0,
      })),
    })),
    created_at: order.created_at,
  };
}
