import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import { MerchantStaffService } from '../services/merchantStaffService';
import {
  createLockedStaffSession,
  hasMerchantPermission,
  type MerchantActiveSession,
  type MerchantPermissionKey,
} from '../utils/merchantStaffRbac';

export function useMerchantStaffSession() {
  const { profile } = useAuth();
  const ownerMerchantId = Number(profile?.id || 0);
  const ownerName = profile?.full_name || 'เจ้าของร้าน';

  const [session, setSession] = useState<MerchantActiveSession>(() => {
    const cached = MerchantStaffService.getCachedActiveSessionSync(ownerMerchantId);
    if (cached && cached.ownerMerchantId === ownerMerchantId) return cached;
    return createLockedStaffSession(ownerMerchantId, 'กำลังตรวจสอบสิทธิ์...', null, '');
  });
  const [loaded, setLoaded] = useState<boolean>(() => {
    const cached = MerchantStaffService.getCachedActiveSessionSync(ownerMerchantId);
    return Boolean(cached && cached.ownerMerchantId === ownerMerchantId);
  });

  const refresh = useCallback(async () => {
    if (!ownerMerchantId) {
      MerchantStaffService.clearSessionMemoryCache();
      setSession(createLockedStaffSession(0, 'กรุณาเข้าสู่ระบบร้านค้า', null, ''));
      setLoaded(true);
      return;
    }
    try {
      // Resolve real shop_name from memory cache or merchant_profiles (never substitute owner's personal full_name!)
      let realShopName = MerchantStaffService.getCachedShopNameSync(ownerMerchantId) || 'ร้านค้า DUMRI';
      if (!MerchantStaffService.getCachedShopNameSync(ownerMerchantId)) {
        try {
          const { data: mp } = await supabase
            .from('merchant_profiles')
            .select('shop_name')
            .eq('user_id', ownerMerchantId)
            .maybeSingle();
          if (mp?.shop_name && String(mp.shop_name).trim()) {
            realShopName = String(mp.shop_name).trim();
            MerchantStaffService.setCachedShopNameSync(ownerMerchantId, realShopName);
          }
        } catch {}
      }

      const s = await MerchantStaffService.getActiveSession(
        ownerMerchantId,
        ownerName,
        realShopName
      );
      setSession(s);
    } catch {
      setSession(createLockedStaffSession(ownerMerchantId, 'ไม่สามารถตรวจสอบสิทธิ์ได้', null, ''));
    } finally {
      setLoaded(true);
    }
  }, [ownerMerchantId, ownerName]);

  useEffect(() => {
    const cached = MerchantStaffService.getCachedActiveSessionSync(ownerMerchantId);
    if (cached && cached.ownerMerchantId === ownerMerchantId) {
      setSession(cached);
      setLoaded(true);
    } else if (ownerMerchantId > 0) {
      setSession(createLockedStaffSession(ownerMerchantId, 'กำลังตรวจสอบสิทธิ์...', null, ''));
      setLoaded(false);
    }
    void refresh();
    if (!ownerMerchantId) return;
    const unsub = MerchantStaffService.subscribeSession((next) => {
      if (next.ownerMerchantId === ownerMerchantId) {
        setSession(next);
        setLoaded(true);
      }
    });
    return unsub;
  }, [ownerMerchantId, refresh]);

  const isCurrentMerchantLoaded =
    loaded && (ownerMerchantId <= 0 || session.ownerMerchantId === ownerMerchantId);

  const can = useCallback(
    (perm: MerchantPermissionKey) =>
      isCurrentMerchantLoaded && hasMerchantPermission(session, perm),
    [isCurrentMerchantLoaded, session]
  );

  return {
    session,
    loaded: isCurrentMerchantLoaded,
    isOwner: isCurrentMerchantLoaded && session.mode === 'owner',
    isStaff: isCurrentMerchantLoaded && session.mode === 'staff',
    can,
    refresh,
  };
}
