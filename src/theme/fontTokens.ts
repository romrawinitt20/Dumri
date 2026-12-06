/**
 * Pure framework-agnostic font stack tokens shared between Expo Web (+html.tsx)
 * and React Native / Web runtime typography helpers.
 */
export const GOOGLE_FONTS_STYLESHEET_URL =
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&family=Noto+Sans+Thai:wght@400;500;600;700;800;900&family=Prompt:wght@400;500;600;700;800&display=swap';

export const WEB_FONT_STACK =
  "'Inter', 'Noto Sans Thai', 'Prompt', -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'Sukhumvit Set', 'Roboto', 'Google Sans', sans-serif";

export const WEB_DISPLAY_FONT_STACK =
  "'Prompt', 'Inter', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Sukhumvit Set', 'Roboto', sans-serif";

export const WEB_GLOBAL_TYPOGRAPHY_CSS = `
:root {
  --dumri-font-stack: ${WEB_FONT_STACK};
}
html, body {
  background-color: #0B0B0B;
  font-family: var(--dumri-font-stack);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  text-rendering: optimizeLegibility;
}
.css-text-146c3p1:not([class*="r-fontFamily-"]),
[class*="css-text-"]:not([class*="r-fontFamily-"]),
.css-textinput-11aywtz:not([class*="r-fontFamily-"]),
[class*="css-textinput-"]:not([class*="r-fontFamily-"]),
body input:not([class*="r-fontFamily-"]),
body textarea:not([class*="r-fontFamily-"]),
body button:not([class*="r-fontFamily-"]),
body select:not([class*="r-fontFamily-"]) {
  font-family: var(--dumri-font-stack) !important;
  font-feature-settings: "cv02", "cv03", "cv04", "cv11";
}
[class*="css-text-"][class*="r-textOverflow-"]:not([class*="r-lineHeight-"]) {
  line-height: 1.48 !important;
}
`;
