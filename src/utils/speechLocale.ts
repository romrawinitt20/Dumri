export interface SpeechVoiceLike {
  identifier?: string;
  name?: string;
  language?: string;
}

/**
 * Returns an Android-safe Thai locale string for Expo Speech.
 * On Android (`expo-speech` SpeechModule.kt), `Locale.Builder().setLanguage(it)` rejects
 * hyphenated `'th-TH'` with `IllformedLocaleException` and falls back to device default locale.
 */
export function getExpoSpeechThaiLanguage(os: string): string {
  return os === 'android' ? 'th' : 'th-TH';
}

/**
 * Selects the clearest Thai TTS voice available on the device, strictly prioritizing:
 *  1. Google Neural Thai online voice (`th-th-x-mol-network` / `th-th-x-*-network`)
 *  2. Google Thai local / engine (`th-th-x-mol-local`, `th-th-x-`, `com.google.android.tts`, `google`)
 *  3. Natural named non-Samsung Thai voices (`kanya`, `premwadee`, `narisa`, `achara`, `female`)
 *  4. Any non-Samsung Thai voice
 *  5. First available Thai voice fallback
 */
export function resolveBestThaiSpeechVoice(
  voices: SpeechVoiceLike[] | null | undefined
): string | undefined {
  if (!Array.isArray(voices) || voices.length === 0) return undefined;

  const thaiVoices = voices.filter((v) => {
    const lang = String(v?.language || '')
      .trim()
      .toLowerCase();
    return lang.startsWith('th') || lang === 'tha';
  });

  if (thaiVoices.length === 0) return undefined;

  const labelOf = (v: SpeechVoiceLike) => `${v.name || ''} ${v.identifier || ''}`.toLowerCase();
  const isSamsung = (label: string) => label.includes('samsung') || label.includes('smt');

  // Tier 1: Google Neural Thai network voice
  const googleNeural = thaiVoices.find((v) => {
    const label = labelOf(v);
    return label.includes('th-th-x-mol-network') || /th-th-x-[a-z0-9]+-network/.test(label);
  });
  if (googleNeural?.identifier) return googleNeural.identifier;

  // Tier 2: Google Thai local or Google TTS engine
  const googleLocal = thaiVoices.find((v) => {
    const label = labelOf(v);
    return (
      label.includes('th-th-x-mol-local') ||
      label.includes('th-th-x-') ||
      label.includes('com.google.android.tts') ||
      label.includes('google')
    );
  });
  if (googleLocal?.identifier) return googleLocal.identifier;

  // Tier 3: Natural named non-Samsung Thai voices
  const naturalThai = thaiVoices.find((v) => {
    const label = labelOf(v);
    if (isSamsung(label)) return false;
    return (
      label.includes('kanya') ||
      label.includes('premwadee') ||
      label.includes('narisa') ||
      label.includes('achara') ||
      label.includes('female')
    );
  });
  if (naturalThai?.identifier) return naturalThai.identifier;

  // Tier 4: Any non-Samsung Thai voice
  const nonSamsung = thaiVoices.find((v) => !isSamsung(labelOf(v)));
  if (nonSamsung?.identifier) return nonSamsung.identifier;

  return thaiVoices[0]?.identifier || thaiVoices[0]?.name || undefined;
}
