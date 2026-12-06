import { Platform, StyleSheet, Text, TextInput, type TextStyle } from 'react-native';
import {
  GOOGLE_FONTS_STYLESHEET_URL,
  WEB_DISPLAY_FONT_STACK,
  WEB_FONT_STACK,
  WEB_GLOBAL_TYPOGRAPHY_CSS,
} from './fontTokens';
import { Inter_400Regular } from '@expo-google-fonts/inter/400Regular';
import { Inter_500Medium } from '@expo-google-fonts/inter/500Medium';
import { Inter_600SemiBold } from '@expo-google-fonts/inter/600SemiBold';
import { Inter_700Bold } from '@expo-google-fonts/inter/700Bold';
import { Inter_800ExtraBold } from '@expo-google-fonts/inter/800ExtraBold';
import { Inter_900Black } from '@expo-google-fonts/inter/900Black';
import { NotoSansThai_400Regular } from '@expo-google-fonts/noto-sans-thai/400Regular';
import { NotoSansThai_500Medium } from '@expo-google-fonts/noto-sans-thai/500Medium';
import { NotoSansThai_600SemiBold } from '@expo-google-fonts/noto-sans-thai/600SemiBold';
import { NotoSansThai_700Bold } from '@expo-google-fonts/noto-sans-thai/700Bold';
import { NotoSansThai_800ExtraBold } from '@expo-google-fonts/noto-sans-thai/800ExtraBold';
import { NotoSansThai_900Black } from '@expo-google-fonts/noto-sans-thai/900Black';
import { Prompt_400Regular } from '@expo-google-fonts/prompt/400Regular';
import { Prompt_500Medium } from '@expo-google-fonts/prompt/500Medium';
import { Prompt_600SemiBold } from '@expo-google-fonts/prompt/600SemiBold';
import { Prompt_700Bold } from '@expo-google-fonts/prompt/700Bold';
import { Prompt_800ExtraBold } from '@expo-google-fonts/prompt/800ExtraBold';

export { WEB_DISPLAY_FONT_STACK, WEB_FONT_STACK };

/**
 * Bundled Google Fonts (Inter + Noto Sans Thai + Prompt) for offline & native rendering,
 * paired with iOS (SF Pro / Sukhumvit Set) and Android (Roboto / Google Sans) system fallbacks.
 */
export const APP_FONT_ASSETS = {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
  Inter_900Black,
  NotoSansThai_400Regular,
  NotoSansThai_500Medium,
  NotoSansThai_600SemiBold,
  NotoSansThai_700Bold,
  NotoSansThai_800ExtraBold,
  NotoSansThai_900Black,
  Prompt_400Regular,
  Prompt_500Medium,
  Prompt_600SemiBold,
  Prompt_700Bold,
  Prompt_800ExtraBold,
};

export const FONT_FAMILY = {
  regular: Platform.OS === 'web' ? WEB_FONT_STACK : 'NotoSansThai_400Regular',
  medium: Platform.OS === 'web' ? WEB_FONT_STACK : 'NotoSansThai_500Medium',
  semiBold: Platform.OS === 'web' ? WEB_FONT_STACK : 'NotoSansThai_600SemiBold',
  bold: Platform.OS === 'web' ? WEB_FONT_STACK : 'NotoSansThai_700Bold',
  extraBold: Platform.OS === 'web' ? WEB_FONT_STACK : 'NotoSansThai_800ExtraBold',
  black: Platform.OS === 'web' ? WEB_FONT_STACK : 'NotoSansThai_900Black',
  display: Platform.OS === 'web' ? WEB_DISPLAY_FONT_STACK : 'Inter_900Black',
  ui: Platform.OS === 'web' ? WEB_FONT_STACK : 'Inter_600SemiBold',
  mono: Platform.OS === 'ios' ? 'Courier' : 'monospace',
} as const;

const WEIGHT_TO_THAI_FONT: Record<string, string> = {
  '100': 'NotoSansThai_400Regular',
  '200': 'NotoSansThai_400Regular',
  '300': 'NotoSansThai_400Regular',
  '400': 'NotoSansThai_400Regular',
  normal: 'NotoSansThai_400Regular',
  '500': 'NotoSansThai_500Medium',
  '600': 'NotoSansThai_600SemiBold',
  '700': 'NotoSansThai_700Bold',
  bold: 'NotoSansThai_700Bold',
  '800': 'NotoSansThai_800ExtraBold',
  '900': 'NotoSansThai_900Black',
};

const WEIGHT_TO_INTER_FONT: Record<string, string> = {
  '100': 'Inter_400Regular',
  '200': 'Inter_400Regular',
  '300': 'Inter_400Regular',
  '400': 'Inter_400Regular',
  normal: 'Inter_400Regular',
  '500': 'Inter_500Medium',
  '600': 'Inter_600SemiBold',
  '700': 'Inter_700Bold',
  bold: 'Inter_700Bold',
  '800': 'Inter_800ExtraBold',
  '900': 'Inter_900Black',
};

const EXPO_FONT_TO_CSS_FACE: Record<string, { family: string; weight: number }> = {
  Inter_400Regular: { family: 'Inter', weight: 400 },
  Inter_500Medium: { family: 'Inter', weight: 500 },
  Inter_600SemiBold: { family: 'Inter', weight: 600 },
  Inter_700Bold: { family: 'Inter', weight: 700 },
  Inter_800ExtraBold: { family: 'Inter', weight: 800 },
  Inter_900Black: { family: 'Inter', weight: 900 },
  NotoSansThai_400Regular: { family: 'Noto Sans Thai', weight: 400 },
  NotoSansThai_500Medium: { family: 'Noto Sans Thai', weight: 500 },
  NotoSansThai_600SemiBold: { family: 'Noto Sans Thai', weight: 600 },
  NotoSansThai_700Bold: { family: 'Noto Sans Thai', weight: 700 },
  NotoSansThai_800ExtraBold: { family: 'Noto Sans Thai', weight: 800 },
  NotoSansThai_900Black: { family: 'Noto Sans Thai', weight: 900 },
  Prompt_400Regular: { family: 'Prompt', weight: 400 },
  Prompt_500Medium: { family: 'Prompt', weight: 500 },
  Prompt_600SemiBold: { family: 'Prompt', weight: 600 },
  Prompt_700Bold: { family: 'Prompt', weight: 700 },
  Prompt_800ExtraBold: { family: 'Prompt', weight: 800 },
};

const THAI_UNICODE_REGEX = /[\u0E00-\u0E7F]/;

function containsThaiGlyphs(node: unknown): boolean {
  if (typeof node === 'string') {
    return THAI_UNICODE_REGEX.test(node);
  }
  if (Array.isArray(node)) {
    return node.some(containsThaiGlyphs);
  }
  return false;
}

function resolveNativeFontFamily(weight: unknown, preferThai: boolean): string {
  const key = weight != null ? String(weight) : '400';
  const map = preferThai ? WEIGHT_TO_THAI_FONT : WEIGHT_TO_INTER_FONT;
  return map[key] || (preferThai ? 'NotoSansThai_400Regular' : 'Inter_400Regular');
}

export function makeFontStyle(
  weight: TextStyle['fontWeight'] = '400',
  role: 'thai' | 'inter' | 'display' = 'thai'
): Pick<TextStyle, 'fontFamily' | 'fontWeight'> {
  if (Platform.OS === 'web') {
    return {
      fontFamily: role === 'display' ? WEB_DISPLAY_FONT_STACK : WEB_FONT_STACK,
      fontWeight: weight,
    };
  }
  return {
    fontFamily: resolveNativeFontFamily(weight, role === 'thai'),
  };
}

let nativePatched = false;

/**
 * Applies bundled Inter (Latin/digits) and Noto Sans Thai (Thai + Baht) defaults
 * across React Native native Text and TextInput elements without clobbering
 * explicit monospace/custom fontFamily overrides.
 */
export function applyNativeTypographyPatch(): void {
  if (Platform.OS === 'web' || nativePatched) return;
  nativePatched = true;

  const patchForwardRef = (Component: any, isInput: boolean) => {
    try {
      const originalRender = Component?.render;
      if (typeof originalRender !== 'function') return;

      Component.render = function dumriTypographyRender(props: any, ref: any) {
        try {
          const flat = StyleSheet.flatten(props?.style);
          if (flat?.fontFamily) {
            return originalRender.call(this, props, ref);
          }
          // TextInput accepts Thai user typing dynamically, so always bind Noto Sans Thai (which includes Latin + Thai).
          const preferThai = isInput || containsThaiGlyphs(props?.children);
          const mappedFamily = resolveNativeFontFamily(flat?.fontWeight, preferThai);
          const nextProps = {
            ...props,
            style: [props?.style, { fontFamily: mappedFamily }],
          };
          return originalRender.call(this, nextProps, ref);
        } catch {
          return originalRender.call(this, props, ref);
        }
      };
    } catch (err) {
      // Hermes / React 19 component objects may be frozen or non-extensible; safely ignore
    }
  };

  patchForwardRef(Text, false);
  patchForwardRef(TextInput, true);
}

/**
 * Injects Web global CSS rules overriding react-native-web's default "System" font
 * with Inter + Noto Sans Thai (+ Prompt, SF Pro, Sukhumvit Set, Roboto fallbacks)
 * while preserving explicit r-fontFamily-* overrides (e.g. monospace IDs).
 */
export function injectWebTypographyStyles(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.head) return;

  if (document.documentElement && document.documentElement.lang !== 'th') {
    document.documentElement.lang = 'th';
  }

  if (!document.getElementById('dumri-google-fonts')) {
    const link = document.createElement('link');
    link.id = 'dumri-google-fonts';
    link.rel = 'stylesheet';
    link.href = GOOGLE_FONTS_STYLESHEET_URL;
    document.head.appendChild(link);
  }

  if (!document.getElementById('dumri-typography')) {
    const style = document.createElement('style');
    style.id = 'dumri-typography';
    style.textContent = WEB_GLOBAL_TYPOGRAPHY_CSS;
    document.head.appendChild(style);
  }
}

/**
 * Reads Metro-bundled @expo-google-fonts asset URLs registered by expo-font
 * and binds them to standard weight-indexed CSS @font-face families ('Inter',
 * 'Noto Sans Thai', 'Prompt') so local/offline Web sessions render exact weights
 * cleanly without relying solely on external CDN access.
 */
export function syncWebFontFacesFromExpo(): void {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !document.head) return;

  const expoFontStyle = document.getElementById('expo-generated-fonts') as HTMLStyleElement | null;
  if (!expoFontStyle?.sheet) return;

  try {
    const cssRules = Array.from(expoFontStyle.sheet.cssRules || []);
    const declarations: string[] = [];

    for (const rule of cssRules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const rawFamily = (rule.style.fontFamily || '').replace(/['"]/g, '').trim();
      const target = EXPO_FONT_TO_CSS_FACE[rawFamily];
      if (!target) continue;

      const urlMatch = rule.cssText.match(/url\(([^)]+)\)/);
      if (!urlMatch?.[1]) continue;

      declarations.push(
        `@font-face{font-family:'${target.family}';font-style:normal;font-weight:${target.weight};font-display:swap;src:url(${urlMatch[1]});}`
      );
    }

    if (declarations.length === 0) return;

    let aliasStyle = document.getElementById('dumri-font-faces') as HTMLStyleElement | null;
    if (!aliasStyle) {
      aliasStyle = document.createElement('style');
      aliasStyle.id = 'dumri-font-faces';
      document.head.appendChild(aliasStyle);
    }
    aliasStyle.textContent = declarations.join('\n');
  } catch {
    // Ignore CORS stylesheet inspection edge cases if any
  }
}
