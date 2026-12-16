import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';

export type DumriAppIconName = 'default' | 'mourning';

interface NativeDumriAppIconModule {
  isSupported(): boolean;
  getIcon(): Promise<string>;
  setIcon(iconName: DumriAppIconName): Promise<boolean>;
}

const nativeModule: NativeDumriAppIconModule | null =
  Platform.OS === 'web'
    ? null
    : requireOptionalNativeModule<NativeDumriAppIconModule>('DumriAppIcon');

export function isDynamicAppIconSupported(): boolean {
  if (!nativeModule) return false;
  try {
    return nativeModule.isSupported() === true;
  } catch {
    return false;
  }
}

export async function getCurrentAppIcon(): Promise<DumriAppIconName> {
  if (!nativeModule) return 'default';
  try {
    const current = await nativeModule.getIcon();
    return current === 'mourning' ? 'mourning' : 'default';
  } catch {
    return 'default';
  }
}

export async function setAppIcon(iconName: DumriAppIconName): Promise<boolean> {
  if (!nativeModule) return false;
  try {
    return (await nativeModule.setIcon(iconName)) === true;
  } catch {
    return false;
  }
}
