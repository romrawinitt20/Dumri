import React from 'react';
import { Image, ImageSourcePropType, StyleProp, ImageStyle } from 'react-native';

export type TabIconName =
  | 'home'
  | 'scooter'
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
  | 'search';

const ICON_SOURCES: Record<TabIconName, ImageSourcePropType> = {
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
};

export interface TabIconProps {
  name: TabIconName;
  size?: number;
  color?: string;
  focused?: boolean;
  style?: StyleProp<ImageStyle>;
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
        style,
      ]}
      resizeMode="contain"
    />
  );
}

export default TabIcon;
