import React from 'react';
import { View, StyleProp, ViewStyle, ImageStyle } from 'react-native';
import Svg, {
  Path,
  Circle,
  Rect,
  Line,
  Polygon,
  Polyline,
} from 'react-native-svg';

export type TabIconName =
  // DUMRI Bespoke Clean Duotone Job Icons (Admin • Merchant • Rider • Customer)
  | 'dashboard'
  | 'hq'
  | 'shareholders'
  | 'verifyPayout'
  | 'ledgerTax'
  | 'complaint'
  | 'fleetMap'
  | 'shopSales'
  | 'analytics'
  | 'adminTeam'
  | 'zoneUnlock'
  | 'feePercent'
  | 'govCompliance'
  | 'inboxBell'
  | 'printer'
  | 'speaker'
  | 'helpCenter'
  // Core Platform Icons (Clean Duotone Standardized)
  | 'home'
  | 'scooter'
  | 'car'
  | 'navigation'
  | 'wallet'
  | 'cart'
  | 'orders'
  | 'user'
  | 'shop'
  | 'bell'
  | 'menu'
  | 'chart'
  | 'star'
  | 'search'
  | 'refresh'
  | 'phone'
  | 'card'
  | 'license'
  | 'bank'
  | 'camera'
  | 'image'
  | 'mapPin'
  | 'check'
  | 'close'
  | 'edit'
  | 'shield'
  | 'book'
  | 'info'
  | 'clock'
  | 'logOut'
  | 'chat'
  | 'settings'
  | 'percent';

export interface TabIconProps {
  name: TabIconName;
  size?: number;
  color?: string | any;
  focused?: boolean;
  style?: StyleProp<ViewStyle | ImageStyle>;
  fill?: string;
  duotoneFill?: string;
}

interface IconRenderCtx {
  stroke: string;
  tint: string;
  tintOpacity: number;
  sw: number;
  focused: boolean;
}

function renderIconGeometry(name: TabIconName, ctx: IconRenderCtx): React.ReactNode {
  const { stroke, tint, tintOpacity, sw } = ctx;

  const glyphs: Record<TabIconName, React.ReactNode> = {
    // -------------------------------------------------------------------------
    // 1. DUMRI Bespoke Clean Duotone Job Icons (Approved Option 2 Standard)
    // -------------------------------------------------------------------------
    dashboard: (
      <>
        <Rect x="3" y="3" width="8" height="8" rx="2.2" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Rect x="13" y="3" width="8" height="5.5" rx="2" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Rect x="13" y="11" width="8" height="10" rx="2.2" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Rect x="3" y="13.5" width="8" height="7.5" rx="2" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
      </>
    ),

    hq: (
      <>
        <Path
          d="M4 21V9.5A1.5 1.5 0 0 1 5.5 8h13A1.5 1.5 0 0 1 20 9.5V21"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path
          d="M8 8V5.5A1.5 1.5 0 0 1 9.5 4h5A1.5 1.5 0 0 1 16 5.5V8"
          fill={tint}
          fillOpacity={Math.min(0.42, tintOpacity + 0.14)}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Circle cx="12" cy="2.5" r="1.2" fill={stroke} />
        <Path
          d="M9.5 21v-4.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V21"
          fill="#FFFFFF"
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Line x1="8" y1="11.5" x2="10" y2="11.5" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
        <Line x1="14" y1="11.5" x2="16" y2="11.5" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
        <Line x1="2.5" y1="21" x2="21.5" y2="21" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
      </>
    ),

    shareholders: (
      <>
        <Path
          d="M11.2 4.2A7.8 7.8 0 1 0 19 12h-7.8V4.2Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path
          d="M13.8 3.2A7.8 7.8 0 0 1 20.8 10.2H13.8V3.2Z"
          fill={tint}
          fillOpacity={Math.min(0.5, tintOpacity + 0.18)}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
      </>
    ),

    verifyPayout: (
      <>
        <Path
          d="M12 2.5L19.5 5.5v6.2c0 4.6-3.2 8.2-7.5 9.8-4.3-1.6-7.5-5.2-7.5-9.8V5.5L12 2.5Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path
          d="M8.8 12.1l2.2 2.3 4.4-4.6"
          fill="none"
          stroke={stroke}
          strokeWidth={2.1}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </>
    ),

    ledgerTax: (
      <>
        <Rect
          x="3"
          y="5"
          width="18"
          height="14.5"
          rx="3"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
        />
        <Line x1="3" y1="9.5" x2="21" y2="9.5" stroke={stroke} strokeWidth={1.7} />
        <Rect x="13.5" y="12.2" width="7.5" height="4.6" rx="1.6" fill="#FFFFFF" stroke={stroke} strokeWidth={1.6} />
        <Circle cx="16.2" cy="14.5" r="1.1" fill={stroke} />
        <Line x1="6.5" y1="14.5" x2="10.5" y2="14.5" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
      </>
    ),

    complaint: (
      <>
        <Path
          d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8.5a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.4c-.5.4-1.3 0-1.3-.6V16.5A2.5 2.5 0 0 1 4 14V5.5Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Line x1="12" y1="7" x2="12" y2="10.8" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        <Circle cx="12" cy="13.6" r="1.15" fill={stroke} />
      </>
    ),

    fleetMap: (
      <>
        <Path
          d="M3 7.5L8.5 5l7 2.5L21 5v11.5L15.5 19l-7-2.5L3 19V7.5Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path
          d="M12 4.5a4 4 0 0 1 4 4c0 3.1-4 6.8-4 6.8s-4-3.7-4-6.8a4 4 0 0 1 4-4Z"
          fill={tint}
          fillOpacity={Math.min(0.48, tintOpacity + 0.18)}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Circle cx="12" cy="8.4" r="1.4" fill="#FFFFFF" stroke={stroke} strokeWidth={1.2} />
      </>
    ),

    shopSales: (
      <>
        <Path
          d="M4 10v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-9"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path
          d="M3 10L5 4.5h14L21 10a2.5 2.5 0 0 1-4.5 1.4A2.5 2.5 0 0 1 12 11.4a2.5 2.5 0 0 1-4.5 0A2.5 2.5 0 0 1 3 10Z"
          fill={tint}
          fillOpacity={Math.min(0.45, tintOpacity + 0.15)}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Rect x="9.5" y="14.5" width="5" height="6.5" rx="1" fill="#FFFFFF" stroke={stroke} strokeWidth={1.5} />
      </>
    ),

    analytics: (
      <>
        <Rect x="4" y="13" width="3.8" height="7" rx="1.2" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={1.5} />
        <Rect x="10.1" y="9.5" width="3.8" height="10.5" rx="1.2" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={1.5} />
        <Rect x="16.2" y="6" width="3.8" height="14" rx="1.2" fill={tint} fillOpacity={Math.min(0.45, tintOpacity + 0.14)} stroke={stroke} strokeWidth={1.5} />
        <Path d="M4.5 9.5L10.5 5.2l3.2 2L19 3.5" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M16.2 3.5H19v2.8" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),

    adminTeam: (
      <>
        <Circle cx="9.2" cy="8" r="3.2" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Path
          d="M3.5 19.5c0-3 2.5-5 5.7-5s5.3 1.7 5.7 5"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinecap="round"
        />
        <Path
          d="M17.2 10.5L21 12v3.3c0 2.5-1.6 4.4-3.8 5.2-2.2-.8-3.8-2.7-3.8-5.2V12l3.8-1.5Z"
          fill="#FEF08A"
          stroke={stroke}
          strokeWidth={1.7}
          strokeLinejoin="round"
        />
      </>
    ),

    zoneUnlock: (
      <>
        <Path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.7-1.4" fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        <Rect x="5" y="10.5" width="14" height="10" rx="3" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Circle cx="12" cy="14.8" r="1.5" fill={stroke} />
        <Line x1="12" y1="16.2" x2="12" y2="18.2" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
      </>
    ),

    feePercent: (
      <>
        <Rect x="3.5" y="3.5" width="17" height="17" rx="5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="15.5" y1="8.5" x2="8.5" y2="15.5" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        <Circle cx="9" cy="9" r="1.6" fill="none" stroke={stroke} strokeWidth={1.7} />
        <Circle cx="15" cy="15" r="1.6" fill="none" stroke={stroke} strokeWidth={1.7} />
      </>
    ),

    govCompliance: (
      <>
        <Polygon points="12,3 21,7.8 3,7.8" fill={tint} fillOpacity={Math.min(0.45, tintOpacity + 0.14)} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
        <Rect x="4" y="18" width="16" height="2.8" rx="1" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="6.8" y1="10.2" x2="6.8" y2="17.8" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        <Line x1="10.3" y1="10.2" x2="10.3" y2="17.8" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        <Line x1="13.7" y1="10.2" x2="13.7" y2="17.8" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        <Line x1="17.2" y1="10.2" x2="17.2" y2="17.8" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
      </>
    ),

    inboxBell: (
      <>
        <Path
          d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 5.2 2.2 6.8 2.2 6.8H4.3s2.2-1.6 2.2-6.8Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path d="M10 19.2a2.2 2.2 0 0 0 4 0" fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        <Circle cx="17.8" cy="6.2" r="2.6" fill="#EF4444" stroke="#FFFFFF" strokeWidth={1.3} />
      </>
    ),

    printer: (
      <>
        <Path d="M7 8V4.5A1.5 1.5 0 0 1 8.5 3h7A1.5 1.5 0 0 1 17 4.5V8" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
        <Rect x="3.5" y="8" width="17" height="8.5" rx="2.5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Rect x="7" y="13.5" width="10" height="7" rx="1.2" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
        <Line x1="9.5" y1="16.2" x2="14.5" y2="16.2" stroke={stroke} strokeWidth={1.5} strokeLinecap="round" />
        <Line x1="9.5" y1="18.3" x2="13" y2="18.3" stroke={stroke} strokeWidth={1.5} strokeLinecap="round" />
        <Circle cx="17.2" cy="11" r="1" fill={stroke} />
      </>
    ),

    speaker: (
      <>
        <Path
          d="M4.5 9.5h3.8L13.5 5v14l-5.2-4.5H4.5a1.5 1.5 0 0 1-1.5-1.5v-2a1.5 1.5 0 0 1 1.5-1.5Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path d="M16.5 8.8a4.5 4.5 0 0 1 0 6.4" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        <Path d="M19.2 6.2a8.2 8.2 0 0 1 0 11.6" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
      </>
    ),

    helpCenter: (
      <>
        <Circle cx="12" cy="12" r="9" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Path d="M9.3 9.2a2.8 2.8 0 0 1 5.4 1c0 1.8-2.7 2.5-2.7 3.8" fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        <Circle cx="12" cy="16.8" r="1.1" fill={stroke} />
      </>
    ),

    // -------------------------------------------------------------------------
    // 2. Core Platform Icons (All Clean Duotone, 100% Unified Cross-Platform)
    // -------------------------------------------------------------------------
    home: (
      <>
        <Path
          d="M3 10.2L12 3l9 7.2V19.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5v-9.3Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path d="M9.5 21v-6.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V21" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
      </>
    ),

    scooter: (
      <>
        <Rect x="3" y="6.8" width="5.5" height="5.2" rx="1.2" fill={tint} fillOpacity={Math.min(0.45, tintOpacity + 0.16)} stroke={stroke} strokeWidth={sw} />
        <Path d="M5 16h4.2l3-5h3.8l2.2 5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M16 11l1.2-5.5H19.5" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Circle cx="5.5" cy="16.5" r="2.8" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
        <Circle cx="18.8" cy="16.5" r="2.8" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
      </>
    ),

    car: (
      <>
        <Path
          d="M3 14.5l2.2-5A2.5 2.5 0 0 1 7.5 8h9a2.5 2.5 0 0 1 2.3 1.5l2.2 5v2.8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2.8Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Line x1="5" y1="13.5" x2="19" y2="13.5" stroke={stroke} strokeWidth={1.6} />
        <Circle cx="7.2" cy="18" r="2.1" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
        <Circle cx="16.8" cy="18" r="2.1" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
      </>
    ),

    navigation: (
      <>
        <Path
          d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Circle cx="12" cy="10" r="3" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
      </>
    ),

    wallet: (
      <>
        <Rect x="2.5" y="5" width="19" height="14.5" rx="3" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Path d="M15.5 11.2h6v4h-6a2 2 0 0 1 0-4Z" fill="#FFFFFF" stroke={stroke} strokeWidth={1.7} />
        <Circle cx="17.8" cy="13.2" r="1" fill={stroke} />
      </>
    ),

    cart: (
      <>
        <Path
          d="M2.5 3h2.2l2.4 11.2a2 2 0 0 0 2 1.6h9.2a2 2 0 0 0 1.9-1.5L21.8 7H6"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <Circle cx="9" cy="19.8" r="1.4" fill={stroke} />
        <Circle cx="18" cy="19.8" r="1.4" fill={stroke} />
      </>
    ),

    orders: (
      <>
        <Rect x="4.5" y="4" width="15" height="17" rx="2.5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Rect x="8.5" y="2.2" width="7" height="3.6" rx="1.2" fill="#FFFFFF" stroke={stroke} strokeWidth={1.7} />
        <Line x1="8.5" y1="11" x2="15.5" y2="11" stroke={stroke} strokeWidth={1.9} strokeLinecap="round" />
        <Line x1="8.5" y1="15" x2="14" y2="15" stroke={stroke} strokeWidth={1.9} strokeLinecap="round" />
      </>
    ),

    user: (
      <>
        <Circle cx="12" cy="7.5" r="3.8" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Path d="M4.5 20.5c0-3.8 3.4-6.5 7.5-6.5s7.5 2.7 7.5 6.5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
      </>
    ),

    shop: (
      <>
        <Path d="M4 10.5v8.5a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Path d="M3 10L5 4.5h14L21 10H3Z" fill={tint} fillOpacity={Math.min(0.45, tintOpacity + 0.14)} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
        <Path d="M9.5 21v-5.5a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1V21" fill="#FFFFFF" stroke={stroke} strokeWidth={1.6} />
      </>
    ),

    bell: (
      <>
        <Path
          d="M6.2 8.8a5.8 5.8 0 0 1 11.6 0c0 5.8 2.4 7.7 2.4 7.7H3.8s2.4-1.9 2.4-7.7Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path d="M10.2 19.6a2 2 0 0 0 3.6 0" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
      </>
    ),

    menu: (
      <>
        <Rect x="4" y="3.5" width="16" height="17" rx="2.5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="8" y1="8.5" x2="16" y2="8.5" stroke={stroke} strokeWidth={1.9} strokeLinecap="round" />
        <Line x1="8" y1="12.5" x2="16" y2="12.5" stroke={stroke} strokeWidth={1.9} strokeLinecap="round" />
        <Line x1="8" y1="16.5" x2="13" y2="16.5" stroke={stroke} strokeWidth={1.9} strokeLinecap="round" />
      </>
    ),

    chart: (
      <>
        <Rect x="4.5" y="13.5" width="3.5" height="6.5" rx="1" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={1.6} />
        <Rect x="10.2" y="9" width="3.5" height="11" rx="1" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={1.6} />
        <Rect x="16" y="4.5" width="3.5" height="15.5" rx="1" fill={tint} fillOpacity={Math.min(0.45, tintOpacity + 0.14)} stroke={stroke} strokeWidth={1.6} />
        <Line x1="3" y1="20" x2="21" y2="20" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
      </>
    ),

    star: (
      <Polygon
        points="12,2.5 15.05,8.45 21.6,9.4 16.8,14.05 17.95,20.6 12,17.45 6.05,20.6 7.2,14.05 2.4,9.4 8.95,8.45"
        fill={tint}
        fillOpacity={Math.min(0.45, tintOpacity + 0.18)}
        stroke={stroke}
        strokeWidth={sw}
        strokeLinejoin="round"
      />
    ),

    search: (
      <>
        <Circle cx="10.8" cy="10.8" r="7" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="20.5" y1="20.5" x2="16" y2="16" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
      </>
    ),

    refresh: (
      <>
        <Path d="M20.5 12a8.5 8.5 0 0 0-8.5-8.5 9.1 9.1 0 0 0-6.3 2.6L3.5 8.2" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M3.5 3.5v4.7h4.7" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M3.5 12a8.5 8.5 0 0 0 8.5 8.5 9.1 9.1 0 0 0 6.3-2.6l2.2-2.1" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M15.8 20.5h4.7v-4.7" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),

    phone: (
      <Path
        d="M21 16.5v2.8a2 2 0 0 1-2.18 2 19 19 0 0 1-8.3-3 18.6 18.6 0 0 1-5.8-5.8 19 19 0 0 1-3-8.3A2 2 0 0 1 3.7 2h2.8a2 2 0 0 1 2 1.72 12 12 0 0 0 .68 2.7 2 2 0 0 1-.45 2.05L7.6 9.6a15.2 15.2 0 0 0 5.8 5.8l1.13-1.13a2 2 0 0 1 2.05-.45 12 12 0 0 0 2.7.68A2 2 0 0 1 21 16.5Z"
        fill={tint}
        fillOpacity={tintOpacity}
        stroke={stroke}
        strokeWidth={sw}
        strokeLinejoin="round"
      />
    ),

    card: (
      <>
        <Rect x="2.5" y="5" width="19" height="14" rx="2.5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="2.5" y1="10" x2="21.5" y2="10" stroke={stroke} strokeWidth={sw} />
        <Line x1="6.5" y1="14.8" x2="10.5" y2="14.8" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
      </>
    ),

    license: (
      <>
        <Rect x="3" y="4.5" width="18" height="15" rx="2.5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Circle cx="8.8" cy="10.2" r="2" fill="#FFFFFF" stroke={stroke} strokeWidth={1.6} />
        <Line x1="13.5" y1="9.2" x2="17.8" y2="9.2" stroke={stroke} strokeWidth={1.7} strokeLinecap="round" />
        <Line x1="13.5" y1="12.2" x2="17.8" y2="12.2" stroke={stroke} strokeWidth={1.7} strokeLinecap="round" />
        <Line x1="6.8" y1="15.8" x2="17.2" y2="15.8" stroke={stroke} strokeWidth={1.7} strokeLinecap="round" />
      </>
    ),

    bank: (
      <>
        <Polygon points="12,3 20.5,7.5 3.5,7.5" fill={tint} fillOpacity={Math.min(0.45, tintOpacity + 0.14)} stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
        <Rect x="3.5" y="18.2" width="17" height="2.6" rx="1" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="6.5" y1="10" x2="6.5" y2="18" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        <Line x1="10.2" y1="10" x2="10.2" y2="18" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        <Line x1="13.8" y1="10" x2="13.8" y2="18" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        <Line x1="17.5" y1="10" x2="17.5" y2="18" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
      </>
    ),

    camera: (
      <>
        <Path
          d="M21.5 18.5a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h3.2l1.6-2.5h5.4L16.3 7h3.2a2 2 0 0 1 2 2v9.5Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Circle cx="12" cy="13.2" r="3.6" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
      </>
    ),

    image: (
      <>
        <Rect
          x="3"
          y="4"
          width="18"
          height="16"
          rx="2.5"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
        />
        <Circle cx="8.5" cy="9.5" r="1.5" fill={stroke} />
        <Polyline
          points="21 16 15.5 11 7 20"
          stroke={stroke}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </>
    ),

    mapPin: (
      <>
        <Path
          d="M20 10c0 6.5-8 12-8 12s-8-5.5-8-12a8 8 0 0 1 16 0Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Circle cx="12" cy="10" r="2.8" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} />
      </>
    ),

    check: (
      <Polyline
        points="20,6 9,17 4,12"
        fill="none"
        stroke={stroke}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    ),

    close: (
      <>
        <Line x1="18" y1="6" x2="6" y2="18" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        <Line x1="6" y1="6" x2="18" y2="18" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
      </>
    ),

    edit: (
      <>
        <Path d="M11 4.5H5a2 2 0 0 0-2 2v12.5a2 2 0 0 0 2 2h12.5a2 2 0 0 0 2-2V13" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Path d="M18.2 3.2a2.1 2.1 0 0 1 3 3L12 15.4l-3.8 1 1-3.8 9-9.4Z" fill="#FFFFFF" stroke={stroke} strokeWidth={sw} strokeLinejoin="round" />
      </>
    ),

    shield: (
      <Path
        d="M12 2.5L19.5 5.5v6.2c0 4.6-3.2 8.2-7.5 9.8-4.3-1.6-7.5-5.2-7.5-9.8V5.5L12 2.5Z"
        fill={tint}
        fillOpacity={tintOpacity}
        stroke={stroke}
        strokeWidth={sw}
        strokeLinejoin="round"
      />
    ),

    book: (
      <>
        <Path
          d="M4.5 19A2.5 2.5 0 0 1 7 16.5h12.5V3.5H7A2.5 2.5 0 0 0 4.5 6v13Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Path d="M4.5 19A2.5 2.5 0 0 0 7 21.5h12.5" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        <Line x1="8.5" y1="8.5" x2="15.5" y2="8.5" stroke={stroke} strokeWidth={1.7} strokeLinecap="round" />
      </>
    ),

    info: (
      <>
        <Circle cx="12" cy="12" r="9" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="12" y1="16" x2="12" y2="11.5" stroke={stroke} strokeWidth={2} strokeLinecap="round" />
        <Circle cx="12" cy="8.2" r="1.1" fill={stroke} />
      </>
    ),

    clock: (
      <>
        <Circle cx="12" cy="12" r="9" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Polyline points="12,7 12,12 15.5,14" fill="none" stroke={stroke} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),

    logOut: (
      <>
        <Path d="M9.5 20.5H5.5a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2h4" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Polyline points="16,16.5 20.5,12 16,7.5" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <Line x1="20.5" y1="12" x2="9.5" y2="12" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
      </>
    ),

    chat: (
      <>
        <Path
          d="M20 5.5v8.5a2.5 2.5 0 0 1-2.5 2.5H9.5l-4.5 3.8V16.5A2.5 2.5 0 0 1 4 14V5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={sw}
          strokeLinejoin="round"
        />
        <Line x1="8.5" y1="8.8" x2="15.5" y2="8.8" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
        <Line x1="8.5" y1="12.2" x2="13" y2="12.2" stroke={stroke} strokeWidth={1.8} strokeLinecap="round" />
      </>
    ),

    settings: (
      <>
        <Path
          d="M19.2 14.8a1.6 1.6 0 0 0 .32 1.78l.06.06a1.95 1.95 0 0 1-2.76 2.76l-.06-.06a1.6 1.6 0 0 0-1.78-.32 1.6 1.6 0 0 0-.98 1.48v.15a1.95 1.95 0 0 1-3.9 0v-.1a1.6 1.6 0 0 0-1.05-1.48 1.6 1.6 0 0 0-1.78.32l-.06.06a1.95 1.95 0 0 1-2.76-2.76l.06-.06a1.6 1.6 0 0 0 .32-1.78 1.6 1.6 0 0 0-1.48-.98h-.15a1.95 1.95 0 0 1 0-3.9h.1a1.6 1.6 0 0 0 1.48-1.05 1.6 1.6 0 0 0-.32-1.78l-.06-.06a1.95 1.95 0 0 1 2.76-2.76l.06.06a1.6 1.6 0 0 0 1.78.32h.08a1.6 1.6 0 0 0 .97-1.48v-.15a1.95 1.95 0 0 1 3.9 0v.1a1.6 1.6 0 0 0 .98 1.48 1.6 1.6 0 0 0 1.78-.32l.06-.06a1.95 1.95 0 0 1 2.76 2.76l-.06.06a1.6 1.6 0 0 0-.32 1.78v.08a1.6 1.6 0 0 0 1.48.97h.15a1.95 1.95 0 0 1 0 3.9h-.1a1.6 1.6 0 0 0-1.48.98Z"
          fill={tint}
          fillOpacity={tintOpacity}
          stroke={stroke}
          strokeWidth={1.75}
          strokeLinejoin="round"
        />
        <Circle cx="12" cy="12" r="2.8" fill="#FFFFFF" stroke={stroke} strokeWidth={1.8} />
      </>
    ),

    percent: (
      <>
        <Rect x="3.5" y="3.5" width="17" height="17" rx="5" fill={tint} fillOpacity={tintOpacity} stroke={stroke} strokeWidth={sw} />
        <Line x1="15.5" y1="8.5" x2="8.5" y2="15.5" stroke={stroke} strokeWidth={2.1} strokeLinecap="round" />
        <Circle cx="9" cy="9" r="1.6" fill="none" stroke={stroke} strokeWidth={1.7} />
        <Circle cx="15" cy="15" r="1.6" fill="none" stroke={stroke} strokeWidth={1.7} />
      </>
    ),
  };

  return glyphs[name] || glyphs.home;
}

/**
 * DUMRI Official Clean Duotone Vector Icon System (Option 2 Standard)
 * Single source of truth via react-native-svg — renders 100% identically on Web, Android, and iOS.
 */
export function TabIcon({
  name,
  size = 20,
  color,
  focused = false,
  style,
  fill,
  duotoneFill,
}: TabIconProps) {
  const resolvedColor =
    typeof color === 'string' && color.trim()
      ? color
      : focused
      ? '#0F172A'
      : '#64748B';

  const tintColor = duotoneFill || (fill && fill !== 'none' ? fill : resolvedColor);
  const tintOpacity = fill && fill !== 'none' ? 0.35 : focused ? 0.28 : 0.18;

  return (
    <View
      style={[
        {
          width: size,
          height: size,
          alignItems: 'center',
          justifyContent: 'center',
        },
        style as any,
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {renderIconGeometry(name, {
          stroke: resolvedColor,
          tint: tintColor,
          tintOpacity,
          sw: 1.9,
          focused,
        })}
      </Svg>
    </View>
  );
}

export default TabIcon;
