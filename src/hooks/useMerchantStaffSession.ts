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

  const [session, setSession] = useState<MerchantActiveSession>(() =>
    createLockedStaffSession(ownerMerchantId, 'กำลังตรวจสอบสิทธิ์...', null, '')
  );
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    if (!ownerMerchantId) {
      setSession(createLockedStaffSession(0, 'กรุณาเข้าสู่ระบบร้านค้า', null, ''));
      setLoaded(true);
      return;
    }
    try {
      // Resolve real shop_name from merchant_profiles (never substitute owner's personal full_name!)
      let realShopName = 'ร้านค้า DUMRI';
      try {
        const { data: mp } = await supabase
          .from('merchant_profiles')
          .select('shop_name')
          .eq('user_id', ownerMerchantId)
          .maybeSingle();
        if (mp?.shop_name && String(mp.shop_name).trim()) {
          realShopName = String(mp.shop_name).trim();
        }
      } catch {}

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
    refresh();
    if (!ownerMerchantId) return;
    const unsub = MerchantStaffService.subscribeSession((next) => {
      if (next.ownerMerchantId === ownerMerchantId) {
        setSession(next);
      }
    });
    return unsub;
  }, [ownerMerchantId, refresh]);

  const can = useCallback(
    (perm: MerchantPermissionKey) => loaded && hasMerchantPermission(session, perm),
    [loaded, session]
  );

  return {
    session,
    loaded,
    isOwner: loaded && session.mode === 'owner',
    isStaff: session.mode === 'staff',
    can,
    refresh,
  };
}
