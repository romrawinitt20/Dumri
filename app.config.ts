import type { ExpoConfig, ConfigContext } from 'expo/config';

declare const require: (id: string) => any;
declare const __dirname: string;

type BuildVariant = 'customer' | 'rider' | 'merchant' | 'admin';

const rawVariant = String(
  process.env.APP_VARIANT || process.env.EXPO_PUBLIC_APP_VARIANT || 'customer'
)
  .trim()
  .toLowerCase();

const VARIANT: BuildVariant =
  rawVariant === 'rider' || rawVariant === 'merchant' || rawVariant === 'admin'
    ? rawVariant
    : 'customer';

const VARIANT_CONFIG: Record<
  BuildVariant,
  {
    name: string;
    scheme: string;
    androidPackage: string;
    iosBundleId: string;
    icon: string;
    adaptiveForeground: string;
    adaptiveBg: string;
    mourningIcon: string;
    mourningAdaptiveForeground: string;
    mourningAdaptiveBg: string;
    splashImage: string;
    splashBg: string;
    androidPermissions: string[];
    includePrinterPlugin: boolean;
    includeOrderWakeupPlugin: boolean;
    includeSosSirenPlugin: boolean;
  }
> = {
  customer: {
    name: 'Dumri',
    scheme: 'dumri',
    androidPackage: 'com.dumri.app',
    iosBundleId: 'com.dumri.app',
    icon: './assets/icon.png',
    adaptiveForeground: './assets/adaptive-icon.png',
    adaptiveBg: '#FACC15',
    mourningIcon: './assets/mourning/customer/icon.png',
    mourningAdaptiveForeground: './assets/mourning/customer/adaptive-icon.png',
    mourningAdaptiveBg: '#111111',
    splashImage: './assets/splash-icon.png',
    splashBg: '#FACC15',
    androidPermissions: [
      'CAMERA',
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'POST_NOTIFICATIONS',
    ],
    includePrinterPlugin: false,
    includeOrderWakeupPlugin: false,
    includeSosSirenPlugin: true,
  },
  rider: {
    name: 'Dumri Rider',
    scheme: 'dumri-rider',
    androidPackage: 'com.dumri.rider',
    iosBundleId: 'com.dumri.rider',
    icon: './assets/variants/rider/icon.png',
    adaptiveForeground: './assets/variants/rider/adaptive-icon.png',
    adaptiveBg: '#FFFFFF',
    mourningIcon: './assets/mourning/rider/icon.png',
    mourningAdaptiveForeground: './assets/mourning/rider/adaptive-icon.png',
    mourningAdaptiveBg: '#FFFFFF',
    splashImage: './assets/variants/rider/splash-icon.png',
    splashBg: '#FFFFFF',
    androidPermissions: [
      'CAMERA',
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'POST_NOTIFICATIONS',
      'WAKE_LOCK',
    ],
    includePrinterPlugin: false,
    includeOrderWakeupPlugin: true,
    includeSosSirenPlugin: false,
  },
  merchant: {
    name: 'Dumri Merchant',
    scheme: 'dumri-merchant',
    androidPackage: 'com.dumri.merchant',
    iosBundleId: 'com.dumri.merchant',
    icon: './assets/variants/merchant/icon.png',
    adaptiveForeground: './assets/variants/merchant/adaptive-icon.png',
    adaptiveBg: '#0B192C',
    mourningIcon: './assets/mourning/merchant/icon.png',
    mourningAdaptiveForeground: './assets/mourning/merchant/adaptive-icon.png',
    mourningAdaptiveBg: '#111111',
    splashImage: './assets/variants/merchant/splash-icon.png',
    splashBg: '#0B192C',
    androidPermissions: [
      'CAMERA',
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'POST_NOTIFICATIONS',
      'WAKE_LOCK',
      'BLUETOOTH_SCAN',
      'BLUETOOTH_CONNECT',
      'NEARBY_WIFI_DEVICES',
      'ACCESS_WIFI_STATE',
      'ACCESS_NETWORK_STATE',
      'CHANGE_WIFI_MULTICAST_STATE',
    ],
    includePrinterPlugin: true,
    includeOrderWakeupPlugin: true,
    includeSosSirenPlugin: false,
  },
  admin: {
    name: 'DUMRI BACK',
    scheme: 'dumri-admin',
    androidPackage: 'com.dumri.admin',
    iosBundleId: 'com.dumri.admin',
    icon: './assets/variants/admin/icon.png',
    adaptiveForeground: './assets/variants/admin/adaptive-icon.png',
    adaptiveBg: '#0B192C',
    mourningIcon: './assets/mourning/admin/icon.png',
    mourningAdaptiveForeground: './assets/mourning/admin/adaptive-icon.png',
    mourningAdaptiveBg: '#111111',
    splashImage: './assets/variants/admin/splash-icon.png',
    splashBg: '#0B192C',
    androidPermissions: [
      'CAMERA',
      'RECORD_AUDIO',
      'ACCESS_FINE_LOCATION',
      'ACCESS_COARSE_LOCATION',
      'POST_NOTIFICATIONS',
    ],
    includePrinterPlugin: false,
    includeOrderWakeupPlugin: false,
    includeSosSirenPlugin: true,
  },
};

export default ({
  config,
}: ConfigContext): ExpoConfig & {
  splash?: { image: string; resizeMode: 'contain' | 'cover'; backgroundColor: string };
} => {
  const v = VARIANT_CONFIG[VARIANT];
  let googleServicesFile: string | undefined;
  let iosGoogleServicesFile: string | undefined;
  try {
    const fsMod = require('fs');
    const pathMod = require('path');
    const rootLower = `${pathMod.resolve(__dirname).toLowerCase()}${pathMod.sep}`;
    const formatConfigFilePath = (candidatePath: string): string => {
      const resolvedAbs = pathMod.resolve(candidatePath);
      if (
        pathMod.isAbsolute(candidatePath) &&
        !resolvedAbs.toLowerCase().startsWith(rootLower)
      ) {
        return resolvedAbs;
      }
      return `./${pathMod.relative(__dirname, resolvedAbs).replace(/\\/g, '/')}`;
    };

    const envGoogleServices = String(process.env.GOOGLE_SERVICES_JSON || '').trim();
    const candidateGoogleServices = [
      ...(envGoogleServices ? [envGoogleServices] : []),
      pathMod.resolve(__dirname, 'firebase', `google-services-${VARIANT}.json`),
      pathMod.resolve(__dirname, 'google-services.json'),
    ];
    const resolvedGoogleServices = candidateGoogleServices.find((p: string) =>
      fsMod.existsSync(p)
    );
    googleServicesFile = resolvedGoogleServices
      ? formatConfigFilePath(resolvedGoogleServices)
      : envGoogleServices || undefined;

    const envIosGoogleServices = String(process.env.GOOGLE_SERVICE_INFO_PLIST || '').trim();
    const candidateIosGoogleServices = [
      ...(envIosGoogleServices ? [envIosGoogleServices] : []),
      pathMod.resolve(__dirname, 'firebase', `GoogleService-Info-${VARIANT}.plist`),
      pathMod.resolve(__dirname, 'GoogleService-Info.plist'),
    ];
    const resolvedIosGoogleServices = candidateIosGoogleServices.find((p: string) =>
      fsMod.existsSync(p)
    );
    iosGoogleServicesFile = resolvedIosGoogleServices
      ? formatConfigFilePath(resolvedIosGoogleServices)
      : envIosGoogleServices || undefined;
  } catch {
    googleServicesFile = undefined;
    iosGoogleServicesFile = undefined;
  }
  const plugins: NonNullable<ExpoConfig['plugins']> = ['expo-router'];
  plugins.push([
    './plugins/withDumriMourningIcon',
    {
      icon: v.mourningIcon,
      foregroundImage: v.mourningAdaptiveForeground,
      backgroundColor: v.mourningAdaptiveBg,
    },
  ]);
  if (v.includePrinterPlugin) {
    plugins.push('./plugins/withDumriPrinterPermissions');
  }
  if (v.includeOrderWakeupPlugin) {
    plugins.push('./plugins/withDumriOrderWakeup');
  }
  if (v.includeSosSirenPlugin) {
    plugins.push('./plugins/withDumriSosSiren');
  }
  plugins.push([
    'expo-notifications',
    {
      color: VARIANT === 'customer' ? '#EAB308' : '#0F172A',
      defaultChannel:
        VARIANT === 'merchant' || VARIANT === 'rider'
          ? 'dumri-orders-alert-v4-voice'
          : 'dumri-orders-alert-v4',
    },
  ]);
  plugins.push(
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Dumri ใช้ตำแหน่งเพื่อค้นหาร้านอาหารใกล้เคียงและนำทางจัดส่ง',
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission:
          'Dumri ต้องการเข้าถึงกล้องเพื่อถ่ายภาพสลิป อาหาร และเอกสารยืนยันตัวตน',
        recordAudioAndroid: VARIANT === 'admin',
      },
    ]
  );

  return {
    ...config,
    name: v.name,
    slug: 'dumri',
    owner: 'dumris-team',
    version: '1.0.0',
    runtimeVersion: `1.0.0-${VARIANT}`,
    updates: {
      url: 'https://u.expo.dev/9afbeb83-b530-4abb-9ea3-c221d06dbe2d',
      enabled: true,
      checkAutomatically: 'ON_LOAD',
      fallbackToCacheTimeout: 0,
    },
    orientation: 'portrait',
    icon: v.icon,
    scheme: v.scheme,
    userInterfaceStyle: 'light',
    splash: {
      image: v.splashImage,
      resizeMode: 'contain',
      backgroundColor: v.splashBg,
    },
    ios: {
      supportsTablet: false,
      bundleIdentifier: v.iosBundleId,
      buildNumber: '8',
      usesAppleSignIn: VARIANT !== 'admin',
      config: {
        usesNonExemptEncryption: false,
      },
      ...(iosGoogleServicesFile ? { googleServicesFile: iosGoogleServicesFile } : {}),
      infoPlist: {
        ITSAppUsesNonExemptEncryption: false,
        NSCameraUsageDescription:
          'Dumri ต้องการเข้าถึงกล้องเพื่อถ่ายภาพสลิปการโอนเงิน รูปยืนยันการส่งงาน รูปโปรไฟล์ และเอกสารยืนยันตัวตนพาร์ทเนอร์',
        NSPhotoLibraryUsageDescription:
          'Dumri ต้องการเข้าถึงคลังรูปภาพเพื่อเลือกสลิปการโอนเงิน รูปเมนูอาหาร รูปโปรไฟล์ และเอกสารยืนยันตัวตน',
        NSPhotoLibraryAddUsageDescription:
          'Dumri ต้องการสิทธิ์บันทึกรูปภาพคิวอาร์โค้ดพร้อมเพย์และใบเสร็จลงในอัลบั้มรูปของคุณเพื่อนำไปสแกนจ่ายในแอปธนาคาร',
        NSLocationWhenInUseUsageDescription:
          'Dumri ใช้ตำแหน่งของคุณเพื่อค้นหาร้านอาหารใกล้เคียง ปักหมุดจุดรับ-ส่ง และติดตามสถานะการจัดส่ง',
        LSApplicationQueriesSchemes: ['comgooglemaps', 'googlegmaps', 'maps', 'tel', 'mailto'],
        ...(VARIANT === 'admin'
          ? {
              NSMicrophoneUsageDescription:
                'DUMRI BACK ใช้ไมโครโฟนเฉพาะเมื่อผู้ดูแลระบบสั่งงานด้วยเสียงในห้องบริหาร (ตัวเลือกเสริม)',
            }
          : {}),
        ...(v.includeOrderWakeupPlugin || v.includeSosSirenPlugin
          ? {
              UIBackgroundModes: ['remote-notification'],
            }
          : {}),
        ...(v.includePrinterPlugin
          ? {
              NSBluetoothAlwaysUsageDescription:
                'Dumri ใช้ Bluetooth เฉพาะกรณีร้านค้าเชื่อมต่อเครื่องปริ้นใบเสร็จ (ตัวเลือกเสริม)',
              NSBluetoothPeripheralUsageDescription:
                'Dumri ใช้ Bluetooth เพื่อเชื่อมต่อเครื่องปริ้นใบเสร็จหน้าร้าน (ตัวเลือกเสริม)',
              NSLocalNetworkUsageDescription:
                'Dumri ใช้เครือข่าย Wi-Fi ภายในร้านเพื่อค้นหาและพิมพ์บิลออกเครื่องปริ้นหรือเครื่อง POS ของร้าน (ตัวเลือกเสริม)',
              NSBonjourServices: [
                '_ipp._tcp',
                '_ipps._tcp',
                '_pdl-datastream._tcp',
                '_printer._tcp',
                '_http._tcp',
              ],
              UISupportedExternalAccessoryProtocols: [
                'com.epson.escpos',
                'jp.star-m.starpro',
                'com.sunmi.printer',
              ],
            }
          : {}),
      },
      privacyManifests: {
        NSPrivacyTracking: false,
        NSPrivacyTrackingDomains: [],
        NSPrivacyCollectedDataTypes: [],
        NSPrivacyAccessedAPITypes: [
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryUserDefaults',
            NSPrivacyAccessedAPITypeReasons: ['CA92.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryFileTimestamp',
            NSPrivacyAccessedAPITypeReasons: ['C617.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategorySystemBootTime',
            NSPrivacyAccessedAPITypeReasons: ['35F9.1'],
          },
          {
            NSPrivacyAccessedAPIType: 'NSPrivacyAccessedAPICategoryDiskSpace',
            NSPrivacyAccessedAPITypeReasons: ['E174.1'],
          },
        ],
      },
    },
    android: {
      adaptiveIcon: {
        foregroundImage: v.adaptiveForeground,
        backgroundColor: v.adaptiveBg,
      },
      package: v.androidPackage,
      versionCode: 8,
      allowBackup: false,
      permissions: v.androidPermissions,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
    plugins,
    extra: {
      appVariant: VARIANT,
      eas: {
        projectId: '9afbeb83-b530-4abb-9ea3-c221d06dbe2d',
      },
    },
  };
};
