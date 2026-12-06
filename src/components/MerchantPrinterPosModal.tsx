import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Linking,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { makeFontStyle } from '../theme/typography';
import {
  AutoPrintTrigger,
  DEFAULT_POS_INTEGRATION,
  DEFAULT_PRINTER_CONFIG,
  MerchantPosIntegration,
  MerchantPrinterConfig,
  PaperWidthMm,
  POS_PROVIDER_PRESETS,
  PosProviderType,
  PosWebhookLogRecord,
  PrinterConnectionType,
  PrinterEnvironmentDiagnostics,
  PrinterLiveStatus,
  PrintJobRecord,
} from '../utils/thermalReceipt';
import { MerchantPrinterPosService } from '../services/merchantPrinterPosService';
import { useSafeSheetPadding } from '../hooks/useSafeSheetPadding';

interface MerchantPrinterPosModalProps {
  visible: boolean;
  onClose: () => void;
  merchantId: number;
  shopName?: string;
  initialTab?: 'printer' | 'pos' | 'logs';
  onSaved?: (cfg: MerchantPrinterConfig, pos: MerchantPosIntegration) => void;
}

const CONNECTION_OPTIONS: {
  id: PrinterConnectionType;
  title: string;
  subtitle: string;
}[] = [
  { id: 'bluetooth', title: 'Bluetooth 58/80mm', subtitle: 'Xprinter, Gprinter, พกพา' },
  { id: 'lan_tcp', title: 'LAN / Wi-Fi (POS)', subtitle: 'เครื่องปริ้นครัว IP:9100' },
  { id: 'sunmi_builtin', title: 'Sunmi ในตัว', subtitle: 'V2 / V2 Pro / T2 / D2' },
  { id: 'rawbt_android', title: 'RawBT Android', subtitle: 'BT / USB / LAN ผ่านแอป' },
  { id: 'os_print', title: 'ระบบเครื่อง / เว็บ', subtitle: 'Android Print / AirPrint / เว็บ' },
];

const GATEWAY_ENDPOINT =
  'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-pos-gateway';

export function MerchantPrinterPosModal({
  visible,
  onClose,
  merchantId,
  shopName,
  initialTab = 'printer',
  onSaved,
}: MerchantPrinterPosModalProps) {
  const sheetBottomPad = useSafeSheetPadding(16);
  const [activeTab, setActiveTab] = useState<'printer' | 'pos' | 'logs'>(initialTab);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingPrint, setTestingPrint] = useState(false);
  const [pingingPos, setPingingPos] = useState(false);
  const [rotatingKey, setRotatingKey] = useState(false);

  const [deviceId, setDeviceId] = useState('');
  const [printerCfg, setPrinterCfg] = useState<MerchantPrinterConfig>(DEFAULT_PRINTER_CONFIG);
  const [posCfg, setPosCfg] = useState<MerchantPosIntegration>(DEFAULT_POS_INTEGRATION);
  const [freshApiKey, setFreshApiKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [printLogs, setPrintLogs] = useState<PrintJobRecord[]>([]);
  const [posLogs, setPosLogs] = useState<PosWebhookLogRecord[]>([]);
  const [printerStatus, setPrinterStatus] = useState<PrinterLiveStatus | null>(null);
  const [diagnostics, setDiagnostics] = useState<PrinterEnvironmentDiagnostics | null>(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const runLiveStatusCheck = async (cfgToCheck?: MerchantPrinterConfig) => {
    setCheckingStatus(true);
    try {
      const targetCfg = cfgToCheck || printerCfg;
      const [res, diag] = await Promise.all([
        MerchantPrinterPosService.autoDetectAndConnectPrinter(merchantId, targetCfg),
        MerchantPrinterPosService.diagnosePrinterEnvironment(merchantId, targetCfg),
      ]);
      setPrinterStatus(res.status);
      setPrinterCfg(res.config);
      setDiagnostics(diag);
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleRequestPermissions = async () => {
    setCheckingStatus(true);
    setFeedback(null);
    try {
      const perm = await MerchantPrinterPosService.requestPrinterDiscoveryPermissions();
      setFeedback({ ok: perm.granted, text: perm.message });
      await runLiveStatusCheck();
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleConnectUsbOnce = async () => {
    setCheckingStatus(true);
    setFeedback(null);
    try {
      const res = await MerchantPrinterPosService.requestWebUsbPrinterOnce(merchantId);
      setFeedback({ ok: res.ok, text: res.message });
      if (res.ok) {
        const refreshed = await MerchantPrinterPosService.autoDetectAndConnectPrinter(merchantId);
        setPrinterStatus(refreshed.status);
        setPrinterCfg(refreshed.config);
        onSaved?.(refreshed.config, posCfg);
      }
    } finally {
      setCheckingStatus(false);
    }
  };

  useEffect(() => {
    if (!visible) return;
    const unsub = MerchantPrinterPosService.subscribePrinterAutoEvents(() => {
      runLiveStatusCheck();
    });
    return () => unsub();
  }, [visible, merchantId]);

  useEffect(() => {
    if (!visible) return;
    setActiveTab(initialTab);
    setFeedback(null);
    setFreshApiKey(null);
    loadAll();
  }, [visible, merchantId]);

  const loadAll = async () => {
    setLoading(true);
    try {
      const [devId, pCfg, posInt, pLogs, wLogs] = await Promise.all([
        MerchantPrinterPosService.getOrCreateDeviceId(),
        MerchantPrinterPosService.getPrinterConfig(merchantId),
        MerchantPrinterPosService.getPosIntegration(merchantId),
        MerchantPrinterPosService.getRecentPrintJobs(merchantId, 12),
        MerchantPrinterPosService.getRecentPosLogs(merchantId, 12),
      ]);
      setDeviceId(devId);
      setPosCfg(posInt);
      setPrintLogs(pLogs);
      setPosLogs(wLogs);
      const [detected, diag] = await Promise.all([
        MerchantPrinterPosService.autoDetectAndConnectPrinter(merchantId, pCfg),
        MerchantPrinterPosService.diagnosePrinterEnvironment(merchantId, pCfg),
      ]);
      setPrinterCfg(detected.config);
      setPrinterStatus(detected.status);
      setDiagnostics(diag);
    } finally {
      setLoading(false);
    }
  };

  const notify = (title: string, msg: string) => {
    setFeedback({ ok: !title.includes('ผิดพลาด'), text: msg });
    if (Platform.OS !== 'web') {
      Alert.alert(title, msg);
    }
  };

  const handleSavePrinter = async () => {
    setSaving(true);
    try {
      const nextCfg: MerchantPrinterConfig = {
        ...printerCfg,
        primaryDeviceId:
          printerCfg.primaryDeviceOnly && !printerCfg.primaryDeviceId
            ? deviceId
            : printerCfg.primaryDeviceId,
        primaryDeviceLabel:
          printerCfg.primaryDeviceOnly && !printerCfg.primaryDeviceLabel
            ? `เครื่องหน้าร้าน (${Platform.OS.toUpperCase()})`
            : printerCfg.primaryDeviceLabel,
      };
      const res = await MerchantPrinterPosService.savePrinterConfig(merchantId, nextCfg);
      setPrinterCfg(nextCfg);
      await runLiveStatusCheck(nextCfg);
      onSaved?.(nextCfg, posCfg);
      notify(
        'บันทึกสำเร็จ',
        res.syncedToDb
          ? 'บันทึกการตั้งค่าเครื่องปริ้นและโหมดปริ้นออโต้ลงฐานข้อมูลแล้ว'
          : 'บันทึกการตั้งค่าเครื่องปริ้นไว้ในเครื่องเรียบร้อยแล้ว'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleTestPrint = async () => {
    setTestingPrint(true);
    setFeedback(null);
    try {
      const res = await MerchantPrinterPosService.printTestPage(
        merchantId,
        shopName || 'ร้านค้า DUMRI',
        printerCfg
      );
      setFeedback({ ok: res.ok, text: res.message });
      const latestLogs = await MerchantPrinterPosService.getRecentPrintJobs(merchantId, 12);
      setPrintLogs(latestLogs);
    } finally {
      setTestingPrint(false);
    }
  };

  const handleClaimPrimaryDevice = () => {
    setPrinterCfg((prev) => ({
      ...prev,
      primaryDeviceOnly: true,
      primaryDeviceId: deviceId,
      primaryDeviceLabel: `เครื่องหลักหน้าร้าน (${Platform.OS.toUpperCase()})`,
    }));
    setFeedback({ ok: true, text: 'กำหนดเครื่องนี้เป็นเครื่องปริ้นหลักหน้าร้านแล้ว (อย่าลืมกดบันทึก)' });
  };

  const handleSelectPosProvider = (providerId: PosProviderType) => {
    const preset = POS_PROVIDER_PRESETS.find((p) => p.id === providerId);
    setPosCfg((prev) => ({
      ...prev,
      provider: providerId,
      isEnabled: providerId !== 'none' ? true : false,
      webhookUrl: prev.webhookUrl || preset?.sampleWebhook || '',
    }));
  };

  const handleSavePos = async () => {
    setSaving(true);
    try {
      const res = await MerchantPrinterPosService.savePosIntegration(merchantId, posCfg);
      onSaved?.(printerCfg, posCfg);
      notify(
        'บันทึก POS สำเร็จ',
        res.syncedToDb
          ? 'บันทึกการเชื่อมต่อเครื่อง POS หน้าร้านลงฐานข้อมูลแล้ว'
          : 'บันทึกการเชื่อมต่อ POS ไว้ในเครื่องเรียบร้อยแล้ว'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRotateCredentials = async () => {
    setRotatingKey(true);
    setFeedback(null);
    try {
      const res = await MerchantPrinterPosService.rotatePosCredentials(merchantId);
      if (res.ok && res.apiKey) {
        setFreshApiKey(res.apiKey);
        setPosCfg((prev) => ({
          ...prev,
          apiKeyPrefix: res.apiKeyPrefix || prev.apiKeyPrefix,
          webhookSecret: res.webhookSecret || prev.webhookSecret,
        }));
        setFeedback({
          ok: true,
          text: 'สร้าง API Key และ HMAC Secret ใหม่แล้ว กรุณาคัดลอกไปใส่ในระบบ POS ทันที',
        });
      } else {
        setFeedback({
          ok: false,
          text: res.error || 'สร้าง API Key ไม่สำเร็จ (ต้องเข้าสู่ระบบด้วยบัญชีร้านค้าจริง)',
        });
      }
    } finally {
      setRotatingKey(false);
    }
  };

  const handlePingPos = async () => {
    if (!posCfg.webhookUrl.trim()) {
      setFeedback({ ok: false, text: 'กรุณากรอก HTTPS Webhook URL ของเครื่อง POS ก่อนทดสอบ' });
      return;
    }
    setPingingPos(true);
    setFeedback(null);
    try {
      const res = await MerchantPrinterPosService.pingPosWebhook(
        merchantId,
        posCfg.webhookUrl.trim(),
        posCfg.provider
      );
      setFeedback({
        ok: res.ok,
        text: res.ok
          ? `เชื่อมต่อ POS สำเร็จ (HTTP ${res.status} • ${res.latencyMs}ms)`
          : `ทดสอบ Webhook ไม่ผ่าน: ${res.error || res.excerpt || 'ไม่สามารถติดต่อปลายทางได้'}`,
      });
      const updatedLogs = await MerchantPrinterPosService.getRecentPosLogs(merchantId, 12);
      setPosLogs(updatedLogs);
    } finally {
      setPingingPos(false);
    }
  };

  const selectedPreset = POS_PROVIDER_PRESETS.find((p) => p.id === posCfg.provider);
  const isThisPrimary =
    !printerCfg.primaryDeviceId || printerCfg.primaryDeviceId === deviceId;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.sheet, { paddingBottom: sheetBottomPad }]}>
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.headerTitle}>เครื่องปริ้นบิล & ระบบ POS (ตัวเลือกเสริม)</Text>
              <Text style={styles.headerSub}>
                ไม่บังคับใช้ • ร้านที่ไม่มีเครื่องปริ้นก็ขายได้ปกติ หากมีแค่เสียบ/ต่อระบบเชื่อมให้เอง
              </Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose} activeOpacity={0.8}>
              <Text style={styles.closeBtnText}>✕</Text>
            </TouchableOpacity>
          </View>

          {/* Tabs */}
          <View style={styles.tabRow}>
            {(
              [
                { key: 'printer', label: 'เครื่องปริ้น & ออโต้' },
                { key: 'pos', label: 'เชื่อมต่อ POS เจ้าใหญ่' },
                { key: 'logs', label: 'ประวัติพิมพ์/POS' },
              ] as { key: 'printer' | 'pos' | 'logs'; label: string }[]
            ).map((t) => {
              const active = activeTab === t.key;
              return (
                <TouchableOpacity
                  key={t.key}
                  style={[styles.tabBtn, active && styles.tabBtnActive]}
                  onPress={() => {
                    setActiveTab(t.key);
                    if (t.key === 'logs') loadAll();
                  }}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>{t.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {feedback && (
            <View
              style={[
                styles.feedbackBar,
                feedback.ok ? styles.feedbackOk : styles.feedbackErr,
              ]}
            >
              <Text
                style={[
                  styles.feedbackText,
                  feedback.ok ? styles.feedbackTextOk : styles.feedbackTextErr,
                ]}
              >
                {feedback.text}
              </Text>
            </View>
          )}

          {loading ? (
            <View style={styles.loadingWrap}>
              <ActivityIndicator size="large" color="#FACC15" />
              <Text style={styles.loadingText}>กำลังโหลดค่าเครื่องปริ้นและ POS...</Text>
            </View>
          ) : (
            <ScrollView
              style={styles.body}
              contentContainerStyle={styles.bodyContent}
              showsVerticalScrollIndicator={false}
            >
              {/* ================= TAB 1: ZERO-CONFIG AUTO PRINTER ================= */}
              {activeTab === 'printer' && (
                <View style={{ gap: 14 }}>
                  {/* 1. Zero-Config Auto-Detect Hero Status Card */}
                  {printerStatus && (
                    <View
                      style={[
                        styles.liveStatusCard,
                        printerStatus.status === 'connected'
                          ? styles.liveStatusConnected
                          : printerStatus.status === 'ready'
                          ? styles.liveStatusReady
                          : styles.liveStatusDisconnected,
                      ]}
                    >
                      <View style={styles.rowBetween}>
                        <View style={{ flex: 1 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                            <View
                              style={[
                                styles.statusDot,
                                {
                                  backgroundColor:
                                    printerStatus.status === 'connected'
                                      ? '#16A34A'
                                      : printerStatus.status === 'ready'
                                      ? '#D97706'
                                      : '#DC2626',
                                },
                              ]}
                            />
                            <Text style={styles.liveStatusPrinterName} numberOfLines={1}>
                              {printerStatus.printerName}
                            </Text>
                            <View
                              style={[
                                styles.liveStatusPill,
                                printerStatus.status === 'connected'
                                  ? styles.logBadgeOk
                                  : printerStatus.status === 'ready'
                                  ? styles.liveStatusPillReady
                                  : styles.logBadgeFail,
                              ]}
                            >
                              <Text
                                style={[
                                  styles.logBadgeText,
                                  printerStatus.status === 'connected'
                                    ? styles.logBadgeTextOk
                                    : printerStatus.status === 'ready'
                                    ? styles.liveStatusPillTextReady
                                    : styles.logBadgeTextFail,
                                ]}
                              >
                                {printerStatus.statusLabel}
                              </Text>
                            </View>
                          </View>
                          <Text style={styles.liveStatusDetail}>{printerStatus.detail}</Text>
                        </View>
                        <TouchableOpacity
                          style={styles.checkStatusBtn}
                          onPress={() => runLiveStatusCheck(printerCfg)}
                          disabled={checkingStatus}
                          activeOpacity={0.85}
                        >
                          {checkingStatus ? (
                            <ActivityIndicator size="small" color="#0F172A" />
                          ) : (
                            <Text style={styles.checkStatusBtnText}>เช็คสถานะ</Text>
                          )}
                        </TouchableOpacity>
                      </View>

                      <View style={[styles.rowGap, { marginTop: 10 }]}>
                        <TouchableOpacity
                          style={styles.secondaryActionBtn}
                          onPress={handleTestPrint}
                          disabled={testingPrint}
                          activeOpacity={0.85}
                        >
                          {testingPrint ? (
                            <ActivityIndicator size="small" color="#0F172A" />
                          ) : (
                            <Text style={styles.secondaryActionText}>ทดสอบปริ้น</Text>
                          )}
                        </TouchableOpacity>

                        {MerchantPrinterPosService.isWebUsbSupported() &&
                          printerStatus.detectedTransport !== 'usb' && (
                            <TouchableOpacity
                              style={styles.secondaryActionBtn}
                              onPress={handleConnectUsbOnce}
                              disabled={checkingStatus}
                              activeOpacity={0.85}
                            >
                              <Text style={styles.secondaryActionText}>เชื่อมสาย USB อัตโนมัติ</Text>
                            </TouchableOpacity>
                          )}
                      </View>
                    </View>
                  )}

                  {/* 1.5 Real-Time Permission & Network Diagnostic Helper (Shown ONLY when an OS/Wi-Fi issue exists) */}
                  {diagnostics && diagnostics.issues.length > 0 && (
                    <View style={styles.diagCard}>
                      <Text style={styles.diagHeading}>ตรวจสอบสิทธิ์และเครือข่ายเครื่องปริ้น</Text>
                      {diagnostics.issues.map((issue) => (
                        <View key={issue.code} style={{ gap: 2 }}>
                          <Text style={styles.diagTitle}>• {issue.title}</Text>
                          <Text style={styles.diagDetail}>{issue.detail}</Text>
                        </View>
                      ))}
                      {diagnostics.needsPermission && (
                        <View style={[styles.rowGap, { marginTop: 6 }]}>
                          <TouchableOpacity
                            style={styles.primaryActionBtn}
                            onPress={handleRequestPermissions}
                            disabled={checkingStatus}
                            activeOpacity={0.85}
                          >
                            <Text style={styles.primaryActionText}>อนุญาตสิทธิ์ค้นหาเครื่องปริ้น</Text>
                          </TouchableOpacity>
                          {diagnostics.canOpenSettings && Platform.OS !== 'web' && (
                            <TouchableOpacity
                              style={styles.secondaryActionBtn}
                              onPress={() => Linking.openSettings().catch(() => {})}
                              activeOpacity={0.85}
                            >
                              <Text style={styles.secondaryActionText}>ตั้งค่าเครื่อง</Text>
                            </TouchableOpacity>
                          )}
                        </View>
                      )}
                    </View>
                  )}

                  {/* 2. Ultra-Simple Everyday Controls (Only Auto-Print + Paper Width) */}
                  <View style={styles.card}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>เชื่อมต่อ & ปริ้นบิลอัตโนมัติ</Text>
                        <Text style={styles.helperText}>
                          เสียบสาย USB / เปิด Bluetooth / ใช้เครื่อง Sunmi ระบบตรวจพบและเชื่อมต่อให้เองทันที
                        </Text>
                      </View>
                      <Switch
                        value={printerCfg.autoPrintEnabled}
                        onValueChange={(val) =>
                          setPrinterCfg((p) => ({
                            ...p,
                            autoDetectEnabled: true,
                            autoPrintEnabled: val,
                          }))
                        }
                        trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                        thumbColor={printerCfg.autoPrintEnabled ? '#0F172A' : '#FFFFFF'}
                      />
                    </View>

                    <View style={styles.rowBetween}>
                      <Text style={styles.inputLabelInline}>ขนาดกระดาษบิล</Text>
                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        {([58, 80] as PaperWidthMm[]).map((w) => {
                          const active = printerCfg.paperWidthMm === w;
                          return (
                            <TouchableOpacity
                              key={w}
                              style={[styles.choiceChip, active && styles.choiceChipActive]}
                              onPress={() =>
                                setPrinterCfg((p) => ({ ...p, paperWidthMm: w }))
                              }
                            >
                              <Text
                                style={[
                                  styles.choiceChipText,
                                  active && styles.choiceChipTextActive,
                                ]}
                              >
                                {w}mm
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>

                    <View style={styles.rowGap}>
                      {(
                        [
                          { id: 'on_accept', label: 'ปริ้นเมื่อกดรับออเดอร์ (แนะนำ)' },
                          { id: 'on_incoming', label: 'ปริ้นทันทีที่มีออเดอร์เข้า' },
                        ] as { id: AutoPrintTrigger; label: string }[]
                      ).map((trig) => {
                        const active = printerCfg.autoPrintTrigger === trig.id;
                        return (
                          <TouchableOpacity
                            key={trig.id}
                            style={[styles.triggerOption, active && styles.triggerOptionActive]}
                            onPress={() =>
                              setPrinterCfg((p) => ({ ...p, autoPrintTrigger: trig.id }))
                            }
                          >
                            <Text
                              style={[
                                styles.triggerOptionText,
                                active && styles.triggerOptionTextActive,
                              ]}
                            >
                              {trig.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    <TouchableOpacity
                      style={[styles.primaryActionBtn, { marginTop: 4 }]}
                      onPress={handleSavePrinter}
                      disabled={saving}
                      activeOpacity={0.85}
                    >
                      {saving ? (
                        <ActivityIndicator size="small" color="#0F172A" />
                      ) : (
                        <Text style={styles.primaryActionText}>บันทึกการตั้งค่า</Text>
                      )}
                    </TouchableOpacity>
                  </View>

                  {/* 3. Collapsible Advanced Manual Config (Hidden by default so normal shops never touch it) */}
                  <TouchableOpacity
                    style={styles.advancedToggleBtn}
                    onPress={() => setShowAdvanced((prev) => !prev)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.advancedToggleText}>
                      {showAdvanced
                        ? '▾ ซ่อนตั้งค่าขั้นสูง'
                        : '▸ ตั้งค่าขั้นสูง (ไม่ต้องตั้งถ้าใช้ปกติ • LAN IP / แยกใบครัว / ลิ้นชัก)'}
                    </Text>
                  </TouchableOpacity>

                  {showAdvanced && (
                    <View style={{ gap: 12 }}>
                      <View style={styles.card}>
                        <View style={styles.rowBetween}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.cardTitle}>ตรวจจับเครื่องปริ้นอัตโนมัติ (Auto-Detect)</Text>
                            <Text style={styles.helperText}>
                              ปิดเฉพาะกรณีต้องการล็อกรูปแบบการเชื่อมต่อด้วยตนเอง
                            </Text>
                          </View>
                          <Switch
                            value={printerCfg.autoDetectEnabled}
                            onValueChange={(v) =>
                              setPrinterCfg((p) => ({ ...p, autoDetectEnabled: v }))
                            }
                            trackColor={{ false: '#CBD5E1', true: '#16A34A' }}
                            thumbColor="#FFFFFF"
                          />
                        </View>

                        <View style={styles.gridTwo}>
                          {CONNECTION_OPTIONS.map((opt) => {
                            const active = printerCfg.connectionType === opt.id;
                            return (
                              <TouchableOpacity
                                key={opt.id}
                                style={[styles.connOption, active && styles.connOptionActive]}
                                onPress={() =>
                                  setPrinterCfg((prev) => ({
                                    ...prev,
                                    autoDetectEnabled: false,
                                    connectionType: opt.id,
                                    printerName:
                                      prev.printerName === DEFAULT_PRINTER_CONFIG.printerName
                                        ? opt.title
                                        : prev.printerName,
                                  }))
                                }
                                activeOpacity={0.85}
                              >
                                <Text style={styles.connTitle}>{opt.title}</Text>
                                <Text style={styles.connSub}>{opt.subtitle}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>

                        <Text style={styles.inputLabel}>ชื่อเครื่องปริ้นในร้าน</Text>
                        <TextInput
                          style={styles.input}
                          value={printerCfg.printerName}
                          onChangeText={(v) => setPrinterCfg((p) => ({ ...p, printerName: v }))}
                          placeholder="เช่น Xprinter เคาน์เตอร์หน้า"
                          placeholderTextColor="#94A3B8"
                        />

                        {printerCfg.connectionType === 'bluetooth' && (
                          <>
                            <Text style={styles.inputLabel}>Bluetooth MAC / ชื่ออุปกรณ์ที่จับคู่</Text>
                            <TextInput
                              style={styles.input}
                              value={printerCfg.bluetoothAddress}
                              onChangeText={(v) =>
                                setPrinterCfg((p) => ({ ...p, bluetoothAddress: v }))
                              }
                              placeholder="เช่น DC:0D:30:8A:11:22 หรือ XP-58IIH"
                              placeholderTextColor="#94A3B8"
                            />
                          </>
                        )}

                        {printerCfg.connectionType === 'lan_tcp' && (
                          <>
                            <View style={styles.rowGap}>
                              <View style={{ flex: 2 }}>
                                <Text style={styles.inputLabel}>IP เครื่องปริ้น POS (LAN/Wi-Fi)</Text>
                                <TextInput
                                  style={styles.input}
                                  value={printerCfg.lanIp}
                                  onChangeText={(v) => setPrinterCfg((p) => ({ ...p, lanIp: v }))}
                                  placeholder="192.168.1.200"
                                  placeholderTextColor="#94A3B8"
                                />
                              </View>
                              <View style={{ flex: 1 }}>
                                <Text style={styles.inputLabel}>พอร์ต</Text>
                                <TextInput
                                  style={styles.input}
                                  value={String(printerCfg.lanPort)}
                                  keyboardType="numeric"
                                  onChangeText={(v) =>
                                    setPrinterCfg((p) => ({
                                      ...p,
                                      lanPort: parseInt(v.replace(/[^0-9]/g, ''), 10) || 9100,
                                    }))
                                  }
                                  placeholder="9100"
                                  placeholderTextColor="#94A3B8"
                                />
                              </View>
                            </View>

                            <Text style={styles.inputLabel}>
                              Local Print Bridge URL (ถ้าต่อผ่านคอม/แท็บเล็ตหน้าร้าน)
                            </Text>
                            <TextInput
                              style={styles.input}
                              value={printerCfg.bridgeUrl}
                              onChangeText={(v) => setPrinterCfg((p) => ({ ...p, bridgeUrl: v }))}
                              placeholder="เช่น http://192.168.1.50:9100/print"
                              placeholderTextColor="#94A3B8"
                              autoCapitalize="none"
                            />
                          </>
                        )}

                        <View style={styles.rowBetween}>
                          <Text style={styles.inputLabelInline}>โหมดภาษาไทย</Text>
                          <View style={{ flexDirection: 'row', gap: 6 }}>
                            {(
                              [
                                { id: 'bitmap', label: 'Bitmap (ไทยคมชัด)' },
                                { id: 'tis620', label: 'TIS-620 (เร็ว)' },
                              ] as const
                            ).map((m) => {
                              const active = printerCfg.thaiRenderMode === m.id;
                              return (
                                <TouchableOpacity
                                  key={m.id}
                                  style={[styles.choiceChip, active && styles.choiceChipActive]}
                                  onPress={() =>
                                    setPrinterCfg((p) => ({ ...p, thaiRenderMode: m.id }))
                                  }
                                >
                                  <Text
                                    style={[
                                      styles.choiceChipText,
                                      active && styles.choiceChipTextActive,
                                    ]}
                                  >
                                    {m.label}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>

                        <Text style={styles.inputLabel}>ชุดบิลที่ให้พิมพ์ออกทุกออเดอร์</Text>
                        <View style={styles.switchList}>
                          <View style={styles.rowBetween}>
                            <Text style={styles.switchLabel}>ใบสั่งครัว (ไม่แสดงราคา • เน้นหมายเหตุ)</Text>
                            <Switch
                              value={printerCfg.printKitchenCopy}
                              onValueChange={(v) =>
                                setPrinterCfg((p) => ({ ...p, printKitchenCopy: v }))
                              }
                              trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                              thumbColor="#0F172A"
                            />
                          </View>
                          <View style={styles.rowBetween}>
                            <Text style={styles.switchLabel}>ใบแปะถุงลูกค้า/ไรเดอร์ (ไม่แสดง GP)</Text>
                            <Switch
                              value={printerCfg.printBagCopy}
                              onValueChange={(v) =>
                                setPrinterCfg((p) => ({ ...p, printBagCopy: v }))
                              }
                              trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                              thumbColor="#0F172A"
                            />
                          </View>
                          <View style={styles.rowBetween}>
                            <Text style={styles.switchLabel}>สำเนาร้านค้า (แสดงยอดหัก GP & รับสุทธิ)</Text>
                            <Switch
                              value={printerCfg.printMerchantCopy}
                              onValueChange={(v) =>
                                setPrinterCfg((p) => ({ ...p, printMerchantCopy: v }))
                              }
                              trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                              thumbColor="#0F172A"
                            />
                          </View>
                          <View style={styles.rowBetween}>
                            <Text style={styles.switchLabel}>เด้งลิ้นชักเก็บเงิน POS อัตโนมัติ</Text>
                            <Switch
                              value={printerCfg.openCashDrawer}
                              onValueChange={(v) =>
                                setPrinterCfg((p) => ({ ...p, openCashDrawer: v }))
                              }
                              trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                              thumbColor="#0F172A"
                            />
                          </View>
                        </View>
                      </View>

                      <View style={styles.infoCard}>
                        <View style={styles.rowBetween}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.infoCardTitle}>กันปริ้นซ้ำเมื่อเปิดหลายเครื่อง</Text>
                            <Text style={styles.infoCardSub}>
                              ล็อกให้เฉพาะเครื่องหน้าร้านสั่งปริ้นออโต้ (รหัสเครื่อง: {deviceId})
                            </Text>
                          </View>
                          <Switch
                            value={printerCfg.primaryDeviceOnly}
                            onValueChange={(v) =>
                              setPrinterCfg((p) => ({ ...p, primaryDeviceOnly: v }))
                            }
                            trackColor={{ false: '#CBD5E1', true: '#2563EB' }}
                            thumbColor="#FFFFFF"
                          />
                        </View>
                        <TouchableOpacity
                          style={styles.claimPrimaryBtn}
                          onPress={handleClaimPrimaryDevice}
                          activeOpacity={0.85}
                        >
                          <Text style={styles.claimPrimaryBtnText}>
                            {isThisPrimary
                              ? '✓ เครื่องนี้เป็นเครื่องปริ้นหลักหน้าร้านแล้ว'
                              : 'ตั้งเครื่องนี้เป็นเครื่องปริ้นหลักหน้าร้าน'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  )}
                </View>
              )}

              {/* ================= TAB 2: ENTERPRISE POS CONNECTOR ================= */}
              {activeTab === 'pos' && (
                <View style={{ gap: 14 }}>
                  <View style={styles.card}>
                    <View style={styles.rowBetween}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.cardTitle}>เชื่อมต่อระบบ POS หน้าร้าน (Open API)</Text>
                        <Text style={styles.helperText}>
                          ส่งออเดอร์เข้าเครื่อง POS อัตโนมัติ + รับสถานะ 2 ทางแบบ Grab/LINE MAN
                        </Text>
                      </View>
                      <Switch
                        value={posCfg.isEnabled}
                        onValueChange={(val) => setPosCfg((p) => ({ ...p, isEnabled: val }))}
                        trackColor={{ false: '#CBD5E1', true: '#16A34A' }}
                        thumbColor="#FFFFFF"
                      />
                    </View>

                    <Text style={styles.inputLabel}>เลือกค่ายเครื่อง POS ที่ร้านใช้งาน</Text>
                    <View style={styles.gridTwo}>
                      {POS_PROVIDER_PRESETS.map((preset) => {
                        const active = posCfg.provider === preset.id;
                        return (
                          <TouchableOpacity
                            key={preset.id}
                            style={[styles.connOption, active && styles.connOptionActive]}
                            onPress={() => handleSelectPosProvider(preset.id)}
                            activeOpacity={0.85}
                          >
                            <Text style={styles.connTitle}>{preset.label}</Text>
                            <Text style={styles.connSub}>{preset.subtitle}</Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {selectedPreset && (
                      <View style={styles.presetHintBox}>
                        <Text style={styles.presetHintText}>{selectedPreset.guideText}</Text>
                      </View>
                    )}

                    <Text style={styles.inputLabel}>
                      POS Webhook URL (HTTPS สำหรับรับออเดอร์เข้า POS)
                    </Text>
                    <TextInput
                      style={styles.input}
                      value={posCfg.webhookUrl}
                      onChangeText={(v) => setPosCfg((p) => ({ ...p, webhookUrl: v }))}
                      placeholder="https://pos-bridge.yourshop.th/webhooks/dumri"
                      placeholderTextColor="#94A3B8"
                      autoCapitalize="none"
                      autoCorrect={false}
                    />

                    <View style={styles.switchList}>
                      <View style={styles.rowBetween}>
                        <Text style={styles.switchLabel}>ส่งออเดอร์เข้า POS ออโต้เมื่อมีออเดอร์เข้า</Text>
                        <Switch
                          value={posCfg.autoPushOnIncoming}
                          onValueChange={(v) =>
                            setPosCfg((p) => ({ ...p, autoPushOnIncoming: v }))
                          }
                          trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                          thumbColor="#0F172A"
                        />
                      </View>
                      <View style={styles.rowBetween}>
                        <Text style={styles.switchLabel}>อนุญาต POS กดรับ/ทำเสร็จย้อนกลับ (2 ทาง)</Text>
                        <Switch
                          value={posCfg.allowTwoWayStatus}
                          onValueChange={(v) =>
                            setPosCfg((p) => ({ ...p, allowTwoWayStatus: v }))
                          }
                          trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                          thumbColor="#0F172A"
                        />
                      </View>
                      <View style={styles.rowBetween}>
                        <Text style={styles.switchLabel}>ซิงก์ปิดเมนูหมดชั่วคราว (86) จาก POS</Text>
                        <Switch
                          value={posCfg.allowMenu86Sync}
                          onValueChange={(v) =>
                            setPosCfg((p) => ({ ...p, allowMenu86Sync: v }))
                          }
                          trackColor={{ false: '#CBD5E1', true: '#FACC15' }}
                          thumbColor="#0F172A"
                        />
                      </View>
                    </View>
                  </View>

                  {/* Credentials & Endpoint */}
                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>รหัสเชื่อมต่อ POS API & ลายเซ็น HMAC-SHA256</Text>
                    <Text style={styles.inputLabel}>DUMRI POS Inbound API Endpoint</Text>
                    <View style={styles.monoBox}>
                      <Text style={styles.monoText} selectable>
                        {GATEWAY_ENDPOINT}
                      </Text>
                    </View>

                    <View style={styles.rowGap}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.inputLabel}>API Key Prefix</Text>
                        <View style={styles.monoBox}>
                          <Text style={styles.monoText}>
                            {posCfg.apiKeyPrefix ? `${posCfg.apiKeyPrefix}...` : 'ยังไม่ได้สร้างคีย์'}
                          </Text>
                        </View>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.inputLabel}>Webhook Secret</Text>
                        <View style={styles.monoBox}>
                          <Text style={styles.monoText}>
                            {posCfg.webhookSecret
                              ? `${posCfg.webhookSecret.slice(0, 10)}••••`
                              : 'ยังไม่ได้สร้าง'}
                          </Text>
                        </View>
                      </View>
                    </View>

                    {freshApiKey && (
                      <View style={styles.secretRevealBox}>
                        <Text style={styles.secretRevealTitle}>
                          API Key ใหม่ (คัดลอกเก็บไว้ทันที ระบบแสดงครั้งเดียว):
                        </Text>
                        <Text style={styles.secretRevealValue} selectable>
                          {freshApiKey}
                        </Text>
                      </View>
                    )}

                    <View style={styles.rowGap}>
                      <TouchableOpacity
                        style={styles.secondaryActionBtn}
                        onPress={handleRotateCredentials}
                        disabled={rotatingKey}
                        activeOpacity={0.85}
                      >
                        {rotatingKey ? (
                          <ActivityIndicator size="small" color="#0F172A" />
                        ) : (
                          <Text style={styles.secondaryActionText}>สร้าง API Key ใหม่</Text>
                        )}
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={styles.secondaryActionBtn}
                        onPress={handlePingPos}
                        disabled={pingingPos}
                        activeOpacity={0.85}
                      >
                        {pingingPos ? (
                          <ActivityIndicator size="small" color="#0F172A" />
                        ) : (
                          <Text style={styles.secondaryActionText}>ทดสอบ Ping POS</Text>
                        )}
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={[styles.primaryActionBtn, { marginTop: 6 }]}
                      onPress={handleSavePos}
                      disabled={saving}
                      activeOpacity={0.85}
                    >
                      {saving ? (
                        <ActivityIndicator size="small" color="#0F172A" />
                      ) : (
                        <Text style={styles.primaryActionText}>บันทึกการเชื่อมต่อ POS</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                </View>
              )}

              {/* ================= TAB 3: REAL PRINT & POS AUDIT LOGS ================= */}
              {activeTab === 'logs' && (
                <View style={{ gap: 14 }}>
                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>ประวัติการพิมพ์บิลล่าสุด (ข้อมูลจริง)</Text>
                    {printLogs.length === 0 ? (
                      <Text style={styles.emptyLogText}>
                        ยังไม่มีประวัติการพิมพ์บิลในระบบ — กด "ทดสอบปริ้น" หรือสั่งปริ้นจากหน้าออเดอร์ได้เลย
                      </Text>
                    ) : (
                      printLogs.map((job) => (
                        <View key={String(job.id)} style={styles.logRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.logTitle}>
                              #{job.order_no} • {job.ticket_type.toUpperCase()} ({job.paper_width_mm}mm)
                            </Text>
                            <Text style={styles.logSub}>
                              {job.driver_used} • {job.trigger_source} •{' '}
                              {new Date(job.created_at).toLocaleTimeString('th-TH', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </Text>
                            {!!job.error_message && (
                              <Text style={styles.logError}>{job.error_message}</Text>
                            )}
                          </View>
                          <View
                            style={[
                              styles.logBadge,
                              job.status === 'printed'
                                ? styles.logBadgeOk
                                : styles.logBadgeFail,
                            ]}
                          >
                            <Text
                              style={[
                                styles.logBadgeText,
                                job.status === 'printed'
                                  ? styles.logBadgeTextOk
                                  : styles.logBadgeTextFail,
                              ]}
                            >
                              {job.status === 'printed' ? 'สำเร็จ' : job.status}
                            </Text>
                          </View>
                        </View>
                      ))
                    )}
                  </View>

                  <View style={styles.card}>
                    <Text style={styles.cardTitle}>ประวัติการเชื่อมต่อ POS Webhook (ข้อมูลจริง)</Text>
                    {posLogs.length === 0 ? (
                      <Text style={styles.emptyLogText}>
                        ยังไม่มีประวัติรับ-ส่ง Webhook กับเครื่อง POS หน้าร้าน
                      </Text>
                    ) : (
                      posLogs.map((log) => (
                        <View key={String(log.id)} style={styles.logRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={styles.logTitle}>
                              [{log.direction === 'outbound' ? 'ส่งออก' : 'POS ส่งเข้า'}]{' '}
                              {log.event_type}
                            </Text>
                            <Text style={styles.logSub}>
                              {log.provider} • HTTP {log.http_status || '-'} •{' '}
                              {log.latency_ms ? `${log.latency_ms}ms` : '-'}
                            </Text>
                            {!!log.response_excerpt && (
                              <Text style={styles.logSub} numberOfLines={2}>
                                {log.response_excerpt}
                              </Text>
                            )}
                          </View>
                          <View
                            style={[
                              styles.logBadge,
                              log.success ? styles.logBadgeOk : styles.logBadgeFail,
                            ]}
                          >
                            <Text
                              style={[
                                styles.logBadgeText,
                                log.success
                                  ? styles.logBadgeTextOk
                                  : styles.logBadgeTextFail,
                              ]}
                            >
                              {log.success ? 'OK' : 'FAIL'}
                            </Text>
                          </View>
                        </View>
                      ))
                    )}
                  </View>
                </View>
              )}
            </ScrollView>
          )}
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
    backgroundColor: '#F8FAFC',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '94%',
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
  tabRow: {
    flexDirection: 'row',
    padding: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 6,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
  },
  tabBtnActive: {
    backgroundColor: '#FACC15',
  },
  tabText: {
    fontSize: 12,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  tabTextActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  feedbackBar: {
    marginHorizontal: 14,
    marginTop: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
  },
  feedbackOk: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
  },
  feedbackErr: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  feedbackText: {
    fontSize: 12,
    ...makeFontStyle('700'),
  },
  feedbackTextOk: {
    color: '#166534',
  },
  feedbackTextErr: {
    color: '#991B1B',
  },
  loadingWrap: {
    padding: 40,
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    fontSize: 13,
    color: '#475569',
    ...makeFontStyle('600'),
  },
  body: {
    flexGrow: 0,
  },
  bodyContent: {
    padding: 14,
    paddingBottom: 28,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    padding: 14,
    gap: 10,
  },
  cardTitle: {
    fontSize: 14,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  helperText: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  gridTwo: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  connOption: {
    width: '48.5%',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    padding: 10,
  },
  connOptionActive: {
    backgroundColor: '#FEFCE8',
    borderColor: '#EAB308',
    borderWidth: 1.5,
  },
  connTitle: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  connSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  inputLabel: {
    fontSize: 12,
    color: '#334155',
    marginTop: 4,
    ...makeFontStyle('700'),
  },
  inputLabelInline: {
    fontSize: 12,
    color: '#334155',
    ...makeFontStyle('700'),
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('600'),
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowGap: {
    flexDirection: 'row',
    gap: 8,
  },
  choiceChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  choiceChipActive: {
    backgroundColor: '#FACC15',
    borderColor: '#CA8A04',
  },
  choiceChipText: {
    fontSize: 12,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  choiceChipTextActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  triggerOption: {
    flex: 1,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
    alignItems: 'center',
  },
  triggerOptionActive: {
    backgroundColor: '#FEF9C3',
    borderColor: '#CA8A04',
  },
  triggerOptionText: {
    fontSize: 11,
    color: '#475569',
    textAlign: 'center',
    ...makeFontStyle('700'),
  },
  triggerOptionTextActive: {
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  switchList: {
    gap: 8,
    paddingTop: 4,
  },
  switchLabel: {
    flex: 1,
    fontSize: 12,
    color: '#1E293B',
    ...makeFontStyle('600'),
  },
  infoCard: {
    backgroundColor: '#EFF6FF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#BFDBFE',
    padding: 12,
    gap: 10,
  },
  infoCardTitle: {
    fontSize: 13,
    color: '#1E3A8A',
    ...makeFontStyle('800'),
  },
  infoCardSub: {
    fontSize: 11,
    color: '#1E40AF',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  claimPrimaryBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  claimPrimaryBtnText: {
    fontSize: 12,
    color: '#1D4ED8',
    ...makeFontStyle('800'),
  },
  presetHintBox: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 10,
    padding: 10,
  },
  presetHintText: {
    fontSize: 12,
    color: '#713F12',
    ...makeFontStyle('600'),
  },
  monoBox: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  monoText: {
    fontSize: 11,
    color: '#0F172A',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  secretRevealBox: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 10,
    padding: 10,
    gap: 4,
  },
  secretRevealTitle: {
    fontSize: 11,
    color: '#166534',
    ...makeFontStyle('800'),
  },
  secretRevealValue: {
    fontSize: 12,
    color: '#0F172A',
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    ...makeFontStyle('700'),
  },
  primaryActionBtn: {
    flex: 1.5,
    backgroundColor: '#FACC15',
    borderWidth: 1,
    borderColor: '#CA8A04',
    borderRadius: 12,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryActionText: {
    fontSize: 13,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  secondaryActionBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryActionText: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  emptyLogText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    paddingVertical: 12,
    ...makeFontStyle('500'),
  },
  logRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  logTitle: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  logSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 2,
    ...makeFontStyle('500'),
  },
  logError: {
    fontSize: 11,
    color: '#DC2626',
    marginTop: 2,
    ...makeFontStyle('600'),
  },
  logBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  logBadgeOk: {
    backgroundColor: '#DCFCE7',
  },
  logBadgeFail: {
    backgroundColor: '#FEE2E2',
  },
  logBadgeText: {
    fontSize: 11,
    ...makeFontStyle('800'),
  },
  logBadgeTextOk: {
    color: '#166534',
  },
  logBadgeTextFail: {
    color: '#991B1B',
  },
  liveStatusCard: {
    borderRadius: 14,
    borderWidth: 1.5,
    padding: 12,
  },
  liveStatusConnected: {
    backgroundColor: '#F0FDF4',
    borderColor: '#86EFAC',
  },
  liveStatusReady: {
    backgroundColor: '#FEFCE8',
    borderColor: '#FDE047',
  },
  liveStatusDisconnected: {
    backgroundColor: '#F8FAFC',
    borderColor: '#CBD5E1',
  },
  statusDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
  },
  liveStatusPrinterName: {
    fontSize: 13,
    color: '#0F172A',
    flexShrink: 1,
    ...makeFontStyle('800'),
  },
  liveStatusPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  liveStatusPillReady: {
    backgroundColor: '#FEF08A',
  },
  liveStatusPillTextReady: {
    color: '#854D0E',
  },
  liveStatusDetail: {
    fontSize: 11,
    color: '#334155',
    marginTop: 4,
    ...makeFontStyle('600'),
  },
  checkStatusBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 7,
    minWidth: 74,
    alignItems: 'center',
  },
  checkStatusBtnText: {
    fontSize: 11,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  advancedToggleBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
  },
  advancedToggleText: {
    fontSize: 12,
    color: '#475569',
    ...makeFontStyle('700'),
  },
  diagCard: {
    backgroundColor: '#FEFCE8',
    borderWidth: 1,
    borderColor: '#FDE047',
    borderRadius: 14,
    padding: 12,
    gap: 6,
  },
  diagHeading: {
    fontSize: 13,
    color: '#713F12',
    ...makeFontStyle('800'),
  },
  diagTitle: {
    fontSize: 12,
    color: '#0F172A',
    ...makeFontStyle('800'),
  },
  diagDetail: {
    fontSize: 11,
    color: '#475569',
    paddingLeft: 10,
    ...makeFontStyle('600'),
  },
});
