import React, { type PropsWithChildren } from 'react';
import { ScrollViewStyleReset } from 'expo-router/html';
import {
  GOOGLE_FONTS_STYLESHEET_URL,
  WEB_GLOBAL_TYPOGRAPHY_CSS,
} from '../src/theme/fontTokens';

/**
 * Custom HTML document shell for Expo Web static / SSR rendering.
 * Preloads Inter, Noto Sans Thai, and Prompt fonts and binds the global font stack
 * with SF Pro, Sukhumvit Set, and Roboto native fallbacks.
 */
export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="th">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1, shrink-to-fit=no"
        />
        <title>Dumri</title>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          id="dumri-google-fonts"
          rel="stylesheet"
          href={GOOGLE_FONTS_STYLESHEET_URL}
        />
        <ScrollViewStyleReset />
        <style
          id="dumri-typography"
          dangerouslySetInnerHTML={{ __html: WEB_GLOBAL_TYPOGRAPHY_CSS }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
