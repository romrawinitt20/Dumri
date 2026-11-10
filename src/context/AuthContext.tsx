import React, { createContext, useContext, useEffect, useState, useMemo } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../lib/supabase';
import type { UserProfile, AppRole } from '../types/database.types';
import {
  registerForPushNotificationsAsync,
  subscribeToUserNotifications,
} from '../services/notificationService';

export const TEST_PASSWORD = 'Dumri#Test2026xQ';

export const DEMO_PROFILES: Record<AppRole, UserProfile> = {
  customer: {
    id: 7,
    auth_uid: 'test-customer-uid',
    phone: '0812345678',
    full_name: 'สมชาย รักดี (ลูกค้า)',
    email: 'test.customer@dumri.app',
    role: 'customer',
    status: 'active',
    avatar_url: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?q=80&w=200',
    created_at: new Date().toISOString(),
  },
  merchant: {
    id: 2,
    auth_uid: 'test-merchant-uid',
    phone: '0898765432',
    full_name: 'Khao Man Gai Midnight',
    email: 'test.merchant@dumri.app',
    role: 'merchant',
    status: 'active',
    avatar_url: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=200',
    created_at: new Date().toISOString(),
  },
  rider: {
    id: 3,
    auth_uid: 'test-rider-uid',
    phone: '0855555555',
    full_name: 'กิตติพงษ์ ว่องไว (ไรเดอร์)',
    email: 'test.rider@dumri.app',
    role: 'rider',
    status: 'active',
    avatar_url: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?q=80&w=200',
    created_at: new Date().toISOString(),
  },
  admin: {
    id: 1,
    auth_uid: 'test-admin-uid',
    phone: '0800000000',
    full_name: 'ผู้ดูแลระบบ ดำริ (Admin)',
    email: 'test.admin@dumri.app',
    role: 'admin',
    status: 'active',
    avatar_url: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?q=80&w=200',
    created_at: new Date().toISOString(),
  },
};

type AuthContextType = {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
  loginAsDemo: (role: AppRole) => Promise<void>;
  signInWithCredentials: (data: {
    identifier: string;
    password: string;
    roleHint?: AppRole;
  }) => Promise<UserProfile>;
  registerCustomUser: (data: {
    fullName: string;
    phone: string;
    role: AppRole;
    email?: string;
    shopName?: string;
  }) => Promise<UserProfile>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchProfile = async () => {
    try {
      const { data, error } = await supabase.rpc('fn_my_profile');
      if (error) {
        console.warn('Profile fetch warning:', error.message);
        return;
      }
      if (data && Array.isArray(data) && data.length > 0) {
        setProfile(data[0] as UserProfile);
      }
    } catch (err) {
      console.error('Error fetching profile:', err);
    }
  };

  const loginAsDemo = async (role: AppRole) => {
    const demoProfile = DEMO_PROFILES[role];
    const mockUser = {
      id: demoProfile.auth_uid || 'demo-uid',
      app_metadata: { role },
      user_metadata: { role, full_name: demoProfile.full_name },
      aud: 'authenticated',
      created_at: new Date().toISOString(),
      phone: demoProfile.phone,
    } as unknown as User;

    const mockSession = {
      access_token: 'demo-token-' + role,
      refresh_token: 'demo-refresh-' + role,
      expires_in: 86400,
      token_type: 'bearer',
      user: mockUser,
    } as unknown as Session;

    try {
      await AsyncStorage.setItem('dumri_demo_role', role);
    } catch (e) {
      console.warn('Failed to save demo role:', e);
    }

    setProfile(demoProfile);
    setUser(mockUser);
    setSession(mockSession);
    setLoading(false);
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

    if (cleanPass !== TEST_PASSWORD) {
      throw new Error(`รหัสผ่านไม่ถูกต้อง (รหัสผ่านสำหรับทดสอบคือ: ${TEST_PASSWORD})`);
    }

    const idLower = cleanId.toLowerCase();
    const phoneDigits = cleanId.replace(/[^0-9]/g, '');

    // 1. Check against predefined test accounts from user specification
    let targetProfile: UserProfile | null = null;
    let targetRole: AppRole = 'customer';

    if (idLower === 'test.customer@dumri.app' || phoneDigits === '0812345678') {
      targetProfile = DEMO_PROFILES.customer;
      targetRole = 'customer';
    } else if (idLower === 'test.merchant@dumri.app' || phoneDigits === '0898765432') {
      targetProfile = DEMO_PROFILES.merchant;
      targetRole = 'merchant';
    } else if (idLower === 'test.rider@dumri.app' || phoneDigits === '0855555555') {
      targetProfile = DEMO_PROFILES.rider;
      targetRole = 'rider';
    } else if (idLower === 'test.admin@dumri.app' || phoneDigits === '0800000000') {
      targetProfile = DEMO_PROFILES.admin;
      targetRole = 'admin';
    }

    // 2. Check if matches saved custom user in AsyncStorage
    if (!targetProfile) {
      try {
        const savedCustomProfile = await AsyncStorage.getItem('dumri_active_profile');
        if (savedCustomProfile) {
          const p = JSON.parse(savedCustomProfile) as UserProfile;
          if (
            (p.email && p.email.toLowerCase() === idLower) ||
            (p.phone && p.phone === phoneDigits)
          ) {
            targetProfile = p;
            targetRole = p.role;
          }
        }
      } catch {}
    }

    // 3. Fallback based on roleHint
    if (!targetProfile && data.roleHint) {
      targetProfile = DEMO_PROFILES[data.roleHint];
      targetRole = data.roleHint;
    }

    if (!targetProfile) {
      throw new Error('ไม่พบบัญชีผู้ใช้นี้ กรุณาตรวจสอบอีเมลหรือเบอร์โทรศัพท์ หรือลงทะเบียนสมัครสมาชิก');
    }

    const mockUser = {
      id: targetProfile.auth_uid || `uid-${targetRole}`,
      app_metadata: { role: targetRole },
      user_metadata: { role: targetRole, full_name: targetProfile.full_name },
      aud: 'authenticated',
      created_at: new Date().toISOString(),
      phone: targetProfile.phone,
    } as unknown as User;

    const mockSession = {
      access_token: 'token-' + targetProfile.id,
      refresh_token: 'refresh-' + targetProfile.id,
      expires_in: 86400,
      token_type: 'bearer',
      user: mockUser,
    } as unknown as Session;

    try {
      await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(targetProfile));
      await AsyncStorage.setItem('dumri_demo_role', targetRole);
    } catch {}

    setProfile(targetProfile);
    setUser(mockUser);
    setSession(mockSession);
    setLoading(false);

    return targetProfile;
  };

  const registerCustomUser = async (data: {
    fullName: string;
    phone: string;
    role: AppRole;
    email?: string;
    shopName?: string;
  }): Promise<UserProfile> => {
    const id = Date.now() % 100000;
    const newProfile: UserProfile = {
      id,
      auth_uid: `custom_${id}`,
      phone: data.phone,
      full_name: data.fullName,
      email: data.email || `${data.phone}@dumri.app`,
      role: data.role,
      status: 'active',
      avatar_url:
        data.role === 'merchant'
          ? 'https://images.unsplash.com/photo-1555396273-367ea4eb4db5?q=80&w=200'
          : data.role === 'rider'
          ? 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=200'
          : 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?q=80&w=200',
      created_at: new Date().toISOString(),
    };

    const mockUser = {
      id: newProfile.auth_uid || 'custom-uid',
      app_metadata: { role: data.role },
      user_metadata: { role: data.role, full_name: newProfile.full_name },
      aud: 'authenticated',
      created_at: new Date().toISOString(),
      phone: newProfile.phone,
    } as unknown as User;

    const mockSession = {
      access_token: 'custom-token-' + id,
      refresh_token: 'custom-refresh-' + id,
      expires_in: 86400,
      token_type: 'bearer',
      user: mockUser,
    } as unknown as Session;

    // Try Supabase in background if real session exists
    try {
      await supabase.rpc('fn_register_profile', {
        p_full_name: data.fullName.trim(),
        p_phone: data.phone,
        p_role: data.role,
        p_email: data.email?.trim() || undefined,
      });
    } catch {}

    try {
      await AsyncStorage.setItem('dumri_active_profile', JSON.stringify(newProfile));
      await AsyncStorage.removeItem('dumri_demo_role');
    } catch (e) {
      console.warn('Failed to save custom profile:', e);
    }

    setProfile(newProfile);
    setUser(mockUser);
    setSession(mockSession);
    setLoading(false);

    return newProfile;
  };

  useEffect(() => {
    let isMounted = true;

    const initialize = async () => {
      // 0. Check if custom registered profile was previously saved
      try {
        const savedCustomProfile = await AsyncStorage.getItem('dumri_active_profile');
        if (savedCustomProfile) {
          const p = JSON.parse(savedCustomProfile) as UserProfile;
          const u = {
            id: p.auth_uid || 'custom-uid',
            app_metadata: { role: p.role },
            user_metadata: { role: p.role, full_name: p.full_name },
            aud: 'authenticated',
            created_at: p.created_at,
            phone: p.phone,
          } as unknown as User;
          const s = {
            access_token: 'custom-token-' + p.id,
            refresh_token: 'custom-refresh-' + p.id,
            expires_in: 86400,
            token_type: 'bearer',
            user: u,
          } as unknown as Session;

          if (isMounted) {
            setProfile(p);
            setUser(u);
            setSession(s);
            setLoading(false);
          }
          return;
        }
      } catch (err) {
        console.warn('Error reading saved custom profile:', err);
      }

      // 1. Check if demo role was previously saved
      try {
        const savedDemoRole = await AsyncStorage.getItem('dumri_demo_role');
        if (savedDemoRole && DEMO_PROFILES[savedDemoRole as AppRole]) {
          const role = savedDemoRole as AppRole;
          const p = DEMO_PROFILES[role];
          const u = {
            id: p.auth_uid || 'demo-uid',
            app_metadata: { role },
            user_metadata: { role, full_name: p.full_name },
            aud: 'authenticated',
            created_at: new Date().toISOString(),
            phone: p.phone,
          } as unknown as User;
          const s = {
            access_token: 'demo-token-' + role,
            refresh_token: 'demo-refresh-' + role,
            expires_in: 86400,
            token_type: 'bearer',
            user: u,
          } as unknown as Session;

          if (isMounted) {
            setProfile(p);
            setUser(u);
            setSession(s);
            setLoading(false);
          }
          return;
        }
      } catch (err) {
        console.warn('Error reading saved demo role:', err);
      }

      // 2. Real Supabase auth check
      supabase.auth.getSession().then(({ data: { session } }) => {
        if (!isMounted) return;
        setSession(session);
        setUser(session?.user ?? null);
        if (session?.user) {
          fetchProfile().finally(() => {
            if (isMounted) setLoading(false);
          });
        } else {
          setLoading(false);
        }
      });
    };

    initialize();

    // Listen for auth state changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (!isMounted) return;
      if (session) {
        setSession(session);
        setUser(session.user ?? null);
        await fetchProfile();
        setLoading(false);
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (profile?.id) {
      registerForPushNotificationsAsync();
      const unsubscribe = subscribeToUserNotifications(profile.id);
      return () => {
        unsubscribe();
      };
    }
  }, [profile?.id]);

  const signOut = async () => {
    try {
      await AsyncStorage.removeItem('dumri_active_profile');
      await AsyncStorage.removeItem('dumri_demo_role');
      await supabase.auth.signOut();
    } catch (err) {
      console.warn('SignOut error:', err);
    } finally {
      setSession(null);
      setUser(null);
      setProfile(null);
    }
  };

  const value = useMemo(
    () => ({
      session,
      user,
      profile,
      loading,
      refreshProfile: fetchProfile,
      signOut,
      loginAsDemo,
      signInWithCredentials,
      registerCustomUser,
    }),
    [session, user, profile, loading]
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
