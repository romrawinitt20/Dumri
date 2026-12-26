import React from 'react';
import { View, Text, Image, StyleSheet, Platform, useWindowDimensions } from 'react-native';

/**
 * 3D Floating Multi-Dish Food Stage
 * Displays multiple delicious food plates/bowls floating in 3D space with responsive sizing
 * so iPhone screens keep text and food plates cleanly separated without overlap.
 */
export function HeroFood3DFloatingDishes() {
  const { width } = useWindowDimensions();
  const isCompactPhone = width < 480;

  if (isCompactPhone) {
    const stageWidth = Math.min(168, Math.max(138, Math.round(width * 0.41)));
    return (
      <View style={[styles.compactStage, { width: stageWidth }]}>
        <View style={styles.compactAmbientGlow} />

        {/* Dish 4 (Top Right): Sushi */}
        <View style={[styles.floatingDishWrap, { top: 4, right: 0, zIndex: 3, transform: [{ rotate: '10deg' }] }]}>
          <View style={[styles.plateRim, styles.compactRimSushi]}>
            <Image
              source={{
                uri: 'https://images.unsplash.com/photo-1579871494447-9811cf80d66c?q=80&w=400&auto=format&fit=crop',
              }}
              style={styles.dishImg}
              resizeMode="cover"
            />
          </View>
        </View>

        {/* Dish 2 (Top Left inside right stage): Noodle Soup */}
        <View style={[styles.floatingDishWrap, { top: 10, right: Math.min(82, stageWidth - 62), zIndex: 4, transform: [{ rotate: '6deg' }] }]}>
          <View style={[styles.plateRim, styles.compactRimMedium]}>
            <Image
              source={{
                uri: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400&auto=format&fit=crop',
              }}
              style={styles.dishImg}
              resizeMode="cover"
            />
          </View>
          <View style={styles.compactFreshBadge}>
            <Text style={styles.compactBadgeText}>ร้อนๆ</Text>
          </View>
        </View>

        {/* Dish 1 (Main Center Right): Somtam & Grilled Pork */}
        <View style={[styles.floatingDishWrap, { top: 36, right: 12, zIndex: 5, transform: [{ rotate: '-3deg' }] }]}>
          <View style={[styles.plateRim, styles.compactRimLarge]}>
            <Image
              source={{
                uri: 'https://images.unsplash.com/photo-1562565652-a0d8f0c59eb4?q=80&w=600&auto=format&fit=crop',
              }}
              style={styles.dishImg}
              resizeMode="cover"
            />
          </View>
        </View>

        {/* Dish 3 (Bottom Left inside right stage): Pad Thai */}
        <View style={[styles.floatingDishWrap, { bottom: 10, right: Math.min(76, stageWidth - 66), zIndex: 6, transform: [{ rotate: '-5deg' }] }]}>
          <View style={[styles.plateRim, styles.compactRimPadThai]}>
            <Image
              source={{
                uri: 'https://images.unsplash.com/photo-1559314809-0d155014e29e?q=80&w=400&auto=format&fit=crop',
              }}
              style={styles.dishImg}
              resizeMode="cover"
            />
          </View>
          <View style={styles.compactRatingBadge}>
            <Text style={styles.compactRatingText}>★ 4.9</Text>
          </View>
        </View>

        {/* Dish 5 (Bottom Right): Bubble Tea */}
        <View style={[styles.floatingDishWrap, { bottom: 8, right: 0, zIndex: 7, transform: [{ rotate: '-8deg' }] }]}>
          <View style={[styles.plateRim, styles.compactRimDrink]}>
            <Image
              source={{
                uri: 'https://images.unsplash.com/photo-1558857563-b371033873b8?q=80&w=400&auto=format&fit=crop',
              }}
              style={styles.dishImg}
              resizeMode="cover"
            />
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.stageContainer}>
      {/* Background 3D Depth Glow / Ambient Radial Shadow */}
      <View style={styles.ambientGlow} />

      {/* Dish 4 (Small - Top Right): Premium Sushi Platter (~62px) */}
      <View style={[styles.floatingDishWrap, styles.dish4Wrap]}>
        <View style={[styles.plateShadow, styles.shadowSmall]} />
        <View style={[styles.plateRim, styles.rimSmall]}>
          <Image
            source={{
              uri: 'https://images.unsplash.com/photo-1579871494447-9811cf80d66c?q=80&w=400&auto=format&fit=crop',
            }}
            style={styles.dishImg}
            resizeMode="cover"
          />
        </View>
      </View>

      {/* Dish 2 (Medium - Top Left): Hot Tom Yum / Noodle Soup Bowl (~82px) */}
      <View style={[styles.floatingDishWrap, styles.dish2Wrap]}>
        <View style={[styles.plateShadow, styles.shadowMedium]} />
        <View style={[styles.plateRim, styles.rimMedium]}>
          <Image
            source={{
              uri: 'https://images.unsplash.com/photo-1569718212165-3a8278d5f624?q=80&w=400&auto=format&fit=crop',
            }}
            style={styles.dishImg}
            resizeMode="cover"
          />
        </View>
        {/* Floating Steam/Fresh Badge */}
        <View style={styles.miniFreshBadge}>
          <Text style={styles.miniFreshBadgeText}>🔥 ร้อนๆ</Text>
        </View>
      </View>

      {/* Dish 1 (Hero Large - Center Right): Authentic Somtam & Grilled Pork (~114px) */}
      <View style={[styles.floatingDishWrap, styles.dish1Wrap]}>
        <View style={[styles.plateShadow, styles.shadowLarge]} />
        <View style={[styles.plateRim, styles.rimLarge]}>
          <Image
            source={{
              uri: 'https://images.unsplash.com/photo-1562565652-a0d8f0c59eb4?q=80&w=600&auto=format&fit=crop',
            }}
            style={styles.dishImg}
            resizeMode="cover"
          />
        </View>
        {/* Sparkle highlight */}
        <View style={styles.sparkleWrap}>
          <Text style={styles.sparkleText}>✨</Text>
        </View>
      </View>

      {/* Dish 3 (Medium - Bottom Left): Pad Thai with Fresh Shrimp (~86px) */}
      <View style={[styles.floatingDishWrap, styles.dish3Wrap]}>
        <View style={[styles.plateShadow, styles.shadowMediumPlus]} />
        <View style={[styles.plateRim, styles.rimMediumPlus]}>
          <Image
            source={{
              uri: 'https://images.unsplash.com/photo-1559314809-0d155014e29e?q=80&w=400&auto=format&fit=crop',
            }}
            style={styles.dishImg}
            resizeMode="cover"
          />
        </View>
        {/* 4.9 Rating Badge */}
        <View style={styles.miniRatingBadge}>
          <Text style={styles.miniRatingText}>⭐ 4.9</Text>
        </View>
      </View>

      {/* Dish 5 (Small - Bottom Right): Refreshing Bubble Tea / Drink (~56px) */}
      <View style={[styles.floatingDishWrap, styles.dish5Wrap]}>
        <View style={[styles.plateShadow, styles.shadowSmall]} />
        <View style={[styles.plateRim, styles.rimSmallest]}>
          <Image
            source={{
              uri: 'https://images.unsplash.com/photo-1558857563-b371033873b8?q=80&w=400&auto=format&fit=crop',
            }}
            style={styles.dishImg}
            resizeMode="cover"
          />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stageContainer: {
    width: 320,
    height: 184,
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'flex-end',
    overflow: 'visible',
  },
  ambientGlow: {
    position: 'absolute',
    width: 260,
    height: 260,
    borderRadius: 130,
    backgroundColor: 'rgba(245, 158, 11, 0.28)',
    right: -20,
    top: -35,
  },
  floatingDishWrap: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plateRim: {
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: '#FFFFFF',
  },
  dishImg: {
    width: '100%',
    height: '100%',
  },
  plateShadow: {
    position: 'absolute',
    backgroundColor: '#000000',
    opacity: 0.24,
    borderRadius: 999,
  },

  /* ------------------- Dish 1: Hero Large (145px) ------------------- */
  dish1Wrap: {
    top: 18,
    right: 48,
    zIndex: 5,
    transform: [{ rotate: '-3deg' }, { scale: 1.02 }],
  },
  rimLarge: {
    width: 145,
    height: 145,
    borderRadius: 72.5,
    borderWidth: 4,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.38,
    shadowRadius: 16,
    elevation: 10,
    ...(Platform.OS === 'web' && {
      boxShadow: '0 14px 28px rgba(0, 0, 0, 0.35), 0 4px 10px rgba(0,0,0,0.18)',
    }),
  },
  shadowLarge: {
    width: 135,
    height: 38,
    bottom: -12,
    ...(Platform.OS === 'web' && ({ filter: 'blur(9px)' } as any)),
  },

  /* ------------------- Dish 2: Medium Top Left (104px) ------------------- */
  dish2Wrap: {
    top: 4,
    right: 165,
    zIndex: 4,
    transform: [{ rotate: '8deg' }],
  },
  rimMedium: {
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 3.5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
    ...(Platform.OS === 'web' && {
      boxShadow: '0 10px 22px rgba(0, 0, 0, 0.3)',
    }),
  },
  shadowMedium: {
    width: 95,
    height: 28,
    bottom: -8,
    ...(Platform.OS === 'web' && ({ filter: 'blur(7px)' } as any)),
  },

  /* ------------------- Dish 3: Medium Bottom Left (110px) ------------------- */
  dish3Wrap: {
    bottom: 6,
    right: 155,
    zIndex: 6,
    transform: [{ rotate: '-6deg' }],
  },
  rimMediumPlus: {
    width: 110,
    height: 110,
    borderRadius: 55,
    borderWidth: 3.5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.32,
    shadowRadius: 14,
    elevation: 9,
    ...(Platform.OS === 'web' && {
      boxShadow: '0 12px 24px rgba(0, 0, 0, 0.32)',
    }),
  },
  shadowMediumPlus: {
    width: 100,
    height: 30,
    bottom: -10,
    ...(Platform.OS === 'web' && ({ filter: 'blur(8px)' } as any)),
  },

  /* ------------------- Dish 4: Small Top Right (82px) ------------------- */
  dish4Wrap: {
    top: -4,
    right: 4,
    zIndex: 3,
    transform: [{ rotate: '12deg' }],
  },
  rimSmall: {
    width: 82,
    height: 82,
    borderRadius: 41,
    borderWidth: 3,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.25,
    shadowRadius: 10,
    elevation: 6,
    ...(Platform.OS === 'web' && {
      boxShadow: '0 8px 18px rgba(0, 0, 0, 0.26)',
    }),
  },
  shadowSmall: {
    width: 74,
    height: 22,
    bottom: -6,
    ...(Platform.OS === 'web' && ({ filter: 'blur(6px)' } as any)),
  },

  /* ------------------- Dish 5: Smallest Bottom Right (74px) ------------------- */
  dish5Wrap: {
    bottom: 4,
    right: -4,
    zIndex: 7,
    transform: [{ rotate: '-10deg' }],
  },
  rimSmallest: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 3,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 11,
    elevation: 8,
    ...(Platform.OS === 'web' && {
      boxShadow: '0 9px 20px rgba(0, 0, 0, 0.28)',
    }),
  },

  /* ------------------- 3D Badges & Sparkles ------------------- */
  miniFreshBadge: {
    position: 'absolute',
    top: -8,
    left: -10,
    backgroundColor: '#DC2626',
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.28,
    shadowRadius: 4,
    elevation: 5,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  miniFreshBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  miniRatingBadge: {
    position: 'absolute',
    bottom: -6,
    right: -6,
    backgroundColor: '#18181B',
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.32,
    shadowRadius: 5,
    elevation: 6,
    borderWidth: 1.5,
    borderColor: '#FACC15',
  },
  miniRatingText: {
    color: '#FACC15',
    fontSize: 11,
    fontWeight: '800',
  },
  sparkleWrap: {
    position: 'absolute',
    top: -10,
    right: 18,
    zIndex: 8,
  },
  sparkleText: {
    fontSize: 18,
  },

  /* ------------------- Compact iPhone / Narrow Mobile Stage ------------------- */
  compactStage: {
    height: 162,
    position: 'relative',
    justifyContent: 'center',
    alignItems: 'flex-end',
    overflow: 'hidden',
  },
  compactAmbientGlow: {
    position: 'absolute',
    width: 150,
    height: 150,
    borderRadius: 75,
    backgroundColor: 'rgba(245, 158, 11, 0.24)',
    right: -12,
    top: 6,
  },
  compactRimLarge: {
    width: 88,
    height: 88,
    borderRadius: 44,
    borderWidth: 3,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.26,
    shadowRadius: 8,
    elevation: 6,
  },
  compactRimMedium: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 2.5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.22,
    shadowRadius: 7,
    elevation: 5,
  },
  compactRimPadThai: {
    width: 64,
    height: 64,
    borderRadius: 32,
    borderWidth: 2.5,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.24,
    shadowRadius: 7,
    elevation: 5,
  },
  compactRimSushi: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 6,
    elevation: 4,
  },
  compactRimDrink: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 2,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 4,
  },
  compactFreshBadge: {
    position: 'absolute',
    top: -4,
    right: -6,
    backgroundColor: '#DC2626',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#FFFFFF',
    elevation: 5,
  },
  compactBadgeText: {
    color: '#FFFFFF',
    fontSize: 9.5,
    fontWeight: '800',
  },
  compactRatingBadge: {
    position: 'absolute',
    bottom: -4,
    right: -4,
    backgroundColor: '#18181B',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: '#FACC15',
    elevation: 5,
  },
  compactRatingText: {
    color: '#FACC15',
    fontSize: 9.5,
    fontWeight: '800',
  },
});
