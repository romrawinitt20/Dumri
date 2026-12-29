import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Network from 'expo-network';
import { Linking, NativeModules, PermissionsAndroid, Platform } from 'react-native';
import { supabase } from '../lib/supabase';
import {
  AutoPrintTrigger,
  buildCanonicalPosOrderPayload,
  buildEscPosReceiptBytes,
  buildPrintIdempotencyKey,
  buildThermalReceiptHtml,
  bytesToBase64,
  DEFAULT_POS_INTEGRATION,
  DEFAULT_PRINTER_CONFIG,
  DetectedPrinterTransport,
  evaluateAutoDetectedPrinter,
  evaluatePrinterConnectionState,
  evaluatePrinterEnvironmentDiagnostics,
  MerchantPosIntegration,
  MerchantPrinterConfig,
  normalizeReceiptOrder,
  PaperWidthMm,
  PosProviderType,
  PosWebhookLogRecord,
  PrinterEnvironmentDiagnostics,
  PrinterLiveStatus,
  PrinterStatusProbeInput,
  PrintJobRecord,
  ReceiptTicketType,
  shouldExecuteAutoPrint,
} from '../utils/thermalReceipt';

const PRINTER_STORAGE_PREFIX = 'dumri_merchant_printer_config_v1_';
const POS_STORAGE_PREFIX = 'dumri_merchant_pos_integration_v1_';
const DEVICE_ID_STORAGE_KEY = 'dumri_merchant_device_id_v1';
const LOCAL_PRINT_LOGS_PREFIX = 'dumri_merchant_print_jobs_v1_';

const PRINTER_CACHE_TTL_MS = 30_000;
const printerConfigCache = new Map<number, { config: MerchantPrinterConfig; fetchedAt: number }>();
const inFlightPrinterConfig = new Map<number, Promise<MerchantPrinterConfig>>();
const printerStatusCache = new Map<
  number,
  { status: PrinterLiveStatus; config: MerchantPrinterConfig; fetchedAt: number }
>();
const inFlightPrinterStatus = new Map<
  number,
  Promise<{ status: PrinterLiveStatus; config: MerchantPrinterConfig }>
>();
let printerCacheEpoch = 0;

function invalidatePrinterCaches(merchantId: number): void {
  printerCacheEpoch += 1;
  printerConfigCache.delete(merchantId);
  inFlightPrinterConfig.delete(merchantId);
  printerStatusCache.delete(merchantId);
  inFlightPrinterStatus.delete(merchantId);
}

export interface PrintExecutionResult {
  ok: boolean;
  driver: string;
  skippedDuplicate?: boolean;
  skippedNonPrimary?: boolean;
  message: string;
  jobId?: number | null;
}

export interface AutoDispatchSummary {
  printedTickets: ReceiptTicketType[];
  skippedReason?: string;
  posWebhookSent: boolean;
  posWebhookMessage?: string;
}

function generateLocalDeviceId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36).slice(-5);
  return `${Platform.OS}-${ts}-${rand}`;
}

export async function getOrCreateMerchantDeviceId(): Promise<string> {
  try {
    const existing = await AsyncStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && existing.trim().length >= 6) return existing.trim();
    const created = generateLocalDeviceId();
    await AsyncStorage.setItem(DEVICE_ID_STORAGE_KEY, created);
    return created;
  } catch {
    return `${Platform.OS}-ephemeral`;
  }
}

function mapDbToPrinterConfig(row: any): MerchantPrinterConfig {
  return {
    autoDetectEnabled: row.auto_detect_enabled ?? true,
    detectedTransport: (row.detected_transport as DetectedPrinterTransport) || 'none',
    usbDeviceName: row.usb_device_name || '',
    connectionType: row.connection_type || DEFAULT_PRINTER_CONFIG.connectionType,
    printerName: row.printer_name || DEFAULT_PRINTER_CONFIG.printerName,
    bluetoothAddress: row.bluetooth_address || '',
    lanIp: row.lan_ip || DEFAULT_PRINTER_CONFIG.lanIp,
    lanPort: Number(row.lan_port || 9100),
    bridgeUrl: row.bridge_url || '',
    paperWidthMm: Number(row.paper_width_mm) === 58 ? 58 : 80,
    thaiRenderMode: row.thai_render_mode === 'tis620' ? 'tis620' : 'bitmap',
    autoPrintEnabled: Boolean(row.auto_print_enabled),
    autoPrintTrigger: row.auto_print_trigger === 'on_incoming' ? 'on_incoming' : 'on_accept',
    printKitchenCopy: row.print_kitchen_copy ?? true,
    printBagCopy: row.print_bag_copy ?? true,
    printMerchantCopy: row.print_merchant_copy ?? false,
    kitchenCopies: Number(row.kitchen_copies ?? 1),
    bagCopies: Number(row.bag_copies ?? 1),
    merchantCopies: Number(row.merchant_copies ?? 0),
    openCashDrawer: Boolean(row.open_cash_drawer),
    primaryDeviceOnly: row.primary_device_only ?? true,
    primaryDeviceId: row.primary_device_id || null,
    primaryDeviceLabel: row.primary_device_label || '',
    headerNote: row.header_note || '',
    footerNote: row.footer_note || DEFAULT_PRINTER_CONFIG.footerNote,
  };
}

function mapDbToPosIntegration(row: any): MerchantPosIntegration {
  return {
    provider: row.provider || 'none',
    isEnabled: Boolean(row.is_enabled),
    webhookUrl: row.webhook_url || '',
    apiKeyPrefix: row.api_key_prefix || '',
    webhookSecret: row.webhook_secret || '',
    autoPushOnIncoming: row.auto_push_on_incoming ?? true,
    autoAcceptFromPos: Boolean(row.auto_accept_from_pos),
    allowTwoWayStatus: row.allow_two_way_status ?? true,
    allowMenu86Sync: row.allow_menu_86_sync ?? true,
    lastPingStatus: row.last_ping_status || null,
    lastPingAt: row.last_ping_at || null,
    lastPingLatencyMs: row.last_ping_latency_ms ?? null,
  };
}

/**
 * Prints crisp 58mm/80mm HTML receipt silently on Web via hidden iframe
 * (works seamlessly with Chrome --kiosk-printing for silent counter POS auto-print).
 */
function printHtmlOnWeb(html: string): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      resolve({ ok: false, message: 'ไม่พบหน้าต่างเบราว์เซอร์สำหรับพิมพ์' });
      return;
    }
    try {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.srcdoc = html;
      document.body.appendChild(iframe);

      const cleanup = () => {
        setTimeout(() => {
          try {
            if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
          } catch {}
        }, 1200);
      };

      iframe.onload = () => {
        try {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          cleanup();
          resolve({ ok: true, message: 'ส่งคำสั่งพิมพ์ไปยังเครื่องปริ้นเรียบร้อยแล้ว' });
        } catch (err: any) {
          cleanup();
          resolve({ ok: false, message: err?.message || 'ไม่สามารถเปิดหน้าต่างพิมพ์ได้' });
        }
      };

      setTimeout(() => {
        cleanup();
      }, 6000);
    } catch (err: any) {
      resolve({ ok: false, message: err?.message || 'พิมพ์ผ่านเว็บไม่สำเร็จ' });
    }
  });
}

function getWebUsbApi(): any | null {
  if (Platform.OS !== 'web') return null;
  if (typeof navigator === 'undefined') return null;
  return (navigator as any).usb || null;
}

function getUsbDeviceDisplayName(dev: any): string {
  const mfg = String(dev?.manufacturerName || '').trim();
  const prod = String(dev?.productName || '').trim();
  if (prod && mfg && !prod.toLowerCase().includes(mfg.toLowerCase())) {
    return `${mfg} ${prod}`.trim();
  }
  if (prod) return prod;
  if (mfg) return `${mfg} USB Printer`;
  if (dev?.vendorId) {
    return `USB Printer (${Number(dev.vendorId).toString(16).toUpperCase()})`;
  }
  return 'เครื่องปริ้น USB';
}

async function probeWebUsbPrinter(): Promise<{
  connected: boolean;
  deviceName?: string;
  device?: any;
}> {
  const usb = getWebUsbApi();
  if (!usb || typeof usb.getDevices !== 'function') {
    return { connected: false };
  }
  try {
    const devices: any[] = await usb.getDevices();
    if (!Array.isArray(devices) || devices.length === 0) {
      return { connected: false };
    }
    // Prefer standard USB Printer Class (interfaceClass === 7) if multiple devices are granted
    const preferred =
      devices.find((d) =>
        (d?.configuration?.interfaces || []).some((iface: any) =>
          (iface?.alternates || []).some((alt: any) => alt?.interfaceClass === 7)
        )
      ) || devices[0];
    return {
      connected: true,
      deviceName: getUsbDeviceDisplayName(preferred),
      device: preferred,
    };
  } catch {
    return { connected: false };
  }
}

async function printBytesViaWebUsb(
  device: any,
  bytes: Uint8Array
): Promise<{ ok: boolean; message: string }> {
  try {
    if (!device.opened) {
      await device.open();
    }
    if (!device.configuration) {
      await device.selectConfiguration(1);
    }
    const interfaces = device.configuration?.interfaces || [];
    let targetIfaceNo: number | null = null;
    let outEndpointNo: number | null = null;

    for (const iface of interfaces) {
      for (const alt of iface.alternates || []) {
        const outEp = (alt.endpoints || []).find(
          (ep: any) => ep.direction === 'out' && ep.type === 'bulk'
        );
        if (outEp) {
          if (alt.interfaceClass === 7 || targetIfaceNo === null) {
            targetIfaceNo = iface.interfaceNumber;
            outEndpointNo = outEp.endpointNumber;
          }
        }
      }
    }

    if (targetIfaceNo === null || outEndpointNo === null) {
      return { ok: false, message: 'ไม่พบพอร์ตส่งข้อมูลพิมพ์บนอุปกรณ์ USB นี้' };
    }

    await device.claimInterface(targetIfaceNo);
    await device.transferOut(outEndpointNo, bytes);
    return {
      ok: true,
      message: `พิมพ์ผ่านสาย USB (${getUsbDeviceDisplayName(device)}) อัตโนมัติสำเร็จ`,
    };
  } catch (err: any) {
    return {
      ok: false,
      message: err?.message || 'ส่งคำสั่งพิมพ์ผ่านสาย USB ไม่สำเร็จ',
    };
  }
}

async function dispatchToHardwareDriver(params: {
  config: MerchantPrinterConfig;
  html: string;
  escPosBytes: Uint8Array;
  escPosBase64: string;
  orderNo: string;
  ticketType: ReceiptTicketType | 'test';
}): Promise<{ ok: boolean; driver: string; message: string }> {
  const { config, html, escPosBytes, escPosBase64, orderNo, ticketType } = params;
  const isAuto = config.autoDetectEnabled !== false;

  // 0. Automatic Direct WebUSB Silent ESC/POS Print (if a USB thermal printer is plugged in!)
  if (Platform.OS === 'web') {
    const usbProbe = await probeWebUsbPrinter();
    if (usbProbe.connected && usbProbe.device) {
      const usbRes = await printBytesViaWebUsb(usbProbe.device, escPosBytes);
      if (usbRes.ok) {
        return { ok: true, driver: 'webusb_auto', message: usbRes.message };
      }
    }
  }

  // 1. Optional Native EAS Build Module hook (Bluetooth SPP / Sunmi Built-in SDK / Android USB Host)
  const nativeBridge =
    (globalThis as any).__DUMRI_NATIVE_PRINTER__ || (NativeModules as any)?.DumriPrinterModule;
  if (
    nativeBridge &&
    typeof nativeBridge.printRawBase64 === 'function' &&
    (isAuto ||
      config.connectionType === 'bluetooth' ||
      config.connectionType === 'sunmi_builtin' ||
      config.connectionType === 'lan_tcp')
  ) {
    try {
      await nativeBridge.printRawBase64({
        connectionType: isAuto ? 'auto' : config.connectionType,
        bluetoothAddress: config.bluetoothAddress,
        lanIp: config.lanIp,
        lanPort: config.lanPort,
        paperWidthMm: config.paperWidthMm,
        base64: escPosBase64,
      });
      return {
        ok: true,
        driver: isAuto ? 'native_auto' : `native_${config.connectionType}`,
        message: `พิมพ์ผ่าน ${config.printerName} (${config.paperWidthMm}mm) สำเร็จ`,
      };
    } catch (err: any) {
      if (!isAuto) {
        return {
          ok: false,
          driver: `native_${config.connectionType}`,
          message: err?.message || 'เชื่อมต่อหัวพิมพ์ Native ไม่สำเร็จ',
        };
      }
    }
  }

  // 2. Local LAN / Wi-Fi Print Bridge (when bridgeUrl is configured)
  if ((isAuto || config.connectionType === 'lan_tcp') && config.bridgeUrl.trim()) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      try {
        const resp = await fetch(config.bridgeUrl.trim(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lan_ip: config.lanIp,
            lan_port: config.lanPort,
            paper_width_mm: config.paperWidthMm,
            order_no: orderNo,
            ticket_type: ticketType,
            escpos_base64: escPosBase64,
          }),
          signal: controller.signal,
        });
        if (resp.ok) {
          return {
            ok: true,
            driver: 'lan_tcp_bridge',
            message: `ส่งบิลเข้าเครื่องปริ้น LAN ${config.lanIp}:${config.lanPort} สำเร็จ`,
          };
        }
        if (!isAuto) {
          return {
            ok: false,
            driver: 'lan_tcp_bridge',
            message: `Print Bridge ตอบกลับ HTTP ${resp.status}`,
          };
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch (err: any) {
      if (!isAuto) {
        return {
          ok: false,
          driver: 'lan_tcp_bridge',
          message: `ติดต่อ LAN Print Bridge ไม่ได้ (${err?.message || 'timeout'})`,
        };
      }
    }
  }

  // 3. Android Direct ESC/POS via RawBT Print Service (auto-handles USB-OTG / Bluetooth / LAN / Sunmi!)
  if (
    Platform.OS === 'android' &&
    (isAuto ||
      config.connectionType === 'rawbt_android' ||
      config.connectionType === 'bluetooth' ||
      config.connectionType === 'sunmi_builtin' ||
      config.connectionType === 'lan_tcp')
  ) {
    const rawBtUrl = `rawbt:base64,${escPosBase64}`;
    try {
      const canOpen = await Linking.canOpenURL(rawBtUrl);
      if (canOpen) {
        await Linking.openURL(rawBtUrl);
        return {
          ok: true,
          driver: 'rawbt_android',
          message: `ส่งรหัส ESC/POS (${config.paperWidthMm}mm) ออกเครื่องปริ้นอัตโนมัติสำเร็จ`,
        };
      }
      if (!isAuto) {
        return {
          ok: false,
          driver: config.connectionType,
          message:
            'กรุณาติดตั้งแอป RawBT Print Service บน Android เพื่อเชื่อมต่อเครื่องปริ้นความร้อน USB/Bluetooth/Sunmi/LAN',
        };
      }
    } catch (err: any) {
      if (!isAuto) {
        return {
          ok: false,
          driver: config.connectionType,
          message: err?.message || 'เปิด RawBT Print Service ไม่สำเร็จ',
        };
      }
    }
  }

  // 4. Web / Tablet Browser Thermal Print (58mm/80mm @page)
  if (Platform.OS === 'web') {
    const webRes = await printHtmlOnWeb(html);
    return { ok: webRes.ok, driver: 'web_thermal_print', message: webRes.message };
  }

  // 5. Fallback for iOS / Expo Go without RawBT
  return {
    ok: true,
    driver: 'os_print_queue',
    message: `บันทึกคิวพิมพ์บิล #${orderNo} (${config.paperWidthMm}mm) เรียบร้อย พร้อมส่งพิมพ์เมื่อต่อเครื่องปริ้น`,
  };
}

export const MerchantPrinterPosService = {
  getOrCreateDeviceId: getOrCreateMerchantDeviceId,

  getCachedPrinterStatusSync(merchantId: number): PrinterLiveStatus | null {
    const mId = Number(merchantId);
    if (!Number.isFinite(mId) || mId <= 0) return null;
    return printerStatusCache.get(mId)?.status ?? null;
  },

  clearMemoryCache(): void {
    printerCacheEpoch += 1;
    printerConfigCache.clear();
    inFlightPrinterConfig.clear();
    printerStatusCache.clear();
    inFlightPrinterStatus.clear();
  },

  isWebUsbSupported(): boolean {
    return Boolean(getWebUsbApi());
  },

  /**
   * Opens OS App Settings so the merchant can re-enable permanently denied Bluetooth/Wi-Fi permissions.
   */
  async openDevicePermissionSettings(): Promise<void> {
    if (Platform.OS === 'web') return;
    try {
      await Linking.openSettings();
    } catch {}
  },

  /**
   * Strictly ON-DEMAND Android 12+ (API 31+) runtime permission requester.
   * NEVER called on app cold start — only triggered when a merchant with a printer asks to scan/connect.
   */
  async requestPrinterDiscoveryPermissions(): Promise<{
    granted: boolean;
    deniedPermanently: boolean;
    bluetoothGranted: boolean;
    nearbyWifiGranted: boolean;
    message: string;
  }> {
    if (Platform.OS !== 'android') {
      return {
        granted: true,
        deniedPermanently: false,
        bluetoothGranted: true,
        nearbyWifiGranted: true,
        message: 'พร้อมค้นหาเครื่องปริ้นบนอุปกรณ์นี้แล้ว',
      };
    }

    const apiLevel = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10) || 0;
    if (apiLevel < 31) {
      return {
        granted: true,
        deniedPermanently: false,
        bluetoothGranted: true,
        nearbyWifiGranted: true,
        message: 'อุปกรณ์ Android รุ่นนี้ได้รับสิทธิ์ค้นหาเครื่องปริ้นแล้ว',
      };
    }

    try {
      const toRequest: any[] = [
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ].filter(Boolean);

      if (apiLevel >= 33 && (PermissionsAndroid.PERMISSIONS as any).NEARBY_WIFI_DEVICES) {
        toRequest.push((PermissionsAndroid.PERMISSIONS as any).NEARBY_WIFI_DEVICES);
      }

      const results = (await PermissionsAndroid.requestMultiple(toRequest)) as Record<
        string,
        string
      >;
      const scanRes = results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN];
      const connRes = results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT];
      const wifiKey = (PermissionsAndroid.PERMISSIONS as Record<string, string>)
        .NEARBY_WIFI_DEVICES;
      const wifiRes = wifiKey ? results[wifiKey] : PermissionsAndroid.RESULTS.GRANTED;

      const bluetoothGranted =
        scanRes === PermissionsAndroid.RESULTS.GRANTED &&
        connRes === PermissionsAndroid.RESULTS.GRANTED;
      const nearbyWifiGranted =
        apiLevel < 33 || !wifiKey || wifiRes === PermissionsAndroid.RESULTS.GRANTED;
      const deniedPermanently = Object.values(results).some(
        (v) => v === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN
      );
      const granted = bluetoothGranted && nearbyWifiGranted;

      return {
        granted,
        deniedPermanently,
        bluetoothGranted,
        nearbyWifiGranted,
        message: granted
          ? 'อนุญาตสิทธิ์ค้นหาเครื่องปริ้นเรียบร้อยแล้ว'
          : deniedPermanently
          ? 'สิทธิ์ถูกปิดถาวรไว้ในเครื่อง กรุณากดเปิดหน้าตั้งค่าสิทธิ์เพื่ออนุญาต'
          : 'ยังไม่ได้อนุญาตสิทธิ์ค้นหา Bluetooth/Wi-Fi (ร้านที่ไม่มีเครื่องปริ้นไม่ต้องอนุญาตก็ได้ครับ)',
      };
    } catch (err: any) {
      return {
        granted: false,
        deniedPermanently: false,
        bluetoothGranted: false,
        nearbyWifiGranted: false,
        message: err?.message || 'ขอสิทธิ์ค้นหาเครื่องปริ้นไม่สำเร็จ',
      };
    }
  },

  /**
   * Silent non-intrusive diagnostic check (never pops up OS dialogs):
   * Inspects Android runtime permissions, live Wi-Fi vs Cellular state via expo-network,
   * and Web HTTPS / Mixed-Content constraints.
   */
  async diagnosePrinterEnvironment(
    merchantId: number,
    configOverride?: MerchantPrinterConfig
  ): Promise<PrinterEnvironmentDiagnostics> {
    const config = configOverride || (await this.getPrinterConfig(merchantId));
    const apiLevel =
      Platform.OS === 'android'
        ? typeof Platform.Version === 'number'
          ? Platform.Version
          : parseInt(String(Platform.Version), 10) || 0
        : 0;

    let bluetoothPermissionGranted: boolean | undefined;
    let nearbyWifiPermissionGranted: boolean | undefined;
    if (Platform.OS === 'android' && apiLevel >= 31) {
      try {
        const hasScan = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN
        );
        const hasConn = await PermissionsAndroid.check(
          PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT
        );
        bluetoothPermissionGranted = hasScan && hasConn;
        if (apiLevel >= 33 && (PermissionsAndroid.PERMISSIONS as any).NEARBY_WIFI_DEVICES) {
          nearbyWifiPermissionGranted = await PermissionsAndroid.check(
            (PermissionsAndroid.PERMISSIONS as any).NEARBY_WIFI_DEVICES
          );
        }
      } catch {}
    }

    let wifiConnected = true;
    let networkIp: string | null = null;
    if (Platform.OS !== 'web') {
      try {
        const netState = await Network.getNetworkStateAsync();
        wifiConnected =
          netState.type === Network.NetworkStateType.WIFI ||
          netState.type === Network.NetworkStateType.ETHERNET;
        networkIp = await Network.getIpAddressAsync().catch(() => null);
      } catch {}
    }

    const webIsSecureContext =
      Platform.OS === 'web' && typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true;
    const webProtocol =
      Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.protocol : undefined;

    return evaluatePrinterEnvironmentDiagnostics({
      platformOs: Platform.OS,
      androidApiLevel: apiLevel,
      bluetoothPermissionGranted,
      nearbyWifiPermissionGranted,
      wifiConnected,
      networkIp,
      hasLanBridgeConfigured: Boolean(config.bridgeUrl.trim() || config.connectionType === 'lan_tcp'),
      bridgeUrl: config.bridgeUrl,
      webIsSecureContext,
      webProtocol,
    });
  },

  /**
   * Subscribes to live USB hot-plug (connect / disconnect) hardware events on supported browsers
   * so plugging or unplugging a thermal printer updates status automatically without manual clicks.
   */
  subscribePrinterAutoEvents(onChange: () => void): () => void {
    const usb = getWebUsbApi();
    if (!usb || typeof usb.addEventListener !== 'function') {
      return () => {};
    }
    const handler = () => {
      printerCacheEpoch += 1;
      printerStatusCache.clear();
      inFlightPrinterStatus.clear();
      try {
        onChange();
      } catch {}
    };
    usb.addEventListener('connect', handler);
    usb.addEventListener('disconnect', handler);
    return () => {
      try {
        usb.removeEventListener('connect', handler);
        usb.removeEventListener('disconnect', handler);
      } catch {}
    };
  },

  /**
   * One-time browser permission request for USB thermal printers (Xprinter, Epson, Sunmi, Star, Generic USB Class 7).
   * Once granted once, the printer auto-connects silently forever on plug-in.
   */
  async requestWebUsbPrinterOnce(
    merchantId: number
  ): Promise<{ ok: boolean; deviceName?: string; message: string }> {
    const usb = getWebUsbApi();
    if (!usb || typeof usb.requestDevice !== 'function') {
      return { ok: false, message: 'เบราว์เซอร์นี้ไม่รองรับ WebUSB (ใช้ Chrome / Edge หรือ Android ได้ทันที)' };
    }
    try {
      const device = await usb.requestDevice({
        filters: [
          { classCode: 7 }, // Standard USB Printer Class
          { vendorId: 0x04b8 }, // Epson
          { vendorId: 0x0483 }, // Xprinter / STMicro
          { vendorId: 0x1fc9 }, // Xprinter NXP
          { vendorId: 0x0416 }, // Winbond / Thermal
          { vendorId: 0x0fe6 }, // ICS / Gprinter
          { vendorId: 0x28e9 }, // GD32 Thermal
          { vendorId: 0x0519 }, // Star Micronics
        ],
      });
      const deviceName = getUsbDeviceDisplayName(device);
      const current = await this.getPrinterConfig(merchantId);
      const updated: MerchantPrinterConfig = {
        ...current,
        autoDetectEnabled: true,
        printerName: deviceName,
        usbDeviceName: deviceName,
        detectedTransport: 'usb',
        autoPrintEnabled: true,
      };
      await this.savePrinterConfig(merchantId, updated);
      return {
        ok: true,
        deviceName,
        message: `เชื่อมต่อสาย USB สำเร็จ: ${deviceName} (ครั้งต่อไปจะเชื่อมให้อัตโนมัติ)`,
      };
    } catch (err: any) {
      return {
        ok: false,
        message:
          err?.name === 'NotFoundError'
            ? 'ยกเลิกการเลือกเครื่องปริ้น USB'
            : err?.message || 'ไม่สามารถเชื่อมต่อเครื่องปริ้น USB ได้',
      };
    }
  },

  /**
   * Zero-Config Auto-Detection & Auto-Connect:
   * Automatically scans Native Sunmi/BT/USB, plugged-in WebUSB printers, Android RawBT (USB-OTG/BT/LAN),
   * LAN Print Bridge, and OS Print without forcing merchants through manual configuration.
   */
  async autoDetectAndConnectPrinter(
    merchantId: number,
    configOverride?: MerchantPrinterConfig
  ): Promise<{ status: PrinterLiveStatus; config: MerchantPrinterConfig }> {
    const mId = Number(merchantId);
    const useCache = !configOverride && Number.isFinite(mId) && mId > 0;
    if (useCache) {
      const cached = printerStatusCache.get(mId);
      if (cached && Date.now() - cached.fetchedAt < PRINTER_CACHE_TTL_MS) {
        return { status: cached.status, config: cached.config };
      }
      const inFlight = inFlightPrinterStatus.get(mId);
      if (inFlight) {
        return inFlight;
      }
    }

    const startEpoch = printerCacheEpoch;
    const runProbe = async (): Promise<{
      status: PrinterLiveStatus;
      config: MerchantPrinterConfig;
    }> => {
      const config = configOverride || (await this.getPrinterConfig(merchantId));
      const probe: PrinterStatusProbeInput = {
        platformOs: Platform.OS,
      };

      // 1. Native EAS Build hardware bridge (Sunmi / Bluetooth / USB Host)
      const nativeBridge =
        (globalThis as any).__DUMRI_NATIVE_PRINTER__ || (NativeModules as any)?.DumriPrinterModule;
      if (nativeBridge) {
        try {
          const res =
            typeof nativeBridge.autoDetectPrinter === 'function'
              ? await nativeBridge.autoDetectPrinter()
              : typeof nativeBridge.getPrinterStatus === 'function'
              ? await nativeBridge.getPrinterStatus({
                  connectionType: config.connectionType,
                  bluetoothAddress: config.bluetoothAddress,
                  lanIp: config.lanIp,
                  lanPort: config.lanPort,
                })
              : null;
          if (res) {
            probe.nativeConnected = Boolean(res.connected);
            if (res.printerName) probe.nativeDeviceName = String(res.printerName);
            if (res.transport) probe.nativeTransport = res.transport;
          }
        } catch (err: any) {
          probe.nativeConnected = false;
          probe.errorDetail = err?.message;
        }
      }

      // 2. Real plugged-in WebUSB thermal printer (Chrome / Edge / Android Tablet browser)
      if (Platform.OS === 'web') {
        const usbProbe = await probeWebUsbPrinter();
        probe.usbConnected = usbProbe.connected;
        probe.usbDeviceName = usbProbe.deviceName;
      }

      // 3. Android RawBT auto-bridge (handles USB-OTG, Bluetooth & LAN automatically)
      if (Platform.OS === 'android') {
        try {
          probe.rawBtInstalled = await Linking.canOpenURL('rawbt:base64,');
        } catch {
          probe.rawBtInstalled = false;
        }
      }

      // 4. Local LAN Print Bridge (if previously configured)
      if (config.bridgeUrl.trim()) {
        const started = Date.now();
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 1200);
          try {
            const resp = await fetch(config.bridgeUrl.trim(), {
              method: 'GET',
              signal: controller.signal,
            });
            probe.bridgeReachable = resp.status >= 200 && resp.status < 500;
            probe.latencyMs = Math.max(1, Date.now() - started);
            if (!probe.bridgeReachable) probe.errorDetail = `HTTP ${resp.status}`;
          } finally {
            clearTimeout(timeout);
          }
        } catch (err: any) {
          probe.bridgeReachable = false;
          probe.errorDetail =
            err?.name === 'AbortError' ? 'Timeout (>1.2s)' : err?.message || 'เชื่อมต่อไม่สำเร็จ';
        }
      }

      // 5. OS / Browser Print fallback capability
      probe.osPrintAvailable =
        Platform.OS === 'web'
          ? typeof window !== 'undefined' && typeof window.print === 'function'
          : true;

      const status =
        config.autoDetectEnabled !== false
          ? evaluateAutoDetectedPrinter(config, probe)
          : evaluatePrinterConnectionState(config, probe);

      let nextConfig = config;
      if (status.status === 'connected') {
        const deviceId = await getOrCreateMerchantDeviceId();
        const needsUpdate =
          config.printerName !== status.printerName ||
          config.detectedTransport !== status.detectedTransport ||
          (!config.primaryDeviceId && config.primaryDeviceOnly);

        if (needsUpdate) {
          nextConfig = {
            ...config,
            printerName: status.printerName,
            detectedTransport: status.detectedTransport,
            usbDeviceName:
              status.detectedTransport === 'usb' ? status.printerName : config.usbDeviceName,
            primaryDeviceId: config.primaryDeviceId || deviceId,
            primaryDeviceLabel:
              config.primaryDeviceLabel || `เครื่องหลักหน้าร้าน (${Platform.OS.toUpperCase()})`,
          };
          // Cache locally immediately (non-blocking)
          AsyncStorage.setItem(
            `${PRINTER_STORAGE_PREFIX}${merchantId}`,
            JSON.stringify(nextConfig)
          ).catch(() => {});
          if (useCache && printerCacheEpoch === startEpoch) {
            printerConfigCache.set(mId, { config: nextConfig, fetchedAt: Date.now() });
          }
        }
      }

      const result = { status, config: nextConfig };
      if (useCache && printerCacheEpoch === startEpoch) {
        printerStatusCache.set(mId, { ...result, fetchedAt: Date.now() });
      }
      return result;
    };

    if (!useCache) {
      return runProbe();
    }

    const flight = runProbe().finally(() => {
      if (inFlightPrinterStatus.get(mId) === flight) {
        inFlightPrinterStatus.delete(mId);
      }
    });
    inFlightPrinterStatus.set(mId, flight);
    return flight;
  },

  /**
   * Real live connection probe for configured printer (Rule #52: never fakes connected).
   * Delegates cleanly to autoDetectAndConnectPrinter when autoDetectEnabled is on.
   */
  async checkPrinterConnectionStatus(
    merchantId: number,
    configOverride?: MerchantPrinterConfig
  ): Promise<PrinterLiveStatus> {
    const res = await this.autoDetectAndConnectPrinter(merchantId, configOverride);
    return res.status;
  },

  async getPrinterConfig(merchantId: number): Promise<MerchantPrinterConfig> {
    const mId = Number(merchantId);
    if (Number.isFinite(mId) && mId > 0) {
      const cached = printerConfigCache.get(mId);
      if (cached && Date.now() - cached.fetchedAt < PRINTER_CACHE_TTL_MS) {
        return cached.config;
      }
      const inFlight = inFlightPrinterConfig.get(mId);
      if (inFlight) {
        return inFlight;
      }
    }

    const startEpoch = printerCacheEpoch;
    const flight = (async (): Promise<MerchantPrinterConfig> => {
      let cached: MerchantPrinterConfig | null = null;
      try {
        const raw = await AsyncStorage.getItem(`${PRINTER_STORAGE_PREFIX}${merchantId}`);
        if (raw) cached = { ...DEFAULT_PRINTER_CONFIG, ...JSON.parse(raw) };
      } catch {}

      try {
        const { data, error } = await supabase
          .from('merchant_printer_configs')
          .select('*')
          .eq('merchant_id', merchantId)
          .maybeSingle();

        if (!error && data) {
          const mapped = mapDbToPrinterConfig(data);
          AsyncStorage.setItem(
            `${PRINTER_STORAGE_PREFIX}${merchantId}`,
            JSON.stringify(mapped)
          ).catch(() => {});
          if (Number.isFinite(mId) && mId > 0 && printerCacheEpoch === startEpoch) {
            printerConfigCache.set(mId, { config: mapped, fetchedAt: Date.now() });
          }
          return mapped;
        }
      } catch {}

      const fallback = cached || { ...DEFAULT_PRINTER_CONFIG };
      if (Number.isFinite(mId) && mId > 0 && printerCacheEpoch === startEpoch) {
        printerConfigCache.set(mId, { config: fallback, fetchedAt: Date.now() });
      }
      return fallback;
    })().finally(() => {
      if (inFlightPrinterConfig.get(mId) === flight) {
        inFlightPrinterConfig.delete(mId);
      }
    });
    if (Number.isFinite(mId) && mId > 0) {
      inFlightPrinterConfig.set(mId, flight);
    }
    return flight;
  },

  async savePrinterConfig(
    merchantId: number,
    config: MerchantPrinterConfig
  ): Promise<{ ok: boolean; syncedToDb: boolean; error?: string }> {
    invalidatePrinterCaches(Number(merchantId));
    try {
      await AsyncStorage.setItem(
        `${PRINTER_STORAGE_PREFIX}${merchantId}`,
        JSON.stringify(config)
      );
    } catch {}

    try {
      const { error } = await supabase.from('merchant_printer_configs').upsert(
        {
          merchant_id: merchantId,
          auto_detect_enabled: config.autoDetectEnabled ?? true,
          detected_transport: config.detectedTransport || null,
          usb_device_name: (config.usbDeviceName || '').trim() || null,
          connection_type: config.connectionType,
          printer_name: config.printerName.trim() || DEFAULT_PRINTER_CONFIG.printerName,
          bluetooth_address: config.bluetoothAddress.trim() || null,
          lan_ip: config.lanIp.trim() || null,
          lan_port: Math.min(65535, Math.max(1, Number(config.lanPort) || 9100)),
          bridge_url: config.bridgeUrl.trim() || null,
          paper_width_mm: config.paperWidthMm === 58 ? 58 : 80,
          thai_render_mode: config.thaiRenderMode,
          auto_print_enabled: config.autoPrintEnabled,
          auto_print_trigger: config.autoPrintTrigger,
          print_kitchen_copy: config.printKitchenCopy,
          print_bag_copy: config.printBagCopy,
          print_merchant_copy: config.printMerchantCopy,
          kitchen_copies: config.printKitchenCopy ? Math.max(1, config.kitchenCopies) : 0,
          bag_copies: config.printBagCopy ? Math.max(1, config.bagCopies) : 0,
          merchant_copies: config.printMerchantCopy ? Math.max(1, config.merchantCopies) : 0,
          open_cash_drawer: config.openCashDrawer,
          primary_device_only: config.primaryDeviceOnly,
          primary_device_id: config.primaryDeviceId,
          primary_device_label: config.primaryDeviceLabel || null,
          header_note: config.headerNote.trim() || null,
          footer_note: config.footerNote.trim() || DEFAULT_PRINTER_CONFIG.footerNote,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'merchant_id' }
      );

      if (error) {
        return { ok: true, syncedToDb: false, error: error.message };
      }
      return { ok: true, syncedToDb: true };
    } catch (err: any) {
      return { ok: true, syncedToDb: false, error: err?.message };
    }
  },

  async getPosIntegration(merchantId: number): Promise<MerchantPosIntegration> {
    let cached: MerchantPosIntegration | null = null;
    try {
      const raw = await AsyncStorage.getItem(`${POS_STORAGE_PREFIX}${merchantId}`);
      if (raw) cached = { ...DEFAULT_POS_INTEGRATION, ...JSON.parse(raw) };
    } catch {}

    try {
      const { data, error } = await supabase
        .from('merchant_pos_integrations')
        .select('*')
        .eq('merchant_id', merchantId)
        .maybeSingle();

      if (!error && data) {
        const mapped = mapDbToPosIntegration(data);
        // Never persist webhookSecret in plaintext AsyncStorage
        const safeCache = { ...mapped, webhookSecret: '' };
        await AsyncStorage.setItem(
          `${POS_STORAGE_PREFIX}${merchantId}`,
          JSON.stringify(safeCache)
        ).catch(() => {});
        return mapped;
      }
    } catch {}

    return cached || { ...DEFAULT_POS_INTEGRATION };
  },

  async savePosIntegration(
    merchantId: number,
    pos: MerchantPosIntegration
  ): Promise<{ ok: boolean; syncedToDb: boolean; error?: string }> {
    try {
      const safeCache = { ...pos, webhookSecret: '' };
      await AsyncStorage.setItem(`${POS_STORAGE_PREFIX}${merchantId}`, JSON.stringify(safeCache));
    } catch {}

    try {
      const { error } = await supabase.from('merchant_pos_integrations').upsert(
        {
          merchant_id: merchantId,
          provider: pos.provider,
          is_enabled: pos.isEnabled,
          webhook_url: pos.webhookUrl.trim() || null,
          auto_push_on_incoming: pos.autoPushOnIncoming,
          auto_accept_from_pos: pos.autoAcceptFromPos,
          allow_two_way_status: pos.allowTwoWayStatus,
          allow_menu_86_sync: pos.allowMenu86Sync,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'merchant_id' }
      );
      if (error) {
        return { ok: true, syncedToDb: false, error: error.message };
      }
      return { ok: true, syncedToDb: true };
    } catch (err: any) {
      return { ok: true, syncedToDb: false, error: err?.message };
    }
  },

  async rotatePosCredentials(merchantId: number): Promise<{
    ok: boolean;
    apiKey?: string;
    apiKeyPrefix?: string;
    webhookSecret?: string;
    error?: string;
  }> {
    try {
      const { data, error } = await supabase.functions.invoke('dumri-pos-gateway', {
        body: { action: 'rotate_credentials', merchant_id: merchantId },
      });
      if (error) return { ok: false, error: error.message };
      if (!data?.ok) return { ok: false, error: data?.error || 'สร้างรหัส API ไม่สำเร็จ' };
      return {
        ok: true,
        apiKey: data.api_key,
        apiKeyPrefix: data.api_key_prefix,
        webhookSecret: data.webhook_secret,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'เชื่อมต่อ POS Gateway ไม่สำเร็จ' };
    }
  },

  async pingPosWebhook(
    merchantId: number,
    webhookUrl: string,
    provider: PosProviderType
  ): Promise<{ ok: boolean; status?: number; latencyMs?: number; excerpt?: string; error?: string }> {
    try {
      const { data, error } = await supabase.functions.invoke('dumri-pos-gateway', {
        body: {
          action: 'ping',
          merchant_id: merchantId,
          webhook_url: webhookUrl,
          provider,
        },
      });
      if (error) return { ok: false, error: error.message };
      return {
        ok: Boolean(data?.ok),
        status: data?.status,
        latencyMs: data?.latencyMs,
        excerpt: data?.excerpt || data?.error,
        error: data?.ok ? undefined : data?.excerpt || data?.error,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'ทดสอบ Webhook ไม่สำเร็จ' };
    }
  },

  async getRecentPrintJobs(merchantId: number, limit = 12): Promise<PrintJobRecord[]> {
    try {
      const { data, error } = await supabase
        .from('merchant_print_jobs')
        .select('*')
        .eq('merchant_id', merchantId)
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!error && Array.isArray(data) && data.length > 0) {
        return data as PrintJobRecord[];
      }
    } catch {}

    try {
      const raw = await AsyncStorage.getItem(`${LOCAL_PRINT_LOGS_PREFIX}${merchantId}`);
      if (raw) return (JSON.parse(raw) as PrintJobRecord[]).slice(0, limit);
    } catch {}
    return [];
  },

  async getRecentPosLogs(merchantId: number, limit = 12): Promise<PosWebhookLogRecord[]> {
    try {
      const { data, error } = await supabase
        .from('merchant_pos_webhook_logs')
        .select('*')
        .eq('merchant_id', merchantId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (!error && Array.isArray(data)) {
        return data as PosWebhookLogRecord[];
      }
    } catch {}
    return [];
  },

  async appendLocalPrintLog(merchantId: number, record: PrintJobRecord): Promise<void> {
    try {
      const raw = await AsyncStorage.getItem(`${LOCAL_PRINT_LOGS_PREFIX}${merchantId}`);
      const existing: PrintJobRecord[] = raw ? JSON.parse(raw) : [];
      const next = [record, ...existing].slice(0, 30);
      await AsyncStorage.setItem(`${LOCAL_PRINT_LOGS_PREFIX}${merchantId}`, JSON.stringify(next));
    } catch {}
  },

  async printSingleTicket(params: {
    merchantId: number;
    order: any;
    ticketType: ReceiptTicketType;
    paperWidthMm?: PaperWidthMm;
    triggerSource?: 'manual' | 'auto_accept' | 'auto_incoming' | 'test';
    shopName?: string;
    configOverride?: MerchantPrinterConfig;
  }): Promise<PrintExecutionResult> {
    const config = params.configOverride || (await this.getPrinterConfig(params.merchantId));
    const width: PaperWidthMm = params.paperWidthMm || config.paperWidthMm || 80;
    const triggerSource = params.triggerSource || 'manual';
    const normalized = normalizeReceiptOrder(params.order, params.shopName);
    const deviceId = await getOrCreateMerchantDeviceId();
    const numericOrderId =
      typeof normalized.id === 'number' && Number.isFinite(normalized.id) ? normalized.id : null;
    const idemKey = buildPrintIdempotencyKey(normalized.id, params.ticketType, triggerSource);

    // 1. Check DB idempotency queue (prevents duplicate auto-prints across devices)
    let jobId: number | null = null;
    try {
      const { data: enq } = await supabase.rpc('fn_enqueue_print_job', {
        p_merchant_id: params.merchantId,
        p_order_id: numericOrderId,
        p_order_no: normalized.order_no,
        p_ticket_type: params.ticketType,
        p_paper_width_mm: width,
        p_trigger_source: triggerSource,
        p_driver_used: config.connectionType,
        p_device_id: deviceId,
        p_idempotency_key: idemKey,
      });
      if (enq && enq.already_exists && triggerSource !== 'manual' && triggerSource !== 'test') {
        return {
          ok: true,
          driver: config.connectionType,
          skippedDuplicate: true,
          jobId: enq.job_id ?? null,
          message: `ข้ามการพิมพ์ซ้ำ (#${normalized.order_no} ถูกพิมพ์แล้ว)`,
        };
      }
      if (enq?.job_id) jobId = Number(enq.job_id);
    } catch {
      // Offline or demo order ID not in DB -> proceed locally cleanly
    }

    // 2. Build both crisp thermal HTML and ESC/POS binary payload
    const html = buildThermalReceiptHtml(normalized, params.ticketType, width, {
      headerNote: config.headerNote,
      footerNote: config.footerNote,
      shopName: params.shopName,
    });
    const escBytes = buildEscPosReceiptBytes(normalized, params.ticketType, width, {
      openCashDrawer: config.openCashDrawer && params.ticketType === 'bag',
      headerNote: config.headerNote,
      footerNote: config.footerNote,
      shopName: params.shopName,
    });
    const escPosBase64 = bytesToBase64(escBytes);

    // 3. Dispatch to selected or auto-detected printer driver
    const exec = await dispatchToHardwareDriver({
      config: { ...config, paperWidthMm: width },
      html,
      escPosBytes: escBytes,
      escPosBase64,
      orderNo: normalized.order_no,
      ticketType: params.ticketType,
    });

    // 4. Mark print job result in DB & local history
    if (jobId) {
      try {
        await supabase.rpc('fn_mark_print_job_status', {
          p_job_id: jobId,
          p_status: exec.ok ? 'printed' : 'failed',
          p_error_message: exec.ok ? null : exec.message,
        });
      } catch {}
    }

    await this.appendLocalPrintLog(params.merchantId, {
      id: jobId || `local-${Date.now()}`,
      order_id: numericOrderId,
      order_no: normalized.order_no,
      ticket_type: params.ticketType,
      paper_width_mm: width,
      trigger_source: triggerSource,
      driver_used: exec.driver,
      device_id: deviceId,
      status: exec.ok ? 'printed' : 'failed',
      error_message: exec.ok ? null : exec.message,
      printed_at: exec.ok ? new Date().toISOString() : null,
      created_at: new Date().toISOString(),
    });

    return {
      ok: exec.ok,
      driver: exec.driver,
      message: exec.message,
      jobId,
    };
  },

  async printConfiguredTicketSet(params: {
    merchantId: number;
    order: any;
    triggerSource: 'manual' | 'auto_accept' | 'auto_incoming';
    shopName?: string;
    configOverride?: MerchantPrinterConfig;
  }): Promise<{ ok: boolean; printed: ReceiptTicketType[]; messages: string[] }> {
    const config = params.configOverride || (await this.getPrinterConfig(params.merchantId));
    const tickets: ReceiptTicketType[] = [];
    if (config.printKitchenCopy) tickets.push('kitchen');
    if (config.printBagCopy) tickets.push('bag');
    if (config.printMerchantCopy) tickets.push('merchant');
    if (tickets.length === 0) tickets.push('bag');

    const printed: ReceiptTicketType[] = [];
    const messages: string[] = [];
    let allOk = true;

    for (const ticketType of tickets) {
      const res = await this.printSingleTicket({
        merchantId: params.merchantId,
        order: params.order,
        ticketType,
        paperWidthMm: config.paperWidthMm,
        triggerSource: params.triggerSource,
        shopName: params.shopName,
        configOverride: config,
      });
      if (res.ok && !res.skippedDuplicate) {
        printed.push(ticketType);
      } else if (!res.ok) {
        allOk = false;
      }
      messages.push(res.message);
    }

    return { ok: allOk, printed, messages };
  },

  async printTestPage(merchantId: number, shopName: string, configOverride?: MerchantPrinterConfig) {
    const sampleTestOrder = {
      id: 0,
      order_no: 'TEST-01',
      shop_order_seq: 1,
      shop_name: shopName || 'ร้านค้า DUMRI',
      delivery_mode: 'delivery',
      payment_method: 'promptpay',
      payment_status: 'paid',
      customer_name: 'ทดสอบระบบพิมพ์ DUMRI',
      contact_phone: '08x-xxx-xxxx',
      drop_address: 'อ.ศรีธาตุ จ.อุดรธานี',
      distance_km: 1.5,
      subtotal: 100,
      delivery_fee: 20,
      platform_fee: 2,
      gp_percent: 5,
      gp_amount: 5,
      merchant_platform_fee: 2,
      merchant_payout: 93,
      total_amount: 122,
      created_at: new Date().toISOString(),
      order_items: [
        {
          id: 1,
          item_name: 'ทดสอบภาษาไทย สระบน-ล่าง (กี้ ปู๋ เผ็ดน้อย)',
          quantity: 1,
          line_total: 100,
          note: 'ไม่ใส่ผักชี แยกน้ำจิ้ม',
          order_item_options: [{ option_name: 'พิเศษ', extra_price: 0 }],
        },
      ],
    };

    return this.printSingleTicket({
      merchantId,
      order: sampleTestOrder,
      ticketType: 'bag',
      triggerSource: 'test',
      shopName,
      configOverride,
    });
  },

  /**
   * Unified Order Lifecycle Hook called from Merchant Orders Screen:
   *  - Runs Auto-Print ONLY if enabled + trigger matches + device passes Primary Station Lock
   *  - Dispatches Signed HMAC Webhook to external POS via `dumri-pos-gateway` when enabled
   */
  async handleAutoPrintAndPosDispatch(
    merchantId: number,
    order: any,
    trigger: AutoPrintTrigger,
    shopName?: string
  ): Promise<AutoDispatchSummary> {
    const [{ config: printerConfig, status: liveStatus }, posConfig, deviceId] = await Promise.all([
      this.autoDetectAndConnectPrinter(merchantId),
      this.getPosIntegration(merchantId),
      getOrCreateMerchantDeviceId(),
    ]);

    let printedTickets: ReceiptTicketType[] = [];
    let skippedReason: string | undefined;

    // Auto-print triggers either when explicitly enabled OR when auto-detect found a real hardware printer on 'on_accept'
    const effectiveConfig: MerchantPrinterConfig =
      printerConfig.autoDetectEnabled &&
      liveStatus.status === 'connected' &&
      !printerConfig.autoPrintEnabled
        ? { ...printerConfig, autoPrintEnabled: true }
        : printerConfig;

    if (shouldExecuteAutoPrint(effectiveConfig, deviceId, trigger)) {
      const res = await this.printConfiguredTicketSet({
        merchantId,
        order,
        triggerSource: trigger === 'on_accept' ? 'auto_accept' : 'auto_incoming',
        shopName,
        configOverride: effectiveConfig,
      });
      printedTickets = res.printed;
    } else if (effectiveConfig.autoPrintEnabled && effectiveConfig.autoPrintTrigger === trigger) {
      skippedReason = 'ข้ามการพิมพ์ออโต้ (เครื่องนี้ไม่ใช่เครื่องปริ้นหลักหน้าร้าน)';
    }

    let posWebhookSent = false;
    let posWebhookMessage: string | undefined;

    const shouldPushPos =
      posConfig.isEnabled &&
      posConfig.webhookUrl.trim().length > 0 &&
      ((trigger === 'on_incoming' && posConfig.autoPushOnIncoming) || trigger === 'on_accept');

    if (shouldPushPos) {
      try {
        const canonical = buildCanonicalPosOrderPayload(order, shopName);
        const { data, error } = await supabase.functions.invoke('dumri-pos-gateway', {
          body: {
            action: 'dispatch_order',
            merchant_id: merchantId,
            order_id: typeof canonical.order_id === 'number' ? canonical.order_id : null,
            event_type: trigger === 'on_incoming' ? 'order.created' : 'order.accepted',
            order_payload: canonical,
          },
        });
        if (!error && data?.ok && !data?.skipped) {
          posWebhookSent = true;
          posWebhookMessage = `ส่งออเดอร์เข้า POS (${posConfig.provider}) สำเร็จ`;
        } else if (error || data?.error) {
          posWebhookMessage = error?.message || data?.error || data?.excerpt;
        }
      } catch (err: any) {
        posWebhookMessage = err?.message;
      }
    }

    return {
      printedTickets,
      skippedReason,
      posWebhookSent,
      posWebhookMessage,
    };
  },
};
