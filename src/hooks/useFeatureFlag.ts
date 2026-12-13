import { useCallback, useEffect, useMemo, useState } from 'react';
import { FeatureFlagService } from '../services/featureFlagService';
import type {
  FeatureFlagKey,
  FeatureFlagLocationContext,
  SystemFeatureFlagRecord,
} from '../utils/featureFlagEvaluator';

export function useSystemFeatureFlags() {
  const [flags, setFlags] = useState<Record<FeatureFlagKey, SystemFeatureFlagRecord>>(() =>
    FeatureFlagService.getCachedFlags()
  );
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (force = true) => {
    setLoading(true);
    try {
      const next = await FeatureFlagService.fetchFlags(force);
      setFlags(next);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsub = FeatureFlagService.subscribe((next) => {
      if (active) setFlags(next);
    });
    FeatureFlagService.fetchFlags(false).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  return { flags, loading, refresh };
}

export function useFeatureFlag(
  flagKey: FeatureFlagKey,
  location?: FeatureFlagLocationContext
) {
  const { flags, loading, refresh } = useSystemFeatureFlags();
  const flag = flags[flagKey];

  const provinceCode = location?.provinceCode || null;
  const districtCode = location?.districtCode || null;
  const addressText = location?.addressText || null;
  const lat = typeof location?.lat === 'number' ? location.lat : null;
  const lng = typeof location?.lng === 'number' ? location.lng : null;

  const enabled = useMemo(
    () =>
      FeatureFlagService.isFeatureEnabled(flagKey, {
        provinceCode,
        districtCode,
        addressText,
        lat,
        lng,
      }),
    [flagKey, flags, provinceCode, districtCode, addressText, lat, lng]
  );

  return { enabled, flag, loading, refresh };
}
