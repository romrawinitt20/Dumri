import React, { createContext, useContext, useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { AppState, Platform } from 'react-native';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import * as AppleAuthentication from 'expo-apple-authentication';
import type { Session, User } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from '../lib/supabase';
import type { UserProfile, AppRole, AdminAccountRecord } from '../types/database.types';
import { AdminManagementService } from '../services/adminManagementService';
import { MerchantStaffService } from '../services/merchantStaffService';
import { WithdrawalService } from '../services/withdrawalService';
import { AdminAttentionService } from '../services/adminAttentionService';
import { MerchantProfileService } from '../services/merchantProfileService';
import { RiderProfileService } from '../services/riderProfileService';
import { MenuService } from '../services/menuService';
import * as AddressService from '../services/addressService';
import { DumriCoinService } from '../services/dumriCoinService';
import { ComplaintService } from '../services/complaintService';
import { LaundryService } from '../services/laundryService';
import { FleetService } from '../services/fleetService';
import { PlatformSettingsService } from '../services/platformSettingsService';
import { MerchantPrinterPosService } from '../services/merchantPrinterPosService';
import { PromotionService } from '../services/promotionService';
import { HomePreloadService } from '../services/homePreloadService';
import { DemoStore } from '../services/demoStore';
import { RiderCreditWalletService } from '../services/riderCreditWalletService';
import { MerchantHoursService } from '../services/merchantHoursService';
import { MerchantScheduleService } from '../services/merchantScheduleService';
import { clearAllRegisteredScreenCaches } from '../utils/screenCacheRegistry';
import { clearOrderSummaryCache } from '../services/orderService';
import { AppUsageService } from '../services/appUsageService';
import {
  registerForPushNotificationsAsync,
  subscribeToUserNotifications,
} from '../services/notificationService';
import { unregisterDevicePushToken } from '../services/pushTokenService';
import { normalizeThaiPhone } from '../services/platformSecurityGuard';
import {
  isValidThaiPhone as isValidThaiProfilePhone,
  normalizeThaiPhone as normalizeProfilePhone,
} from '../utils/phoneUtils';
import {
  APP_VARIANT,
  APP_VARIANT_META,
  getAppNameForRole,
  getDefaultRoleForCurrentApp,
  isRoleAllowedInCurrentApp,
  isSingleRoleApp,
} from '../config/appVariant';
import { formatAuthErrorMessage } from '../utils/authCopy';
import {
  evaluateSocialAuthVisibility,
  formatAppleFullName,
  generateAppleNoncePair,
  isAppleCancelError,
} from '../utils/appleAuthHelper';

export type OAuthProviderKey = 'google';

try {
  WebBrowser.maybeCompleteAuthSession();
} catch {}

const OAUTH_PROVIDERS: string[] = ['google', 'apple', 'phone'];
const STORAGE_KEY_OAUTH_SETTINGS_CACHE = 'dumri_oauth_providers_cache_v1';
const STORAGE_KEY_APPLE_FULLNAME_PREFIX = 'dumri_apple_fullname_';

export function formatThaiPhoneToE164(raw: string): { e164: string; local: string } | null {
  const digits = normalizeThaiPhone(raw);
  if (digits.length < 9 || digits.length > 10 || !digits.startsWith('0')) {
    return null;
  }
  return {
    local: digits,
    e164: `+66${digits.slice(1)}`,
  };
}

function isExternalOAuthUser(authUser: User | null | undefined): boolean {
  if (!authUser) return false;
  const primary = String(authUser.app_metadata?.provider || '').toLowerCase();
  if (OAUTH_PROVIDERS.includes(primary)) return true;
  const list = authUser.app_metadata?.providers;
  if (Array.isArray(list)) {
    return list.some((p) => OAUTH_PROVIDERS.includes(String(p).toLowerCase()));
  }
  return false;
}

const STORAGE_KEY_PENDING_OAUTH_ROLE = 'dumri_pending_oauth_role';
const STORAGE_KEY_OAUTH_FLOW_STARTED_AT = 'dumri_oauth_flow_started_at';
const MAX_OAUTH_IMPLICIT_FLOW_AGE_MS = 10 * 60 * 1000;

function getOAuthRedirectUrl(): string {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}/auth/callback`;
    }
    return 'http://localhost:8081/auth/callback';
  }
  return Linking.createURL('auth/callback', { scheme: APP_VARIANT_META.scheme });
}

function parseOAuthUrlParams(urlStr: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!urlStr) return result;
  const parsePart = (part: string) => {
    if (!part) return;
    for (const pair of part.split('&')) {
      if (!pair) continue;
      const eqIdx = pair.indexOf('=');
      if (eqIdx === -1) continue;
      const key = decodeURIComponent(pair.slice(0, eqIdx).replace(/\+/g, ' '));
      const val = decodeURIComponent(pair.slice(eqIdx + 1).replace(/\+/g, ' '));
      if (key) result[key] = val;
    }
  };
  const hashIdx = urlStr.indexOf('#');
  const beforeHash = hashIdx >= 0 ? urlStr.slice(0, hashIdx) : urlStr;
  const hashPart = hashIdx >= 0 ? urlStr.slice(hashIdx + 1) : '';
  const queryIdx = beforeHash.indexOf('?');
  const queryPart = queryIdx >= 0 ? beforeHash.slice(queryIdx + 1) : '';
  parsePart(queryPart);
  parsePart(hashPart);
  return result;
}

// Production security: Never embed plaintext credentials or demo accounts in client bundles.

type AuthContextType = {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  adminAccess: AdminAccountRecord | null;
  adminAccessLoading: boolean;
  loading: boolean;
  refreshProfile: () => Promise<UserProfile | null>;
  refreshAdminAccess: () => Promise<void>;
  signOut: () => Promise<void>;
  signInWithCredentials: (data: {
    identifier: string;
    password: string;
    roleHint?: AppRole;
  }) => Promise<UserProfile>;
  signInWithGoogle: (roleHint?: AppRole) => Promise<UserProfile | null>;
  signInWithApple: (roleHint?: AppRole) => Promise<UserProfile | null>;
  signInWithOAuthProvider: (provider: OAuthProviderKey, roleHint?: AppRole) => Promise<UserProfile | null>;
  appleAuthEnabled: boolean;
  phoneOtpEnabled: boolean;
  canShowAppleAuth: boolean;
  canShowGoogleAuth: boolean;
  canShowPhoneOtp: boolean;
  requestPhoneOtp: (
    phone: string,
    roleHint?: AppRole
  ) => Promise<{ e164Phone: string; localPhone: string }>;
  verifyPhoneOtp: (params: {
    phone: string;
    token: string;
    roleHint?: AppRole;
  }) => Promise<UserProfile>;
  completeOAuthCallback: (incomingUrl?: string) => Promise<UserProfile | null>;
  registerCustomUser: (data: {
    fullName: string;
    phone?: string;
    role: AppRole;
    email?: string;
    password?: string;
    shopName?: string;
  }) => Promise<UserProfile>;
  resetPassword: (
    identifier: string,
    newPassword: string
  ) => Promise<{ success: boolean; message: string }>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<UserProfile | null>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function getDefaultAvatar(_role: AppRole): string {
  return '';
}

const BASE64URL_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * Pure-JS base64url JWT `exp` (seconds) decoder safe on Hermes without global `atob`.
 */
function getJwtExpSeconds(accessToken: string): number | null {
  try {
    const parts = String(accessToken || '').split('.');
    if (parts.length < 2 || !parts[1]) return null;
    let b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const mod = b64.length % 4;
    if (mod === 2) b64 += '==';
    else if (mod === 3) b64 += '=';
    else if (mod === 1) return null;

    let out = '';
    for (let i = 0; i < b64.length; i += 4) {
      const c1 = BASE64URL_CHARS.indexOf(b64.charAt(i));
      const c2 = BASE64URL_CHARS.indexOf(b64.charAt(i + 1));
      const c3Char = b64.charAt(i + 2);
      const c4Char = b64.charAt(i + 3);
      const c3 = c3Char === '=' ? -1 : BASE64URL_CHARS.indexOf(c3Char);
      const c4 = c4Char === '=' ? -1 : BASE64URL_CHARS.indexOf(c4Char);
      if (c1 < 0 || c2 < 0 || (c3Char !== '=' && c3 < 0) || (c4Char !== '=' && c4 < 0)) {
        return null;
      }
      const n = (c1 << 18) | (c2 << 12) | ((c3 < 0 ? 0 : c3) << 6) | (c4 < 0 ? 0 : c4);
      out += String.fromCharCode((n >> 16) & 0xff);
      if (c3 >= 0) out += String.fromCharCode((n >> 8) & 0xff);
      if (c4 >= 0) out += String.fromCharCode(n & 0xff);
    }
    const payload = JSON.parse(out);
    const exp = Number(payload?.exp);
    return Number.isFinite(exp) && exp > 0 ? exp : null;
  } catch {
    return null;
  }
}

function isDefinitiveAuthRejection(err: any): boolean {
  if (!err) return false;
  const status = Number(err?.status || err?.statusCode || 0);
  if (status === 401 || status === 403) return true;
  const msg = String(err?.message || err?.code || '').toLowerCase();
  return (
    msg.includes('invalid_jwt') ||
    msg.includes('invalid refresh token') ||
    msg.includes('refresh_token_not_found') ||
    msg.includes('user_not_found') ||
    msg.includes('invalid_grant') ||
    msg.includes('session_not_found')
  );
}

const SAFE_USER_COLUMNS = 'id, auth_uid, phone, full_name, email, role, status, avatar_url, created_at';

/**
 * Hydrate any columns omitted by an older fn_my_profile() RPC definition (e.g. phone, email, avatar_url).
 */
async function hydrateMissingRpcFields(rpcRow: Record<string, any>): Promise<Record<string, any>> {
  if (rpcRow.phone !== undefined && rpcRow.email !== undefined) {
    return rpcRow;
  }
  const { data: fullRow } = await supabase
    .from('users')
    .select(SAFE_USER_COLUMNS)
    .eq('id', rpcRow.id)
    .maybeSingle();
  return fullRow ? { ...rpcRow, ...fullRow } : rpcRow;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [adminAccess, setAdminAccess] = useState<AdminAccountRecord | null>(null);
  const [adminAccessLoading, setAdminAccessLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [appleAuthEnabled, setAppleAuthEnabled] = useState(false);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(true);
  const [phoneOtpEnabled, setPhoneOtpEnabled] = useState(false);
  const oauthSyncInFlightRef = useRef<Map<string, Promise<UserProfile | null>>>(new Map());
  const oauthCallbackInFlightRef = useRef<Promise<UserProfile | null> | null>(null);
  const lastHandledOAuthCodeRef = useRef<string | null>(null);
  const switchingOAuthSessionRef = useRef(false);
  const credentialAuthInFlightRef = useRef(false);
  const adminAccessResolvedForRef = useRef<number | null>(null);
  const fetchProfileInFlightRef = useRef<{
    uid: string;
    promise: Promise<UserProfile | null>;
  } | null>(null);

  const refreshAdminAccess = async () => {
    if (profile?.role === 'admin') {
      const resolved = await AdminManagementService.resolveAdminByUserProfile(profile);
      adminAccessResolvedForRef.current = resolved?.user_id ?? null;
      setAdminAccess(resolved);
      setAdminAccessLoading(false);
    } else {
      adminAccessResolvedForRef.current = null;
      setAdminAccess(null);
      setAdminAccessLoading(false);
    }
  };

  const fetchProfile = useCallback(async (expectedAuthUid?: string | null): Promise<UserProfile | null> => {
    let authUid = expectedAuthUid || null;
    if (!authUid) {
      try {
        const { data: sessData } = await supabase.auth.getSession();
        const liveToken = sessData?.session?.access_token;
        if (!liveToken || liveToken.startsWith('token-')) {
          return null;
        }
        authUid = sessData?.session?.user?.id || null;
      } catch (err) {
        console.warn('Error fetching profile session:', err);
        return null;
      }
    }
    if (!authUid) return null;

    if (fetchProfileInFlightRef.current && fetchProfileInFlightRef.current.uid === authUid) {
      return fetchProfileInFlightRef.current.promise;
    }

    const promise = (async (): Promise<UserProfile | null> => {
      try {
        // Primary: derive profile strictly from JWT-bound PostgreSQL RPC fn_my_profile()
        const { data: rpcData, error: rpcErr } = await supabase.rpc('fn_my_profile');
        const rawRpcRow = !rpcErr && Array.isArray(rpcData) && rpcData.length > 0 ? rpcData[0] : null;
        const rpcRow =
          rawRpcRow && (!rawRpcRow.auth_uid || rawRpcRow.auth_uid === authUid)
            ? await hydrateMissingRpcFields(rawRpcRow)
            : null;
        if (rpcRow && (!rpcRow.auth_uid || rpcRow.auth_uid === authUid)) {
          const verifiedProfile: UserProfile = {
            id: Number(rpcRow.id),
            auth_uid: String(rpcRow.auth_uid || authUid),
            phone: String(rpcRow.phone || ''),
            full_name: String(rpcRow.full_name || ''),
            email: String(rpcRow.email || ''),
            role: rpcRow.role as AppRole,
            status: rpcRow.status || 'active',
            avatar_url: String(rpcRow.avatar_url || ''),
            created_at: String(rpcRow.created_at || new Date().toISOString()),
          };
          if (isSingleRoleApp && !isRoleAllowedInCurrentApp(verifiedProfile.role)) {
            await supabase.auth.signOut().catch(() => {});
            await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
            adminAccessResolvedForRef.current = null;
            setSession(null);
            setUser(null);
            setProfile(null);
            setAdminAccess(null);
            setAdminAccessLoading(false);
            return null;
          }
          if (verifiedProfile.role === 'admin') {
            const resolved = await AdminManagementService.resolveAdminByUserProfile(verifiedProfile);
            adminAccessResolvedForRef.current = resolved?.user_id ?? null;
            setAdminAccess(resolved);
            setAdminAccessLoading(false);
          } else {
            adminAccessResolvedForRef.current = null;
            setAdminAccess(null);
            setAdminAccessLoading(false);
          }
          setProfile(verifiedProfile);
          await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(verifiedProfile)).catch(() => {});
          return verifiedProfile;
        }

        // Secondary: direct lookup strictly keyed by verified Supabase Auth UUID (NEVER AsyncStorage ID!)
        const { data: dbRow } = await supabase
          .from('users')
          .select(SAFE_USER_COLUMNS)
          .eq('auth_uid', authUid)
          .maybeSingle();

        if (dbRow) {
          const verifiedProfile: UserProfile = {
            id: Number(dbRow.id),
            auth_uid: String(dbRow.auth_uid || authUid),
            phone: String(dbRow.phone || ''),
            full_name: String(dbRow.full_name || ''),
            email: String(dbRow.email || ''),
            role: dbRow.role as AppRole,
            status: dbRow.status || 'active',
            avatar_url: String(dbRow.avatar_url || ''),
            created_at: String(dbRow.created_at || new Date().toISOString()),
          };
          if (isSingleRoleApp && !isRoleAllowedInCurrentApp(verifiedProfile.role)) {
            await supabase.auth.signOut().catch(() => {});
            await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
            adminAccessResolvedForRef.current = null;
            setSession(null);
            setUser(null);
            setProfile(null);
            setAdminAccess(null);
            setAdminAccessLoading(false);
            return null;
          }
          if (verifiedProfile.role === 'admin') {
            const resolved = await AdminManagementService.resolveAdminByUserProfile(verifiedProfile);
            adminAccessResolvedForRef.current = resolved?.user_id ?? null;
            setAdminAccess(resolved);
            setAdminAccessLoading(false);
          } else {
            adminAccessResolvedForRef.current = null;
            setAdminAccess(null);
            setAdminAccessLoading(false);
          }
          setProfile(verifiedProfile);
          await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(verifiedProfile)).catch(() => {});
          return verifiedProfile;
        }
      } catch (err) {
        console.warn('Error fetching profile:', err);
      }
      return null;
    })().finally(() => {
      if (fetchProfileInFlightRef.current?.promise === promise) {
        fetchProfileInFlightRef.current = null;
      }
    });

    fetchProfileInFlightRef.current = { uid: authUid, promise };
    return promise;
  }, []);

  const establishRealSupabaseJwt = async (
    identifier: string,
    password: string,
    emailHint?: string | null,
    roleHint?: AppRole | null,
    expectedAuthUid?: string | null
  ): Promise<{ session: Session | null; authUid: string | null }> => {
    // Primary for multi-role accounts: ask dumri-admin-auth to resolve the EXACT role-scoped auth.users email & UUID
    // so two roles sharing a phone or real email NEVER cross-authenticate into the wrong role!
    try {
      const { data: syncRes, error: syncErr } = await supabase.functions.invoke('dumri-admin-auth', {
        body: {
          action: 'issue_real_jwt_for_credentials',
          identifier,
          password,
          role: roleHint || null,
        },
      });
      if (!syncErr && (syncRes?.ok || syncRes?.success) && syncRes?.auth_email) {
        const { data: syncedAuth } = await supabase.auth.signInWithPassword({
          email: String(syncRes.auth_email),
          password,
        });
        if (syncedAuth?.session) {
          const signedUid = syncedAuth.session.user?.id || syncRes.auth_uid || null;
          if (!expectedAuthUid || signedUid === expectedAuthUid) {
            return {
              session: syncedAuth.session,
              authUid: signedUid,
            };
          }
        }
      }
    } catch (err) {
      console.warn('establishRealSupabaseJwt sync warning:', err);
    }

    // Fallback direct email login ONLY when it matches expectedAuthUid (prevents cross-role hijack!)
    const cleanEmail =
      (emailHint || '').trim().toLowerCase() ||
      (identifier.includes('@') ? identifier.trim().toLowerCase() : '');

    if (cleanEmail && (!roleHint || roleHint === 'admin')) {
      try {
        const { data: directAuth } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (
          directAuth?.session &&
          (!expectedAuthUid || directAuth.session.user?.id === expectedAuthUid)
        ) {
          return {
            session: directAuth.session,
            authUid: directAuth.session.user?.id || null,
          };
        }
      } catch {}
    }

    return { session: null, authUid: null };
  };

  const signInWithCredentials = async (data: {
    identifier: string;
    password: string;
    roleHint?: AppRole;
  }): Promise<UserProfile> => {
    const cleanId = data.identifier.trim();
    const cleanPass = data.password.trim();

    if (!cleanId) {
      throw new Error('กรุณาระบุอีเมลหรือเบอร์โทรศัพท์เพื่อเข้าสู่ระบบ');
    }
    if (!cleanPass) {
      throw new Error('กรุณาระบุรหัสผ่านเพื่อเข้าสู่ระบบ');
    }

    let targetProfile: UserProfile | null = null;
    let resolvedAdminAccess: AdminAccountRecord | null = null;

    // 1. Authenticate strictly against role-aware rate-limited PostgreSQL RPC (fn_auth_login_v3)
    const { data: v3Res, error: v3Err } = await supabase.rpc('fn_auth_login_v3', {
      p_identifier: cleanId,
      p_password: cleanPass,
      p_role: data.roleHint || null,
    });

    if (v3Err) {
      throw new Error(
        formatAuthErrorMessage(
          v3Err.message || 'ไม่สามารถตรวจสอบบัญชีได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
          { expectedRole: data.roleHint, isSingleRoleApp }
        )
      );
    }
    if (!v3Res?.ok || !v3Res?.user) {
      const authErr = new Error(
        formatAuthErrorMessage(
          v3Res?.error || 'อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง',
          {
            expectedRole: data.roleHint,
            isSingleRoleApp,
            roleMismatch: Boolean(v3Res?.role_mismatch),
            availableRoles: Array.isArray(v3Res?.available_roles) ? v3Res.available_roles : null,
          }
        )
      ) as Error & { code?: string; availableRoles?: string[] };
      if (v3Res?.role_mismatch) {
        authErr.code = 'ROLE_MISMATCH';
        authErr.availableRoles = Array.isArray(v3Res?.available_roles) ? v3Res.available_roles : [];
      }
      throw authErr;
    }

    const row = v3Res.user;
    if (row) {
      const role = (row.role as AppRole) || 'customer';
      targetProfile = {
        id: row.id,
        auth_uid: row.auth_uid || '',
        phone: row.phone,
        full_name: row.full_name,
        email: row.email,
        role,
        status: row.status || 'active',
        avatar_url: row.avatar_url || getDefaultAvatar(role),
        created_at: row.created_at,
      };
    }

    if (!targetProfile) {
      throw new Error('ไม่พบบัญชีผู้ใช้นี้ กรุณาตรวจสอบอีเมลหรือเบอร์โทรศัพท์ หรือลงทะเบียนสมัครสมาชิกใหม่');
    }

    // 2. Establish a REAL role-scoped Supabase Auth JWT session matching targetProfile.role & auth_uid
    credentialAuthInFlightRef.current = true;
    try {
      const jwtResult = await establishRealSupabaseJwt(
        cleanId,
        cleanPass,
        targetProfile.email,
        targetProfile.role,
        targetProfile.auth_uid || null
      );
      const liveSession = jwtResult.session;
      if (jwtResult.authUid) {
        targetProfile = { ...targetProfile, auth_uid: jwtResult.authUid };
      }

      if (!liveSession?.access_token || liveSession.access_token.startsWith('token-')) {
        setLoading(false);
        throw new Error('ไม่สามารถสร้างเซสชันยืนยันตัวตนกับ Supabase Auth ได้ กรุณาลองใหม่อีกครั้ง');
      }

      // 3. Resolve live Admin role & zone permissions from Supabase AFTER real JWT is active
      if (targetProfile.role === 'admin') {
        resolvedAdminAccess = await AdminManagementService.resolveAdminByUserProfile(targetProfile);
        if (!resolvedAdminAccess || !resolvedAdminAccess.is_active) {
          await supabase.auth.signOut().catch(() => {});
          adminAccessResolvedForRef.current = null;
          setAdminAccess(null);
          setAdminAccessLoading(false);
          throw new Error('บัญชีแอดมินนี้ถูกระงับสิทธิ์หรือยังไม่ได้รับอนุญาตในฐานข้อมูล');
        }
        adminAccessResolvedForRef.current = resolvedAdminAccess.user_id;
      } else {
        adminAccessResolvedForRef.current = null;
      }

      try {
        await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(targetProfile));
        await AsyncStorage.removeItem('dumri_demo_role');
      } catch {}

      setAdminAccessLoading(false);
      setProfile(targetProfile);
      setAdminAccess(resolvedAdminAccess);
      setUser(liveSession.user);
      setSession(liveSession);
      setLoading(false);

      return targetProfile;
    } finally {
      credentialAuthInFlightRef.current = false;
    }
  };

  const registerCustomUser = async (data: {
    fullName: string;
    phone?: string;
    role: AppRole;
    email?: string;
    password?: string;
    shopName?: string;
  }): Promise<UserProfile> => {
    AdminManagementService.assertPublicRegistrationBlocked(data.role);

    const cleanPhone = (data.phone || '').trim().replace(/[^0-9]/g, '');
    const cleanEmail = (data.email || '').trim().toLowerCase();
    const hasValidEmail =
      cleanEmail.includes('@') && (cleanEmail.split('@')[1] || '').includes('.');

    if (!data.fullName.trim()) {
      throw new Error('กรุณาระบุชื่อ-นามสกุล');
    }
    if (!cleanPhone && !hasValidEmail) {
      throw new Error('กรุณาระบุอีเมลหรือเบอร์โทรศัพท์ที่ถูกต้องอย่างน้อย 1 ช่องทาง');
    }
    if (cleanPhone && (cleanPhone.length < 9 || cleanPhone.length > 15)) {
      throw new Error('กรุณาระบุเบอร์โทรศัพท์มือถือ 9-10 หลักให้ถูกต้อง');
    }
    if (cleanEmail && !hasValidEmail) {
      throw new Error('รูปแบบอีเมลไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง');
    }

    const cleanPassword = data.password?.trim() || '';
    if (cleanPassword.length < 6) {
      throw new Error('รหัสผ่านต้องมีความยาวอย่างน้อย 6 ตัวอักษร');
    }

    // Register directly on live Supabase PostgreSQL via fn_auth_register
    const { data: regRows, error: regError } = await supabase.rpc('fn_auth_register', {
      p_phone: cleanPhone || '',
      p_full_name: data.fullName.trim(),
      p_role: data.role,
      p_password: cleanPassword,
      p_email: cleanEmail || null,
      p_shop_name: data.shopName?.trim() || null,
    });

    if (regError) {
      throw new Error(
        formatAuthErrorMessage(
          regError.message || 'ไม่สามารถสมัครสมาชิกได้ กรุณาตรวจสอบข้อมูลอีกครั้ง',
          { expectedRole: data.role, isSingleRoleApp }
        )
      );
    }

    if (!regRows || !Array.isArray(regRows) || regRows.length === 0) {
      throw new Error('ระบบไม่สามารถสร้างบัญชีได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
    }

    const row = regRows[0];
    let newProfile: UserProfile = {
      id: row.id,
      auth_uid: row.auth_uid || '',
      phone: row.phone,
      full_name: row.full_name,
      email: row.email,
      role: (row.role as AppRole) || data.role,
      status: row.status || 'active',
      avatar_url: getDefaultAvatar(data.role),
      created_at: row.created_at || new Date().toISOString(),
    };

    // Immediately provision & sign in a real role-scoped Supabase Auth JWT so newly registered users pass RLS!
    credentialAuthInFlightRef.current = true;
    try {
      const jwtResult = await establishRealSupabaseJwt(
        cleanPhone || cleanEmail,
        cleanPassword,
        newProfile.email,
        data.role,
        newProfile.auth_uid || null
      );
      if (jwtResult.authUid) {
        newProfile = { ...newProfile, auth_uid: jwtResult.authUid };
      }

      if (!jwtResult.session?.access_token || jwtResult.session.access_token.startsWith('token-')) {
        setLoading(false);
        throw new Error(
          'สมัครสมาชิกสำเร็จแล้ว แต่ไม่สามารถสร้างเซสชันยืนยันตัวตนอัตโนมัติได้ กรุณาเข้าสู่ระบบด้วยอีเมลหรือเบอร์โทรศัพท์และรหัสผ่าน'
        );
      }

      const liveSession = jwtResult.session;

      try {
        await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(newProfile));
        await AsyncStorage.removeItem('dumri_demo_role');
      } catch (e) {
        console.warn('Failed to save active profile:', e);
      }

      adminAccessResolvedForRef.current = null;
      setAdminAccess(null);
      setAdminAccessLoading(false);
      setProfile(newProfile);
      setUser(liveSession.user);
      setSession(liveSession);
      setLoading(false);

      return newProfile;
    } finally {
      credentialAuthInFlightRef.current = false;
    }
  };

  const resetPassword = async (
    identifier: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    const cleanId = identifier.trim();
    const cleanPass = newPassword.trim();

    if (!cleanId) {
      throw new Error('กรุณาระบุเบอร์โทรศัพท์หรืออีเมลที่ใช้ลงทะเบียน');
    }

    const { data: sessData } = await supabase.auth.getSession();
    const activeAccessToken = sessData?.session?.access_token;
    const hasVerifiedSession = Boolean(
      activeAccessToken && !activeAccessToken.startsWith('token-')
    );

    if (hasVerifiedSession && cleanPass) {
      if (cleanPass.length < 6) {
        throw new Error('กรุณากำหนดรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร');
      }

      const targetRole = isSingleRoleApp
        ? getDefaultRoleForCurrentApp()
        : profile?.role || null;

      const { data: fnRes, error: fnErr } = await supabase.functions.invoke('dumri-admin-auth', {
        body: {
          action: 'user_set_password_with_verified_session',
          new_password: cleanPass,
          identifier: cleanId,
          role: targetRole,
        },
        headers: {
          Authorization: `Bearer ${activeAccessToken}`,
        },
      });

      if (fnErr || (fnRes && fnRes.ok === false)) {
        throw new Error(
          fnRes?.error ||
            fnRes?.message ||
            fnErr?.message ||
            'ไม่สามารถบันทึกรหัสผ่านใหม่ได้ กรุณาลองใหม่อีกครั้ง'
        );
      }

      await supabase.auth.updateUser({ password: cleanPass }).catch(() => {});

      return {
        success: true,
        message:
          fnRes?.message ||
          'ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที',
      };
    }

    if (!cleanId.includes('@')) {
      throw new Error(
        'เพื่อความปลอดภัย ระบบปิดการรีเซ็ตรหัสผ่านด้วยเบอร์โทรโดยตรง กรุณาเข้าสู่ระบบด้วยรหัส OTP หรือติดต่อแอดมิน DUMRI'
      );
    }
    if (cleanPass && cleanPass.length < 6) {
      throw new Error('กรุณากำหนดรหัสผ่านใหม่อย่างน้อย 6 ตัวอักษร');
    }

    const { error } = await supabase.auth.resetPasswordForEmail(cleanId);
    if (error) {
      throw new Error(error.message || 'ไม่สามารถส่งลิงก์รีเซ็ตรหัสผ่านทางอีเมลได้ กรุณาลองใหม่อีกครั้ง');
    }

    return {
      success: true,
      message: 'ส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ไปยังอีเมลของคุณแล้ว กรุณาตรวจสอบกล่องจดหมาย',
    };
  };

  const syncOAuthSession = useCallback(
    async (
      oauthSession: Session,
      roleHint?: AppRole,
      fullNameHint?: string | null
    ): Promise<UserProfile | null> => {
      const authUser = oauthSession?.user;
      if (!authUser || !oauthSession.access_token) return null;

      const existingPromise = oauthSyncInFlightRef.current.get(authUser.id);
      if (existingPromise) {
        return existingPromise;
      }

      const task = (async (): Promise<UserProfile | null> => {
        let effectiveRole: AppRole = isSingleRoleApp
          ? getDefaultRoleForCurrentApp()
          : roleHint || 'customer';
        if (!isSingleRoleApp && !roleHint) {
          try {
            const savedRole = await AsyncStorage.getItem(STORAGE_KEY_PENDING_OAUTH_ROLE);
            if (savedRole === 'merchant' || savedRole === 'rider' || savedRole === 'customer') {
              effectiveRole = savedRole;
            }
          } catch {}
        }
        if (effectiveRole === 'admin') {
          if (isSingleRoleApp) {
            return await fetchProfile(authUser.id);
          }
          effectiveRole = 'customer';
        }

        let resolvedProfile: UserProfile | null = null;
        let strictRoleMismatchError: string | null = null;
        let switchSessionError: string | null = null;
        let activeOAuthSession: Session = oauthSession;
        let activeAuthUser: User = authUser;

        try {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 10000);
          try {
            const resp = await fetch(`${SUPABASE_URL}/functions/v1/dumri-admin-auth`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                apikey: SUPABASE_ANON_KEY,
                Authorization: `Bearer ${oauthSession.access_token}`,
              },
              body: JSON.stringify({
                action: 'sync_oauth_user',
                accessToken: oauthSession.access_token,
                roleHint: effectiveRole,
                strictRole: isSingleRoleApp,
                fullNameHint: fullNameHint || undefined,
              }),
              signal: controller.signal,
            });
            const payload = await resp.json().catch(() => null);
            const isAppleSession =
              String(authUser.app_metadata?.provider || '').toLowerCase() === 'apple' ||
              (Array.isArray(authUser.app_metadata?.providers) &&
                authUser.app_metadata.providers.some((p) => String(p).toLowerCase() === 'apple'));
            const providerDisplay = isAppleSession ? 'Apple' : 'Google';
            if (!resp.ok && payload?.code === 'ROLE_MISMATCH') {
              strictRoleMismatchError = payload.actualRole
                ? `บัญชี ${providerDisplay} นี้ผูกกับแอป ${getAppNameForRole(payload.actualRole)} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(payload.actualRole)}`
                : formatAuthErrorMessage(payload.error, {
                    expectedRole: effectiveRole,
                    isSingleRoleApp,
                  });
            } else if (!resp.ok && payload?.error && !isSingleRoleApp) {
              switchSessionError = formatAuthErrorMessage(payload.error, {
                expectedRole: effectiveRole,
                isSingleRoleApp,
              });
            } else if (!resp.ok && payload?.error && payload?.code !== 'ROLE_MISMATCH') {
              switchSessionError = formatAuthErrorMessage(payload.error, {
                expectedRole: effectiveRole,
                isSingleRoleApp,
              });
            } else if (resp.ok && payload?.ok && payload?.profile) {
              if (payload.switchedSession && payload.sessionExchange?.tokenHash) {
                switchingOAuthSessionRef.current = true;
                try {
                  const { data: exchanged, error: exErr } = await supabase.auth.verifyOtp({
                    token_hash: String(payload.sessionExchange.tokenHash),
                    type: 'magiclink',
                  });
                  if (exErr || !exchanged?.session?.user) {
                    switchSessionError = 'ไม่สามารถเชื่อมต่อเซสชันสำหรับบัญชีของแอปนี้ได้ กรุณาลองใหม่อีกครั้ง';
                  } else {
                    activeOAuthSession = exchanged.session;
                    activeAuthUser = exchanged.session.user;
                  }
                } catch {
                  switchSessionError = 'ไม่สามารถเชื่อมต่อเซสชันสำหรับบัญชีของแอปนี้ได้ กรุณาลองใหม่อีกครั้ง';
                } finally {
                  switchingOAuthSessionRef.current = false;
                }
              }

              if (!switchSessionError) {
                const p = payload.profile;
                const role = (p.role as AppRole) || effectiveRole;
                resolvedProfile = {
                  id: Number(p.id),
                  auth_uid: String(p.auth_uid || activeAuthUser.id),
                  phone: String(p.phone || ''),
                  full_name: String(
                    p.full_name ||
                      activeAuthUser.user_metadata?.full_name ||
                      activeAuthUser.user_metadata?.name ||
                      activeAuthUser.email?.split('@')[0] ||
                      'ผู้ใช้ Dumri'
                  ),
                  email: String(p.email || activeAuthUser.email || ''),
                  role,
                  status: p.status || (role === 'customer' ? 'active' : 'pending'),
                  avatar_url: String(
                    p.avatar_url ||
                      activeAuthUser.user_metadata?.avatar_url ||
                      activeAuthUser.user_metadata?.picture ||
                      getDefaultAvatar(role)
                  ),
                  created_at: String(p.created_at || activeAuthUser.created_at || new Date().toISOString()),
                };
              }
            }
          } finally {
            clearTimeout(timeoutId);
          }
        } catch (syncErr) {
          console.warn('sync_oauth_user edge call fallback:', syncErr);
        }

        if (switchSessionError) {
          await supabase.auth.signOut().catch(() => {});
          await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
          await AsyncStorage.removeItem(STORAGE_KEY_PENDING_OAUTH_ROLE).catch(() => {});
          adminAccessResolvedForRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
          setAdminAccess(null);
          setAdminAccessLoading(false);
          setLoading(false);
          throw new Error(switchSessionError);
        }

        if (strictRoleMismatchError) {
          await supabase.auth.signOut().catch(() => {});
          await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
          await AsyncStorage.removeItem(STORAGE_KEY_PENDING_OAUTH_ROLE).catch(() => {});
          adminAccessResolvedForRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
          setAdminAccess(null);
          setAdminAccessLoading(false);
          setLoading(false);
          throw new Error(strictRoleMismatchError);
        }

        if (!resolvedProfile) {
          try {
            const { data: rpcData, error: rpcErr } = await supabase.rpc('fn_my_profile');
            const rawRpcRow = !rpcErr && Array.isArray(rpcData) && rpcData.length > 0 ? rpcData[0] : null;
            const rpcRow =
              rawRpcRow && (!rawRpcRow.auth_uid || rawRpcRow.auth_uid === authUser.id)
                ? await hydrateMissingRpcFields(rawRpcRow)
                : null;
            if (rpcRow && (!rpcRow.auth_uid || rpcRow.auth_uid === authUser.id)) {
              const role = (rpcRow.role as AppRole) || 'customer';
              resolvedProfile = {
                id: Number(rpcRow.id),
                auth_uid: String(rpcRow.auth_uid || authUser.id),
                phone: String(rpcRow.phone || ''),
                full_name:
                  String(rpcRow.full_name || '') ||
                  String(authUser.user_metadata?.full_name || authUser.user_metadata?.name || 'ผู้ใช้ Dumri'),
                email: String(rpcRow.email || authUser.email || ''),
                role,
                status: rpcRow.status || 'active',
                avatar_url:
                  String(rpcRow.avatar_url || '') ||
                  String(authUser.user_metadata?.avatar_url || authUser.user_metadata?.picture || '') ||
                  getDefaultAvatar(role),
                created_at: String(rpcRow.created_at || new Date().toISOString()),
              };
            }
          } catch {}
        }

        if (strictRoleMismatchError) {
          await supabase.auth.signOut().catch(() => {});
          await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
          await AsyncStorage.removeItem(STORAGE_KEY_PENDING_OAUTH_ROLE).catch(() => {});
          setSession(null);
          setUser(null);
          setProfile(null);
          setAdminAccess(null);
          setLoading(false);
          throw new Error(strictRoleMismatchError);
        }

        if (!resolvedProfile) {
          try {
            const { data: dbRow } = await supabase
              .from('users')
              .select(SAFE_USER_COLUMNS)
              .eq('auth_uid', authUser.id)
              .maybeSingle();
            if (dbRow) {
              const role = (dbRow.role as AppRole) || 'customer';
              resolvedProfile = {
                id: dbRow.id,
                auth_uid: dbRow.auth_uid || authUser.id,
                phone: dbRow.phone || '',
                full_name:
                  dbRow.full_name ||
                  String(authUser.user_metadata?.full_name || authUser.user_metadata?.name || 'ผู้ใช้ Dumri'),
                email: dbRow.email || authUser.email || '',
                role,
                status: dbRow.status || 'active',
                avatar_url:
                  dbRow.avatar_url ||
                  String(authUser.user_metadata?.avatar_url || authUser.user_metadata?.picture || '') ||
                  getDefaultAvatar(role),
                created_at: dbRow.created_at || new Date().toISOString(),
              };
            }
          } catch {}
        }

        if (!resolvedProfile) {
          const fallbackMeta = (authUser.user_metadata || {}) as Record<string, any>;
          resolvedProfile = {
            id: 0,
            auth_uid: authUser.id,
            phone: '',
            full_name: String(
              fallbackMeta.full_name || fallbackMeta.name || authUser.email?.split('@')[0] || 'ผู้ใช้ Google'
            ),
            email: authUser.email || '',
            role: effectiveRole,
            status: effectiveRole === 'customer' ? 'active' : 'pending',
            avatar_url: String(fallbackMeta.avatar_url || fallbackMeta.picture || ''),
            created_at: authUser.created_at || new Date().toISOString(),
          };
        }

        if (isSingleRoleApp && !isRoleAllowedInCurrentApp(resolvedProfile.role)) {
          const mismatchRole = resolvedProfile.role;
          await supabase.auth.signOut().catch(() => {});
          await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
          await AsyncStorage.removeItem(STORAGE_KEY_PENDING_OAUTH_ROLE).catch(() => {});
          adminAccessResolvedForRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
          setAdminAccess(null);
          setAdminAccessLoading(false);
          setLoading(false);
          throw new Error(
            `บัญชี Google/โซเชียลนี้ผูกกับแอป ${getAppNameForRole(mismatchRole)} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${getAppNameForRole(mismatchRole)} ครับ`
          );
        }

        let resolvedAdmin: AdminAccountRecord | null = null;
        if (resolvedProfile.role === 'admin') {
          resolvedAdmin = await AdminManagementService.resolveAdminByUserProfile(resolvedProfile);
          adminAccessResolvedForRef.current = resolvedAdmin?.user_id ?? null;
        } else {
          adminAccessResolvedForRef.current = null;
        }

        try {
          await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(resolvedProfile));
          await AsyncStorage.removeItem(STORAGE_KEY_PENDING_OAUTH_ROLE);
          await AsyncStorage.removeItem(STORAGE_KEY_OAUTH_FLOW_STARTED_AT);
          await AsyncStorage.removeItem('dumri_demo_role');
        } catch {}

        setProfile(resolvedProfile);
        setAdminAccess(resolvedAdmin);
        setAdminAccessLoading(false);
        setUser(activeAuthUser);
        setSession(activeOAuthSession);
        setLoading(false);

        return resolvedProfile;
      })();

      oauthSyncInFlightRef.current.set(authUser.id, task);
      try {
        return await task;
      } finally {
        oauthSyncInFlightRef.current.delete(authUser.id);
      }
    },
    [fetchProfile]
  );

  const completeOAuthCallback = useCallback(
    async (incomingUrl?: string): Promise<UserProfile | null> => {
      if (oauthCallbackInFlightRef.current) {
        return oauthCallbackInFlightRef.current;
      }

      const runner = (async (): Promise<UserProfile | null> => {
        const urlStr =
          incomingUrl ||
          (Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.href : '');

        // Ignore incoming deep links targeting a different Dumri app variant's scheme
        if (Platform.OS !== 'web' && isSingleRoleApp && urlStr && urlStr.includes('://')) {
          const expectedPrefix = `${APP_VARIANT_META.scheme}://`;
          if (
            !urlStr.startsWith(expectedPrefix) &&
            !urlStr.startsWith('exp://') &&
            !urlStr.startsWith('exps://')
          ) {
            return null;
          }
        }

        const params = parseOAuthUrlParams(urlStr);

        if (params.error || params.error_description) {
          const rawErr = params.error_description || params.error;
          if (/access_denied|cancel/i.test(rawErr)) {
            throw new Error('คุณได้ยกเลิกการเข้าสู่ระบบ');
          }
          throw new Error(`การยืนยันตัวตนไม่สำเร็จ: ${rawErr}`);
        }

        if (params.code && lastHandledOAuthCodeRef.current === params.code) {
          return await fetchProfile();
        }

        let activeSession: Session | null = null;

        // 1. On Native (Chrome Custom Tabs / Deep Link), exchange new PKCE code FIRST so account switching never reuses a stale session
        if (Platform.OS !== 'web' && params.code) {
          lastHandledOAuthCodeRef.current = params.code;
          const { data: exchanged, error: exErr } = await supabase.auth.exchangeCodeForSession(
            params.code
          );
          if (exchanged?.session?.user) {
            activeSession = exchanged.session;
          } else if (exErr) {
            const { data: retryData } = await supabase.auth.getSession();
            if (retryData?.session?.user) {
              activeSession = retryData.session;
            } else {
              throw new Error(
                exErr.message || 'รหัสยืนยัน Google OAuth หมดอายุหรือไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง'
              );
            }
          }
        }

        // 2. Check if Supabase JS detectSessionInUrl already exchanged the PKCE code on Web (or no-code resume)
        if (!activeSession) {
          const { data: initialData } = await supabase.auth.getSession();
          if (initialData?.session?.user) {
            activeSession = initialData.session;
          }
        }

        // 3. Fallback PKCE exchange (Web fallback when code was not yet consumed)
        if (!activeSession && params.code) {
          lastHandledOAuthCodeRef.current = params.code;
          const { data: exchanged, error: exErr } = await supabase.auth.exchangeCodeForSession(
            params.code
          );
          if (exchanged?.session?.user) {
            activeSession = exchanged.session;
          } else if (exErr) {
            const { data: retryData } = await supabase.auth.getSession();
            if (retryData?.session?.user) {
              activeSession = retryData.session;
            } else {
              throw new Error(
                exErr.message || 'รหัสยืนยัน Google OAuth หมดอายุหรือไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง'
              );
            }
          }
        }

        // 3b. Implicit hash token fallback (#access_token=...&refresh_token=...)
        // M-3 CSRF Guard: Only accept implicit hash tokens if this device initiated an OAuth/recovery flow within 10 minutes
        // (or is completing a web password recovery link). Rejects unsolicited deep-link login CSRF (`dumri://auth/callback#access_token=...`).
        if (!activeSession && params.access_token && params.refresh_token) {
          let allowImplicitSession = Platform.OS === 'web' && params.type === 'recovery';
          if (!allowImplicitSession) {
            try {
              const startedRaw = await AsyncStorage.getItem(STORAGE_KEY_OAUTH_FLOW_STARTED_AT);
              const startedMs = startedRaw ? Number(startedRaw) : 0;
              if (Number.isFinite(startedMs) && startedMs > 0 && Date.now() - startedMs <= MAX_OAUTH_IMPLICIT_FLOW_AGE_MS) {
                allowImplicitSession = true;
              }
            } catch {}
          }
          if (allowImplicitSession) {
            const { data: setSessData } = await supabase.auth.setSession({
              access_token: params.access_token,
              refresh_token: params.refresh_token,
            });
            if (setSessData?.session?.user) {
              activeSession = setSessData.session;
            }
          }
        }

        // 4. Short wait fallback in case Web PKCE URL exchange is completing asynchronously
        if (!activeSession) {
          await new Promise((r) => setTimeout(r, 450));
          const { data: lateData } = await supabase.auth.getSession();
          activeSession = lateData?.session ?? null;
        }

        if (
          Platform.OS === 'web' &&
          typeof window !== 'undefined' &&
          window.history?.replaceState &&
          (window.location.search || window.location.hash)
        ) {
          try {
            window.history.replaceState({}, document.title, window.location.pathname);
          } catch {}
        }

        if (!activeSession?.user) {
          return null;
        }

        return await syncOAuthSession(activeSession);
      })();

      oauthCallbackInFlightRef.current = runner;
      try {
        return await runner;
      } finally {
        oauthCallbackInFlightRef.current = null;
      }
    },
    [syncOAuthSession, fetchProfile]
  );

  const signInWithOAuthProvider = useCallback(
    async (provider: OAuthProviderKey, roleHint?: AppRole): Promise<UserProfile | null> => {
      if (isSingleRoleApp && getDefaultRoleForCurrentApp() === 'admin') {
        throw new Error('บัญชีผู้ดูแลระบบกรุณาเข้าสู่ระบบด้วยอีเมลหรือเบอร์โทรศัพท์และรหัสผ่าน');
      }

      const safeRole: AppRole = isSingleRoleApp
        ? getDefaultRoleForCurrentApp() === 'admin'
          ? 'customer'
          : getDefaultRoleForCurrentApp()
        : roleHint === 'merchant' || roleHint === 'rider'
          ? roleHint
          : 'customer';

      if ((provider as string) !== 'google') {
        throw new Error('ระบบรองรับการเข้าสู่ระบบด่วนเฉพาะ Google เท่านั้น กรุณาใช้เบอร์โทรศัพท์ อีเมล หรือ Google');
      }

      const providerLabel = 'Google';

      const setupGuide =
        'ระบบแอปพร้อมเชื่อมต่อบัญชี Google แล้ว แต่ยังไม่ได้เปิดสวิตช์ Google Provider ใน Supabase Dashboard\n\nขั้นตอนเปิดใช้งาน:\n1) สร้าง OAuth Client ID ที่ Google Cloud Console โดยใส่ Redirect URI:\n' +
        `${SUPABASE_URL}/auth/v1/callback\n` +
        '2) เปิดใช้งาน Google ที่ Supabase → Sign In / Providers → Google แล้ววาง Client ID และ Client Secret';

      try {
        await AsyncStorage.setItem(STORAGE_KEY_PENDING_OAUTH_ROLE, safeRole);
        await AsyncStorage.setItem(STORAGE_KEY_OAUTH_FLOW_STARTED_AT, String(Date.now()));
      } catch {}

      // Pre-check whether the selected OAuth Provider is enabled in Supabase Auth
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4500);
        const settingsResp = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
          headers: { apikey: SUPABASE_ANON_KEY },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (settingsResp.ok) {
          const settingsJson = await settingsResp.json().catch(() => null);
          if (settingsJson?.external && settingsJson.external[provider] === false) {
            throw new Error(setupGuide);
          }
        }
      } catch (preCheckErr: any) {
        if (preCheckErr?.message?.includes('Supabase Dashboard')) {
          throw preCheckErr;
        }
      }

      const redirectTo = getOAuthRedirectUrl();
      const providerOptions: {
        redirectTo: string;
        skipBrowserRedirect: boolean;
        scopes?: string;
        queryParams?: Record<string, string>;
      } = {
        redirectTo,
        skipBrowserRedirect: Platform.OS !== 'web',
      };

      if (provider === 'google') {
        providerOptions.queryParams = {
          prompt: 'select_account',
          access_type: 'offline',
        };
      }

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider,
        options: providerOptions,
      });

      if (error) {
        const msg = String(error.message || '');
        if (/provider is not enabled|unsupported provider/i.test(msg)) {
          throw new Error(setupGuide);
        }
        throw new Error(msg || `ไม่สามารถเริ่มต้นการเข้าสู่ระบบด้วยบัญชี ${providerLabel} ได้`);
      }

      if (Platform.OS !== 'web') {
        if (!data?.url) {
          throw new Error(`ไม่ได้รับลิงก์ยืนยันตัวตนจาก ${providerLabel} กรุณาลองใหม่อีกครั้ง`);
        }
        const authResult = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
        if (authResult.type === 'success' && authResult.url) {
          return await completeOAuthCallback(authResult.url);
        }
        return null;
      } else if (data?.url && typeof window !== 'undefined') {
        if (window.location.href !== data.url) {
          window.location.assign(data.url);
        }
      }
      return null;
    },
    [completeOAuthCallback]
  );

  const signInWithGoogle = useCallback(
    async (roleHint?: AppRole): Promise<UserProfile | null> => signInWithOAuthProvider('google', roleHint),
    [signInWithOAuthProvider]
  );

  // Live check of Supabase Auth provider switches (/auth/v1/settings) to power the iOS Guideline 4.8 Smart Gate
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cached = await AsyncStorage.getItem(STORAGE_KEY_OAUTH_SETTINGS_CACHE);
        if (cached && active) {
          const parsed = JSON.parse(cached);
          if (typeof parsed?.apple === 'boolean') setAppleAuthEnabled(parsed.apple);
          if (typeof parsed?.google === 'boolean') setGoogleAuthEnabled(parsed.google);
          if (typeof parsed?.phone === 'boolean') setPhoneOtpEnabled(parsed.phone);
        }
      } catch {}

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4500);
        const resp = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
          headers: { apikey: SUPABASE_ANON_KEY },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (resp.ok && active) {
          const settingsJson = await resp.json().catch(() => null);
          const appleOn = Boolean(settingsJson?.external?.apple);
          const googleOn = settingsJson?.external?.google !== false;
          const phoneOn = Boolean(settingsJson?.external?.phone);
          setAppleAuthEnabled(appleOn);
          setGoogleAuthEnabled(googleOn);
          setPhoneOtpEnabled(phoneOn);
          await AsyncStorage.setItem(
            STORAGE_KEY_OAUTH_SETTINGS_CACHE,
            JSON.stringify({ apple: appleOn, google: googleOn, phone: phoneOn, ts: Date.now() })
          ).catch(() => {});
        }
      } catch {}
    })();
    return () => {
      active = false;
    };
  }, []);

  const signInWithApple = useCallback(
    async (roleHint?: AppRole): Promise<UserProfile | null> => {
      if (isSingleRoleApp && getDefaultRoleForCurrentApp() === 'admin') {
        throw new Error('บัญชีผู้ดูแลระบบกรุณาเข้าสู่ระบบด้วยอีเมลหรือเบอร์โทรศัพท์และรหัสผ่าน');
      }

      const safeRole: AppRole = isSingleRoleApp
        ? getDefaultRoleForCurrentApp() === 'admin'
          ? 'customer'
          : getDefaultRoleForCurrentApp()
        : roleHint === 'merchant' || roleHint === 'rider'
          ? roleHint
          : 'customer';

      const appleSetupGuide =
        'ระบบแอปพร้อมเชื่อมต่อ Apple ID (Face ID / Touch ID) แล้ว แต่ยังไม่ได้เปิดสวิตช์ Apple Provider ใน Supabase Dashboard\n\nขั้นตอนเปิดใช้งาน (2 นาที ไม่ต้องใช้ไฟล์ .p8):\n1) ไปที่ Supabase Dashboard → Authentication → Providers → Apple\n2) เปิดสวิตช์ Enable Sign in with Apple\n3) วางรหัสแอปในช่อง Client IDs:\ncom.dumri.app,com.dumri.rider,com.dumri.merchant';

      try {
        await AsyncStorage.setItem(STORAGE_KEY_PENDING_OAUTH_ROLE, safeRole);
        await AsyncStorage.setItem(STORAGE_KEY_OAUTH_FLOW_STARTED_AT, String(Date.now()));
      } catch {}

      // Verify Apple provider is enabled in Supabase Auth before opening sheet
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4500);
        const settingsResp = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
          headers: { apikey: SUPABASE_ANON_KEY },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (settingsResp.ok) {
          const settingsJson = await settingsResp.json().catch(() => null);
          if (settingsJson?.external && settingsJson.external.apple === false) {
            setAppleAuthEnabled(false);
            throw new Error(appleSetupGuide);
          }
          if (settingsJson?.external?.apple === true) {
            setAppleAuthEnabled(true);
          }
        }
      } catch (preCheckErr: any) {
        if (preCheckErr?.message?.includes('Supabase Dashboard')) {
          throw preCheckErr;
        }
      }

      // 1. Primary on iOS native .ipa build: Native Face ID / Touch ID sheet via expo-apple-authentication
      if (Platform.OS === 'ios') {
        let nativeAppleAvailable = false;
        try {
          nativeAppleAvailable = await AppleAuthentication.isAvailableAsync();
        } catch {
          nativeAppleAvailable = false;
        }

        if (nativeAppleAvailable) {
          try {
            const { rawNonce, hashedNonce } = generateAppleNoncePair();
            const credential = await AppleAuthentication.signInAsync({
              requestedScopes: [
                AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
                AppleAuthentication.AppleAuthenticationScope.EMAIL,
              ],
              nonce: hashedNonce,
            });

            if (!credential.identityToken) {
              throw new Error('ไม่ได้รับโทเคนยืนยันตัวตนจาก Apple ID กรุณาลองใหม่อีกครั้ง');
            }

            // Apple sends fullName ONLY on the user's very first authorization; cache by Apple subject ID
            let appleFullName = formatAppleFullName(credential.fullName);
            const cacheKey = credential.user
              ? `${STORAGE_KEY_APPLE_FULLNAME_PREFIX}${credential.user}`
              : '';
            if (appleFullName && cacheKey) {
              await AsyncStorage.setItem(cacheKey, appleFullName).catch(() => {});
            } else if (!appleFullName && cacheKey) {
              const cachedName = await AsyncStorage.getItem(cacheKey).catch(() => null);
              if (cachedName) appleFullName = cachedName;
            }

            const { data: idTokenData, error: idTokenErr } = await supabase.auth.signInWithIdToken({
              provider: 'apple',
              token: credential.identityToken,
              nonce: rawNonce,
            });

            if (idTokenErr || !idTokenData?.session) {
              const errMsg = String(idTokenErr?.message || '');
              if (/provider is not enabled|unsupported provider/i.test(errMsg)) {
                throw new Error(appleSetupGuide);
              }
              throw new Error(errMsg || 'ไม่สามารถยืนยันตัวตนด้วย Apple ID ได้ กรุณาลองใหม่อีกครั้ง');
            }

            if (appleFullName && !idTokenData.session.user?.user_metadata?.full_name) {
              await supabase.auth
                .updateUser({
                  data: { full_name: appleFullName },
                })
                .catch(() => {});
            }

            return await syncOAuthSession(idTokenData.session, safeRole, appleFullName || null);
          } catch (appleErr: any) {
            // Apple HIG & Review: user canceling Face ID / Apple sheet must return silently without alert
            if (isAppleCancelError(appleErr)) {
              return null;
            }
            // If running inside Expo Go on iOS (host entitlement belongs to host.exp.Exponent), fall through to Web OAuth
            const errStr = String(appleErr?.message || appleErr?.code || '');
            const isExpoGoEntitlementFallback =
              /ERR_REQUEST_UNKNOWN|1000|authorization attempt failed/i.test(errStr) &&
              !errStr.includes('Supabase Dashboard');
            if (!isExpoGoEntitlementFallback) {
              throw appleErr;
            }
          }
        }
      }

      // 2. Fallback (Expo Go on iOS / Web): standard Supabase OAuth session via ASWebAuthenticationSession
      const redirectTo = getOAuthRedirectUrl();
      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'apple',
        options: {
          redirectTo,
          skipBrowserRedirect: Platform.OS !== 'web',
        },
      });

      if (error) {
        const msg = String(error.message || '');
        if (/provider is not enabled|unsupported provider/i.test(msg)) {
          throw new Error(appleSetupGuide);
        }
        throw new Error(msg || 'ไม่สามารถเริ่มต้นการเข้าสู่ระบบด้วย Apple ID ได้');
      }

      if (Platform.OS !== 'web') {
        if (!data?.url) {
          throw new Error('ไม่ได้รับลิงก์ยืนยันตัวตนจาก Apple ID กรุณาลองใหม่อีกครั้ง');
        }
        const authResult = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
        if (authResult.type === 'success' && authResult.url) {
          return await completeOAuthCallback(authResult.url);
        }
        return null;
      } else if (data?.url && typeof window !== 'undefined') {
        if (window.location.href !== data.url) {
          window.location.assign(data.url);
        }
      }
      return null;
    },
    [completeOAuthCallback, syncOAuthSession]
  );

  const requestPhoneOtp = useCallback(
    async (
      phone: string,
      roleHint?: AppRole
    ): Promise<{ e164Phone: string; localPhone: string }> => {
      const formatted = formatThaiPhoneToE164(phone);
      if (!formatted) {
        throw new Error('กรุณากรอกเบอร์โทรศัพท์มือถือไทย 9-10 หลักให้ถูกต้อง เช่น 0812345678');
      }

      const safeRole: AppRole =
        roleHint === 'merchant' || roleHint === 'rider' ? roleHint : 'customer';
      try {
        await AsyncStorage.setItem(STORAGE_KEY_PENDING_OAUTH_ROLE, safeRole);
        await AsyncStorage.setItem(STORAGE_KEY_OAUTH_FLOW_STARTED_AT, String(Date.now()));
      } catch {}

      let phoneProviderEnabled = true;
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 4500);
        const settingsResp = await fetch(`${SUPABASE_URL}/auth/v1/settings`, {
          headers: { apikey: SUPABASE_ANON_KEY },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);
        if (settingsResp.ok) {
          const settingsJson = await settingsResp.json().catch(() => null);
          if (settingsJson?.external && settingsJson.external.phone === false) {
            phoneProviderEnabled = false;
            setPhoneOtpEnabled(false);
          } else if (settingsJson?.external?.phone === true) {
            setPhoneOtpEnabled(true);
          }
        }
      } catch {}

      if (!phoneProviderEnabled) {
        throw new Error(
          'ยังไม่ได้เปิดใช้งาน Phone SMS OTP ใน Supabase Dashboard (Sign In / Providers → Phone) กรุณาผูกผู้ให้บริการ SMS (เช่น Twilio / Vonage / MessageBird) ก่อนใช้งานจริง'
        );
      }

      const { error } = await supabase.auth.signInWithOtp({
        phone: formatted.e164,
        options: {
          shouldCreateUser: true,
          data: { role: safeRole },
        },
      });

      if (error) {
        throw new Error(error.message || 'ไม่สามารถส่งรหัส SMS OTP ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง');
      }

      return {
        e164Phone: formatted.e164,
        localPhone: formatted.local,
      };
    },
    []
  );

  const verifyPhoneOtp = useCallback(
    async (params: {
      phone: string;
      token: string;
      roleHint?: AppRole;
    }): Promise<UserProfile> => {
      const formatted = formatThaiPhoneToE164(params.phone);
      if (!formatted) {
        throw new Error('หมายเลขโทรศัพท์ไม่ถูกต้อง');
      }
      const cleanToken = String(params.token || '').trim().replace(/[^0-9]/g, '');
      if (cleanToken.length !== 6) {
        throw new Error('กรุณากรอกรหัส OTP 6 หลักให้ครบถ้วน');
      }

      const safeRole: AppRole =
        params.roleHint === 'merchant' || params.roleHint === 'rider' ? params.roleHint : 'customer';

      const { data, error } = await supabase.auth.verifyOtp({
        phone: formatted.e164,
        token: cleanToken,
        type: 'sms',
      });

      if (error || !data?.session) {
        throw new Error(error?.message || 'รหัส OTP ไม่ถูกต้องหรือหมดอายุแล้ว กรุณาตรวจสอบและลองใหม่');
      }

      const synced = await syncOAuthSession(data.session, safeRole);
      if (!synced) {
        throw new Error('ยืนยันรหัส OTP สำเร็จ แต่ไม่สามารถเชื่อมต่อข้อมูลบัญชีได้ กรุณาลองใหม่');
      }
      return synced;
    },
    [syncOAuthSession]
  );

  useEffect(() => {
    let isMounted = true;

    const initialize = async () => {
      const isWebOAuthCallback =
        Platform.OS === 'web' &&
        typeof window !== 'undefined' &&
        window.location.pathname.includes('/auth/callback');

      AsyncStorage.removeItem('dumri_demo_role').catch(() => {});

      if (isWebOAuthCallback) {
        supabase.auth.getSession().then(async ({ data: { session: liveSession } }) => {
          if (!isMounted) return;
          setSession(liveSession);
          setUser(liveSession?.user ?? null);
          if (liveSession?.user) {
            try {
              await syncOAuthSession(liveSession);
            } finally {
              if (isMounted) setLoading(false);
            }
          } else {
            setLoading(false);
          }
        });
        return;
      }

      // Strictly derive session & profile from verified Supabase Auth JWT (NEVER trust AsyncStorage role/id!)
      // Preserve persisted session across transient offline/network drops so users stay signed in until explicit logout.
      let liveSession: Session | null = null;
      let cachedProfile: UserProfile | null = null;
      let isTransientNetworkOffline = false;
      try {
        const [{ data: sessData }, cachedRaw] = await Promise.all([
          supabase.auth.getSession(),
          AsyncStorage.getItem('dumri_active_profile').catch(() => null),
        ]);
        if (cachedRaw) {
          try {
            cachedProfile = JSON.parse(cachedRaw) as UserProfile;
          } catch {
            cachedProfile = null;
          }
        }
        liveSession = sessData?.session ?? null;
        if (liveSession?.access_token && !liveSession.access_token.startsWith('token-')) {
          const expSec = getJwtExpSeconds(liveSession.access_token);
          const needsNetworkCheck = !expSec || expSec <= Math.floor(Date.now() / 1000) + 60;
          if (needsNetworkCheck) {
            const { data: uData, error: uErr } = await supabase.auth.getUser(liveSession.access_token);
            if (uErr || !uData?.user) {
              const { data: refData, error: refErr } = await supabase.auth.refreshSession();
              if (refData?.session) {
                liveSession = refData.session;
              } else if (isDefinitiveAuthRejection(uErr) || isDefinitiveAuthRejection(refErr)) {
                liveSession = null;
              } else {
                // Network hiccup / offline startup: keep persisted session instead of kicking user to login
                isTransientNetworkOffline = true;
              }
            }
          }
        } else {
          liveSession = null;
        }
      } catch (initErr) {
        if (isDefinitiveAuthRejection(initErr)) {
          liveSession = null;
        } else if (liveSession) {
          isTransientNetworkOffline = true;
        }
      }

      if (!liveSession?.user || !liveSession.access_token || liveSession.access_token.startsWith('token-')) {
        await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
        if (isMounted) {
          adminAccessResolvedForRef.current = null;
          setSession(null);
          setUser(null);
          setProfile(null);
          setAdminAccess(null);
          setAdminAccessLoading(false);
          setLoading(false);
        }
        return;
      }

      if (!isMounted) return;
      const hasMatchingCachedProfile = Boolean(
        cachedProfile &&
          cachedProfile.auth_uid === liveSession.user.id &&
          cachedProfile.id > 0 &&
          (!isSingleRoleApp || isRoleAllowedInCurrentApp(cachedProfile.role)) &&
          cachedProfile.role !== 'admin'
      );

      if (hasMatchingCachedProfile && cachedProfile) {
        // Hydrate immediately in 0 blocking network RTs and revalidate live DB status/role in background
        setSession(liveSession);
        setUser(liveSession.user);
        setProfile(cachedProfile);
        setLoading(false);
        void fetchProfile(liveSession.user.id);
        return;
      }

      setSession(liveSession);
      setUser(liveSession.user);
      try {
        const isOAuthUser = APP_VARIANT !== 'admin' && isExternalOAuthUser(liveSession.user);
        let verifiedProfile = isOAuthUser
          ? await syncOAuthSession(liveSession)
          : await fetchProfile(liveSession.user.id);

        // If offline startup prevented RPC/DB fetch, restore cached profile matching this exact verified auth_uid
        if (!verifiedProfile && isTransientNetworkOffline) {
          if (cachedProfile && cachedProfile.auth_uid === liveSession.user.id && cachedProfile.id > 0) {
            verifiedProfile = cachedProfile;
            if (isMounted) setProfile(cachedProfile);
          }
        }

        if (!verifiedProfile && isMounted) {
          await AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
          setProfile(null);
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    initialize();

    // Keep onAuthStateChange callback synchronous so Supabase GoTrue releases navigator.locks
    // before any supabase.rpc / supabase.from / Edge Function calls run (prevents Web deadlock!).
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, liveSession) => {
      if (
        !isMounted ||
        switchingOAuthSessionRef.current ||
        credentialAuthInFlightRef.current ||
        oauthCallbackInFlightRef.current
      ) {
        return;
      }
      if (event === 'INITIAL_SESSION') {
        return;
      }
      if (event === 'SIGNED_OUT') {
        adminAccessResolvedForRef.current = null;
        clearAllRegisteredScreenCaches();
        try {
          AdminManagementService.clearResolvedAdminCache();
          MerchantStaffService.clearSessionMemoryCache();
          WithdrawalService.clearMemoryCache();
          AdminAttentionService.clearMemoryCache();
          MerchantProfileService.clearMemoryCache();
          RiderProfileService.clearMemoryCache();
          MenuService.clearMemoryCache();
          AddressService.clearMemoryCache();
          DumriCoinService.clearMemoryCache();
          ComplaintService.clearMemoryCache();
          LaundryService.clearMemoryCache();
          FleetService.clearMemoryCache();
          PlatformSettingsService.clearMemoryCache();
          MerchantPrinterPosService.clearMemoryCache();
          PromotionService.clearMemoryCache();
          HomePreloadService.clearMemoryCache();
          DemoStore.clearMemoryCache();
          RiderCreditWalletService.clearMemoryCache();
          MerchantHoursService.clearMemoryCache();
          MerchantScheduleService.clearMemoryCache();
          clearOrderSummaryCache();
        } catch {}
        setSession(null);
        setUser(null);
        setProfile(null);
        setAdminAccess(null);
        setAdminAccessLoading(false);
        setLoading(false);
        setTimeout(() => {
          AsyncStorage.removeItem('dumri_active_profile').catch(() => {});
          AsyncStorage.removeItem(STORAGE_KEY_PENDING_OAUTH_ROLE).catch(() => {});
        }, 0);
        return;
      }
      if (liveSession?.user) {
        setSession(liveSession);
        setUser(liveSession.user);
        const isOAuthUser = APP_VARIANT !== 'admin' && isExternalOAuthUser(liveSession.user);
        setTimeout(() => {
          if (
            !isMounted ||
            switchingOAuthSessionRef.current ||
            credentialAuthInFlightRef.current ||
            oauthCallbackInFlightRef.current
          ) {
            return;
          }
          void (async () => {
            try {
              if (isOAuthUser && (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED')) {
                await syncOAuthSession(liveSession);
              } else {
                await fetchProfile(liveSession.user.id);
              }
            } catch (err) {
              console.warn('onAuthStateChange deferred sync warning:', err);
            } finally {
              if (isMounted) setLoading(false);
            }
          })();
        }, 0);
      }
    });

    // Listen for Native Deep Link OAuth callback (strictly scoped to current app's custom scheme)
    let linkingSub: { remove: () => void } | null = null;
    if (Platform.OS !== 'web') {
      linkingSub = Linking.addEventListener('url', ({ url }) => {
        if (!url) return;
        if (
          isSingleRoleApp &&
          url.startsWith('dumri') &&
          !url.startsWith(`${APP_VARIANT_META.scheme}://`)
        ) {
          return;
        }
        if (url.includes('auth/callback') || url.includes('code=') || url.includes('access_token=')) {
          completeOAuthCallback(url).catch((err) => {
            console.warn('Native OAuth callback error:', err);
          });
        }
      });
    }

    return () => {
      isMounted = false;
      subscription.unsubscribe();
      linkingSub?.remove();
    };
  }, [completeOAuthCallback, syncOAuthSession, fetchProfile]);

  useEffect(() => {
    let active = true;
    const syncAdmin = async (forceResolve: boolean = false) => {
      if (profile?.role === 'admin') {
        if (!forceResolve && adminAccessResolvedForRef.current === profile.id) {
          if (active) setAdminAccessLoading(false);
          return;
        }
        if (adminAccessResolvedForRef.current !== profile.id) {
          setAdminAccessLoading(true);
        }
        try {
          const resolved = await AdminManagementService.resolveAdminByUserProfile(profile);
          if (!active) return;
          adminAccessResolvedForRef.current = resolved?.user_id ?? null;
          setAdminAccess(resolved);
          if (
            resolved &&
            (resolved.full_name !== profile.full_name ||
              resolved.phone !== profile.phone ||
              (resolved.email || '') !== (profile.email || '') ||
              resolved.account_status !== profile.status)
          ) {
            setProfile((prev) =>
              prev && prev.id === resolved.user_id
                ? {
                    ...prev,
                    full_name: resolved.full_name,
                    phone: resolved.phone,
                    email: resolved.email,
                    status: resolved.account_status,
                  }
                : prev
            );
          }
        } finally {
          if (active) setAdminAccessLoading(false);
        }
      } else {
        adminAccessResolvedForRef.current = null;
        if (active) {
          setAdminAccess(null);
          setAdminAccessLoading(false);
        }
      }
    };
    syncAdmin(false);
    const unsubAdmins = AdminManagementService.subscribe(() => {
      syncAdmin(true);
    });
    return () => {
      active = false;
      unsubAdmins();
    };
  }, [profile?.id, profile?.role]);

  useEffect(() => {
    if (profile?.id) {
      registerForPushNotificationsAsync();
      // Merchant, Rider, and Customer layouts manage their own dedicated realtime notification listeners
      // with order-alert sounds & banners; skip duplicate no-op subscription here so alerts are never swallowed.
      if (APP_VARIANT === 'merchant' || APP_VARIANT === 'rider' || APP_VARIANT === 'customer') {
        return;
      }
      const unsubscribe = subscribeToUserNotifications(profile.id, undefined, {
        skipLocalNotification: false,
      });
      return () => {
        unsubscribe();
      };
    }
  }, [profile?.id]);

  const updateProfile = async (updates: Partial<UserProfile>): Promise<UserProfile | null> => {
    if (!profile) {
      throw new Error('ไม่พบข้อมูลบัญชีผู้ใช้งาน กรุณาเข้าสู่ระบบใหม่อีกครั้ง');
    }

    // Strict allowlist: never allow client code to mutate role, status, id, or auth_uid
    const safeUpdates: Record<string, string | null> = {};
    if (typeof updates.full_name === 'string') {
      const cleanName = updates.full_name.trim().slice(0, 120);
      if (!cleanName) {
        throw new Error('กรุณาระบุชื่อ-นามสกุล');
      }
      safeUpdates.full_name = cleanName;
    }

    if (typeof updates.email === 'string') {
      const cleanEmail = updates.email.trim().toLowerCase().slice(0, 120);
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('รูปแบบอีเมลไม่ถูกต้อง');
      }
      safeUpdates.email = cleanEmail || null;
    }

    if (typeof updates.phone === 'string') {
      const cleanPhone = normalizeProfilePhone(updates.phone);
      if (!cleanPhone) {
        throw new Error('กรุณาระบุเบอร์โทรศัพท์ให้ครบถ้วน (9-10 หลัก)');
      }
      if (!isValidThaiProfilePhone(cleanPhone)) {
        throw new Error('กรุณาระบุเบอร์โทรศัพท์ไทยให้ถูกต้อง (9-10 หลัก เช่น 0812345678)');
      }
      const currentNormPhone = normalizeProfilePhone(profile.phone || '');
      if (cleanPhone !== currentNormPhone) {
        if (currentNormPhone) {
          const { data: currPhoneStatus } = await supabase.rpc('fn_check_phone_status', {
            p_phone: currentNormPhone,
          });
          if (
            currPhoneStatus &&
            (Boolean((currPhoneStatus as any).is_banned) ||
              Boolean((currPhoneStatus as any).cash_restricted))
          ) {
            throw new Error(
              'ไม่สามารถเปลี่ยนเบอร์โทรศัพท์ได้เนื่องจากบัญชีอยู่ภายใต้เงื่อนไขระงับหรือบังคับชำระพร้อมเพย์ QR กรุณาติดต่อฝ่ายสนับสนุน'
            );
          }
        }
        const { data: targetPhoneStatus } = await supabase
          .from('banned_phones')
          .select('normalized_phone, is_banned, cash_restricted')
          .eq('normalized_phone', cleanPhone)
          .maybeSingle();
        if (
          targetPhoneStatus &&
          (Boolean(targetPhoneStatus.is_banned) || Boolean(targetPhoneStatus.cash_restricted))
        ) {
          throw new Error('เบอร์โทรศัพท์นี้ถูกระงับหรืออยู่ภายใต้เงื่อนไขจำกัดในระบบ DUMRI กรุณาติดต่อฝ่ายสนับสนุน');
        }
      }
      safeUpdates.phone = cleanPhone;
    }

    if (typeof updates.avatar_url === 'string') {
      safeUpdates.avatar_url = updates.avatar_url.trim();
    }

    let persistedFields: Partial<UserProfile> = safeUpdates as Partial<UserProfile>;
    if (profile.id > 0 && Object.keys(safeUpdates).length > 0) {
      const { data: dbUpdated, error: dbErr } = await supabase
        .from('users')
        .update(safeUpdates)
        .eq('id', profile.id)
        .select(SAFE_USER_COLUMNS)
        .maybeSingle();

      if (dbErr) {
        if (dbErr.code === '23505') {
          const msg = String(dbErr.message || '').toLowerCase();
          if (msg.includes('email')) {
            throw new Error('อีเมลนี้ถูกใช้งานในบัญชีประเภทนี้อยู่แล้ว กรุณาใช้อีเมลอื่น');
          }
          throw new Error('เบอร์โทรศัพท์นี้ถูกใช้งานในบัญชีประเภทนี้อยู่แล้ว กรุณาใช้เบอร์อื่น');
        }
        throw new Error(dbErr.message || 'ไม่สามารถบันทึกข้อมูลลงฐานข้อมูลได้');
      }

      if (dbUpdated) {
        persistedFields = {
          phone: String(dbUpdated.phone || ''),
          full_name: String(dbUpdated.full_name || ''),
          email: String(dbUpdated.email || ''),
          avatar_url: String(dbUpdated.avatar_url || ''),
        };
      }
    }

    const updated: UserProfile = {
      ...profile,
      ...persistedFields,
    };
    setProfile(updated);
    await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(updated)).catch(() => {});

    if (typeof window !== 'undefined' && window.dispatchEvent) {
      try {
        window.dispatchEvent(new CustomEvent('dumri_profile_updated', { detail: updated }));
      } catch {}
    }
    return updated;
  };

  const signOut = async () => {
    const PRESERVED_LOGOUT_STORAGE_KEYS = new Set<string>([
      'dumri_app_language',
      'dumri_system_feature_flags_v1',
      'dumri_operational_zones_cache_v1',
    ]);
    try {
      const keysToClear = [
        'dumri_active_profile',
        'dumri_demo_role',
        STORAGE_KEY_PENDING_OAUTH_ROLE,
        'dumri_pending_merchants_prod_v1',
        'dumri_merchant_contract',
        'dumri_rider_contract',
        'dumri_rejected_applications',
        'dumri_registered_users_v1',
      ];
      if (profile?.id) {
        keysToClear.push(
          `dumri_merchant_profile_${profile.id}`,
          `dumri_merchant_user_${profile.id}`,
          `dumri_rider_profile_${profile.id}`,
          `dumri_rider_user_${profile.id}`
        );
      }
      let dynamicDumriKeys: string[] = [];
      try {
        const allKeys = await AsyncStorage.getAllKeys();
        dynamicDumriKeys = (allKeys || []).filter(
          (k) => k.startsWith('dumri_') && !PRESERVED_LOGOUT_STORAGE_KEYS.has(k)
        );
      } catch {}
      const mergedKeysToClear = Array.from(new Set([...keysToClear, ...dynamicDumriKeys]));
      await AsyncStorage.multiRemove(mergedKeysToClear).catch(() => {});
      await unregisterDevicePushToken().catch(() => {});
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('SignOut error:', err);
    } finally {
      AdminManagementService.clearResolvedAdminCache();
      MerchantStaffService.clearSessionMemoryCache();
      WithdrawalService.clearMemoryCache();
      AdminAttentionService.clearMemoryCache();
      try {
        MerchantProfileService.clearMemoryCache();
        RiderProfileService.clearMemoryCache();
        MenuService.clearMemoryCache();
        AddressService.clearMemoryCache();
        DumriCoinService.clearMemoryCache();
        ComplaintService.clearMemoryCache();
        LaundryService.clearMemoryCache();
        FleetService.clearMemoryCache();
        PlatformSettingsService.clearMemoryCache();
        MerchantPrinterPosService.clearMemoryCache();
        PromotionService.clearMemoryCache();
        HomePreloadService.clearMemoryCache();
        DemoStore.clearMemoryCache();
        RiderCreditWalletService.clearMemoryCache();
        MerchantHoursService.clearMemoryCache();
        MerchantScheduleService.clearMemoryCache();
        clearOrderSummaryCache();
        clearAllRegisteredScreenCaches();
      } catch {}
      adminAccessResolvedForRef.current = null;
      setSession(null);
      setUser(null);
      setProfile(null);
      setAdminAccess(null);
      setAdminAccessLoading(false);
    }
  };

  useEffect(() => {
    const uid = profile?.id;
    const role = profile?.role;
    if (!session?.access_token || !uid || (role !== 'customer' && role !== 'rider' && role !== 'merchant')) {
      return;
    }
    void AppUsageService.recordAppUsagePing(uid, role);
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void AppUsageService.recordAppUsagePing(uid, role);
      }
    });
    return () => {
      sub.remove();
    };
  }, [session?.access_token, profile?.id, profile?.role]);

  const socialVisibility = useMemo(
    () =>
      evaluateSocialAuthVisibility({
        platformOs: Platform.OS,
        appleEnabled: appleAuthEnabled,
        googleEnabled: googleAuthEnabled,
      }),
    [appleAuthEnabled, googleAuthEnabled]
  );

  const value = useMemo(
    () => ({
      session,
      user,
      profile,
      adminAccess,
      adminAccessLoading,
      loading,
      refreshProfile: () => fetchProfile(),
      refreshAdminAccess,
      signOut,
      signInWithCredentials,
      signInWithGoogle,
      signInWithApple,
      signInWithOAuthProvider,
      appleAuthEnabled,
      phoneOtpEnabled,
      canShowAppleAuth: socialVisibility.canShowAppleAuth,
      canShowGoogleAuth: socialVisibility.canShowGoogleAuth,
      canShowPhoneOtp: phoneOtpEnabled && !(isSingleRoleApp && getDefaultRoleForCurrentApp() === 'admin'),
      requestPhoneOtp,
      verifyPhoneOtp,
      completeOAuthCallback,
      registerCustomUser,
      resetPassword,
      updateProfile,
    }),
    [
      session,
      user,
      profile,
      adminAccess,
      adminAccessLoading,
      loading,
      fetchProfile,
      signInWithGoogle,
      signInWithApple,
      signInWithOAuthProvider,
      appleAuthEnabled,
      phoneOtpEnabled,
      socialVisibility.canShowAppleAuth,
      socialVisibility.canShowGoogleAuth,
      requestPhoneOtp,
      verifyPhoneOtp,
      completeOAuthCallback,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
