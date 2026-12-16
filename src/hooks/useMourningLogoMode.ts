import { useFeatureFlag } from './useFeatureFlag';

/**
 * Returns true strictly when Super Admin has enabled MOURNING_LOGO_MODE
 * globally in DUMRI BACK (defaults to false, fail-closed).
 */
export function useMourningLogoMode(): boolean {
  const { enabled } = useFeatureFlag('MOURNING_LOGO_MODE');
  return enabled;
}
