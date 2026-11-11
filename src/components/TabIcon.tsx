import React from 'react';
import { Platform, View, Image, ImageSourcePropType, StyleProp, ImageStyle, ViewStyle } from 'react-native';

export type TabIconName =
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
  | 'mapPin'
  | 'check'
  | 'close'
  | 'edit'
  | 'shield'
  | 'book'
  | 'info';

const ICON_SOURCES: Partial<Record<TabIconName, ImageSourcePropType>> = {
  home: require('../assets/home-white.png'),
  scooter: require('../assets/icons/scooter.png'),
  navigation: require('../assets/icons/navigation.png'),
  wallet: require('../assets/icons/wallet.png'),
  cart: require('../assets/icons/cart.png'),
  orders: require('../assets/icons/orders.png'),
  user: require('../assets/icons/user.png'),
  shop: require('../assets/icons/shop.png'),
  bell: require('../assets/icons/bell.png'),
  menu: require('../assets/icons/menu.png'),
  chart: require('../assets/icons/chart.png'),
  star: require('../assets/icons/star.png'),
  search: require('../assets/icons/search.png'),
  refresh: require('../assets/icons/refresh.png'),
};

const SVG_PATHS: Record<TabIconName, React.ReactNode> = {
  // Delivery Motorbike with Delivery Box (unmistakable rider delivery bike)
  scooter: (
    <>
      <circle cx="5" cy="16" r="3" />
      <circle cx="19" cy="16" r="3" />
      <path d="M5 16h4l3-5h4l2 5" />
      <path d="M16 11l1-6h2" />
      <rect x="3" y="7" width="5" height="5" rx="1" />
    </>
  ),
  // Delivery Car (for large orders / rainy weather)
  car: (
    <>
      <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
      <circle cx="7" cy="17" r="2" />
      <path d="M9 17h6" />
      <circle cx="17" cy="17" r="2" />
    </>
  ),
  // Location Map Pin (universal symbol for delivery destination / active route)
  navigation: (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  // Folded Leather Wallet with Clasp
  wallet: (
    <>
      <path d="M21 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2" />
      <path d="M16 12h5a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-5a2 2 0 0 1-2-2v0a2 2 0 0 1 2-2Z" />
      <circle cx="18" cy="14" r="1" fill="currentColor" />
    </>
  ),
  home: (
    <>
      <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <polyline points="9 22 9 12 15 12 15 22" />
    </>
  ),
  cart: (
    <>
      <circle cx="8" cy="21" r="1" />
      <circle cx="19" cy="21" r="1" />
      <path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12" />
    </>
  ),
  orders: (
    <>
      <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
      <rect x="8" y="2" width="8" height="4" rx="1" ry="1" />
      <path d="M9 12h6M9 16h6" />
    </>
  ),
  user: (
    <>
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </>
  ),
  shop: (
    <>
      <path d="m2 7 4.41-4.41A2 2 0 0 1 7.83 2h8.34a2 2 0 0 1 1.42.59L22 7" />
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <path d="M15 22v-4a2 2 0 0 0-2-2h-2a2 2 0 0 0-2 2v4" />
      <path d="M2 7h20" />
    </>
  ),
  bell: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </>
  ),
  menu: (
    <>
      <path d="M18 2v20" />
      <path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" />
      <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" />
      <path d="M7 2v20" />
    </>
  ),
  chart: (
    <>
      <line x1="18" x2="18" y1="20" y2="4" />
      <line x1="12" x2="12" y1="20" y2="10" />
      <line x1="6" x2="6" y1="20" y2="15" />
      <line x1="3" x2="21" y1="20" y2="20" />
    </>
  ),
  star: (
    <>
      <polygon
        points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1"
      />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <line x1="21" x2="16.65" y1="21" y2="16.65" />
    </>
  ),
  refresh: (
    <>
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 21h5v-5" />
    </>
  ),
  phone: (
    <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
  ),
  card: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <line x1="2" y1="10" x2="22" y2="10" />
    </>
  ),
  license: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="9" cy="10" r="2" />
      <line x1="14" y1="9" x2="18" y2="9" />
      <line x1="14" y1="12" x2="18" y2="12" />
      <line x1="7" y1="16" x2="17" y2="16" />
    </>
  ),
  bank: (
    <>
      <line x1="3" y1="21" x2="21" y2="21" />
      <line x1="6" y1="18" x2="6" y2="10" />
      <line x1="10" y1="18" x2="10" y2="10" />
      <line x1="14" y1="18" x2="14" y2="10" />
      <line x1="18" y1="18" x2="18" y2="10" />
      <polygon points="12 2 20 6 4 6" />
      <line x1="2" y1="6" x2="22" y2="6" />
    </>
  ),
  camera: (
    <>
      <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
      <circle cx="12" cy="13" r="4" />
    </>
  ),
  mapPin: (
    <>
      <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  check: (
    <polyline points="20 6 9 17 4 12" />
  ),
  close: (
    <>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </>
  ),
  edit: (
    <>
      <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
      <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
    </>
  ),
  shield: (
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  ),
  book: (
    <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </>
  ),
};

export interface TabIconProps {
  name: TabIconName;
  size?: number;
  color?: string;
  focused?: boolean;
  style?: StyleProp<ViewStyle | ImageStyle>;
}

export function TabIcon({
  name,
  size = 20,
  color,
  focused = false,
  style,
}: TabIconProps) {
  // White tone theme: Focused is pure white #FFFFFF, inactive is muted gray #71717A
  const resolvedColor = color || (focused ? '#FFFFFF' : '#71717A');

  if (Platform.OS === 'web') {
    const svgContent = SVG_PATHS[name] || SVG_PATHS.home;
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
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          stroke={resolvedColor}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{ display: 'block', color: resolvedColor }}
        >
          {svgContent}
        </svg>
      </View>
    );
  }

  // Native mobile fallback
  const source = ICON_SOURCES[name] || ICON_SOURCES.home;
  return (
    <Image
      source={source}
      style={[
        {
          width: size,
          height: size,
          tintColor: resolvedColor,
        },
        style as any,
      ]}
      resizeMode="contain"
    />
  );
}

export default TabIcon;
