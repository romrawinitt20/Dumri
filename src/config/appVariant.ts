import Constants from 'expo-constants';
import type { AppRole } from '../types/database.types';

export type DumriAppVariant = 'all' | 'customer' | 'rider' | 'merchant' | 'admin';

const RAW_VARIANT = String(
  process.env.EXPO_PUBLIC_APP_VARIANT ||
    (Constants.expoConfig?.extra as { appVariant?: string } | undefined)?.appVariant ||
    ''
)
  .trim()
  .toLowerCase();

export const APP_VARIANT: DumriAppVariant =
  RAW_VARIANT === 'customer' ||
  RAW_VARIANT === 'rider' ||
  RAW_VARIANT === 'merchant' ||
  RAW_VARIANT === 'admin'
    ? RAW_VARIANT
    : 'all';

export const isSingleRoleApp: boolean = APP_VARIANT !== 'all';

export interface AppVariantMetadata {
  variant: DumriAppVariant;
  displayName: string;
  badgeText: string;
  primaryRole: AppRole;
  allowedRoles: AppRole[];
  splashBg: string;
  statusBarStyle: 'light' | 'dark';
  scheme: string;
}

export const APP_VARIANT_META: AppVariantMetadata = (() => {
  switch (APP_VARIANT) {
    case 'customer':
      return {
        variant: 'customer',
        displayName: 'Dumri',
        badgeText: '',
        primaryRole: 'customer',
        allowedRoles: ['customer'],
        splashBg: '#FACC15',
        statusBarStyle: 'dark',
        scheme: 'dumri',
      };
    case 'rider':
      return {
        variant: 'rider',
        displayName: 'Dumri Rider',
        badgeText: 'RIDER',
        primaryRole: 'rider',
        allowedRoles: ['rider'],
        splashBg: '#FFFFFF',
        statusBarStyle: 'dark',
        scheme: 'dumri-rider',
      };
    case 'merchant':
      return {
        variant: 'merchant',
        displayName: 'Dumri Merchant',
        badgeText: 'MERCHANT',
        primaryRole: 'merchant',
        allowedRoles: ['merchant'],
        splashBg: '#0B192C',
        statusBarStyle: 'light',
        scheme: 'dumri-merchant',
      };
    case 'admin':
      return {
        variant: 'admin',
        displayName: 'DUMRI BACK',
        badgeText: 'BACK',
        primaryRole: 'admin',
        allowedRoles: ['admin'],
        splashBg: '#0B192C',
        statusBarStyle: 'light',
        scheme: 'dumri-admin',
      };
    case 'all':
    default:
      return {
        variant: 'all',
        displayName: 'Dumri',
        badgeText: '',
        primaryRole: 'customer',
        allowedRoles: ['customer', 'merchant', 'rider', 'admin'],
        splashBg: '#FACC15',
        statusBarStyle: 'dark',
        scheme: 'dumri',
      };
  }
})();

export function getDefaultRoleForCurrentApp(): AppRole {
  return APP_VARIANT_META.primaryRole;
}

export function isRoleAllowedInCurrentApp(role?: AppRole | string | null): boolean {
  if (!role) return false;
  if (APP_VARIANT === 'all') return true;
  return APP_VARIANT_META.allowedRoles.includes(role as AppRole);
}

export function getAppNameForRole(role?: AppRole | string | null): string {
  switch (role) {
    case 'rider':
      return 'Dumri Rider';
    case 'merchant':
      return 'Dumri Merchant';
    case 'admin':
      return 'DUMRI BACK';
    case 'customer':
    default:
      return 'Dumri (ลูกค้า)';
  }
}
