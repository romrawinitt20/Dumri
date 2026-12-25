import AsyncStorage from '@react-native-async-storage/async-storage';

export const STORAGE_KEY_DISQUALIFIED_APPS = 'dumri_disqualified_applications';
export const STORAGE_KEY_REJECTED_APPS = 'dumri_rejected_applications';
export const STORAGE_KEY_PENDING_MERCHANTS = 'dumri_pending_merchants';
export const STORAGE_KEY_PENDING_RIDERS = 'dumri_pending_riders';

function extractRecordUidKey(record: any): string {
  const uid = record?.user_id ?? record?.id;
  if (uid === undefined || uid === null) return '';
  const trimmed = String(uid).trim();
  return trimmed;
}

export function isDisqualificationReason(reason?: string | null): boolean {
  const text = String(reason || '');
  return (
    text.includes('ไม่ผ่านคุณสมบัติ') ||
    text.includes('ตัดสิทธิ์') ||
    text.includes('disqualified')
  );
}

/**
 * Load sets of disqualified user IDs (from disqualified archive and permanently-rejected entries)
 * and purge any stale/ghost applications out of pending registration lists.
 */
export async function getDisqualifiedIdSet(role?: 'merchant' | 'rider'): Promise<Set<string>> {
  const blockedIds = new Set<string>();
  try {
    const [rawDisq, rawRej] = await Promise.all([
      AsyncStorage.getItem(STORAGE_KEY_DISQUALIFIED_APPS),
      AsyncStorage.getItem(STORAGE_KEY_REJECTED_APPS),
    ]);

    if (rawDisq) {
      const disqList = JSON.parse(rawDisq);
      if (Array.isArray(disqList)) {
        for (const item of disqList) {
          if (role && item?.role && item.role !== role) continue;
          const uidKey = extractRecordUidKey(item);
          if (uidKey) blockedIds.add(uidKey);
        }
      }
    }

    if (rawRej) {
      const rejList = JSON.parse(rawRej);
      let rejNeedsSync = false;
      if (Array.isArray(rejList)) {
        const newlyDisqualified: any[] = [];
        for (const item of rejList) {
          if (role && item?.role && item.role !== role) continue;
          if (
            item?.status === 'disqualified' ||
            isDisqualificationReason(item?.rejection_reason || item?.reason)
          ) {
            const uidKey = extractRecordUidKey(item);
            if (uidKey) {
              blockedIds.add(uidKey);
              newlyDisqualified.push({
                user_id: item.user_id ?? item.id,
                role: item.role,
                status: 'disqualified',
                reason: item.rejection_reason || item.reason || 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด',
                disqualified_at: item.rejected_at || new Date().toISOString(),
              });
            }
          }
        }
        if (newlyDisqualified.length > 0) {
          try {
            const currentDisq = rawDisq ? JSON.parse(rawDisq) : [];
            const disqArr = Array.isArray(currentDisq) ? [...currentDisq] : [];
            for (const item of newlyDisqualified) {
              if (!disqArr.some((d: any) => extractRecordUidKey(d) === extractRecordUidKey(item))) {
                disqArr.unshift(item);
                rejNeedsSync = true;
              }
            }
            if (rejNeedsSync) {
              await AsyncStorage.setItem(STORAGE_KEY_DISQUALIFIED_APPS, JSON.stringify(disqArr));
            }
          } catch {}
        }
      }
    }
  } catch {}
  return blockedIds;
}

export async function filterOutDisqualifiedPending<T = any>(
  items: T[],
  role?: 'merchant' | 'rider'
): Promise<T[]> {
  if (!Array.isArray(items) || items.length === 0) return [];
  const blockedIds = await getDisqualifiedIdSet(role);

  return items.filter((item: any) => {
    if (!item || typeof item !== 'object') return false;
    if (item.status === 'disqualified') return false;
    // Live Supabase records with explicit status='pending' and unverified flag are authoritative over stale local device cache
    if (item.status === 'pending' && item.is_verified === false) {
      return true;
    }
    if (isDisqualificationReason(item.rejection_reason || item.reason)) {
      return false;
    }
    const uidKey = extractRecordUidKey(item);
    if (uidKey && blockedIds.has(uidKey)) {
      return false;
    }
    return true;
  });
}

/**
 * Permanently purge a user application from all pending & rejected queues and add to disqualified archive
 * so it disappears completely ("ยกเลิกแล้วหายไปเลยทันที")
 */
export async function purgeDisqualifiedUser(
  userId: number | string,
  role: 'merchant' | 'rider',
  reason?: string
): Promise<void> {
  const uidStr = String(userId).trim();
  const cleanReason = reason?.trim() || 'ไม่ผ่านคุณสมบัติตามเกณฑ์ที่ระบบกำหนด (ตัดสิทธิ์ถาวร)';
  const nowIso = new Date().toISOString();

  // 1. Remove from pending list
  try {
    const key = role === 'merchant' ? STORAGE_KEY_PENDING_MERCHANTS : STORAGE_KEY_PENDING_RIDERS;
    const raw = await AsyncStorage.getItem(key);
    if (raw) {
      const list = JSON.parse(raw);
      if (Array.isArray(list)) {
        const filtered = list.filter((item: any) => extractRecordUidKey(item) !== uidStr);
        await AsyncStorage.setItem(key, JSON.stringify(filtered));
      }
    }
  } catch {}

  // 2. Remove from rejected applications list
  try {
    const rawRej = await AsyncStorage.getItem(STORAGE_KEY_REJECTED_APPS);
    if (rawRej) {
      const rejList = JSON.parse(rawRej);
      if (Array.isArray(rejList)) {
        const filtered = rejList.filter((item: any) => extractRecordUidKey(item) !== uidStr);
        await AsyncStorage.setItem(STORAGE_KEY_REJECTED_APPS, JSON.stringify(filtered));
      }
    }
  } catch {}

  // 3. Add to disqualified applications archive
  try {
    const rawDisq = await AsyncStorage.getItem(STORAGE_KEY_DISQUALIFIED_APPS);
    const disqList = rawDisq ? JSON.parse(rawDisq) : [];
    const list = Array.isArray(disqList) ? disqList : [];
    const filtered = list.filter((item: any) => extractRecordUidKey(item) !== uidStr);
    filtered.unshift({
      user_id: Number.isFinite(Number(uidStr)) ? Number(uidStr) : uidStr,
      role,
      status: 'disqualified',
      reason: cleanReason,
      disqualified_at: nowIso,
    });
    await AsyncStorage.setItem(STORAGE_KEY_DISQUALIFIED_APPS, JSON.stringify(filtered));
  } catch {}
}
