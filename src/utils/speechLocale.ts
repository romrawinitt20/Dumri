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
 * Selects the clearest Thai TTS voice available on the device, prioritizing Google Thai,
 * natural female Thai voices, and any `th` / ISO-639-2 `tha` voice.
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

  const googleThai = thaiVoices.find((v) => {
    const label = `${v.name || ''} ${v.identifier || ''}`.toLowerCase();
    return label.includes('google') || label.includes('th-th-x-');
  });
  if (googleThai?.identifier) return googleThai.identifier;

  const naturalThai = thaiVoices.find((v) => {
    const label = `${v.name || ''} ${v.identifier || ''}`.toLowerCase();
    return (
      label.includes('kanya') ||
      label.includes('premwadee') ||
      label.includes('narisa') ||
      label.includes('achara') ||
      label.includes('female')
    );
  });
  if (naturalThai?.identifier) return naturalThai.identifier;

  return thaiVoices[0]?.identifier || thaiVoices[0]?.name || undefined;
}
