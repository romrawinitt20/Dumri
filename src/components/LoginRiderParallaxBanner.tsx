import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Image,
  LayoutChangeEvent,
  Platform,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import {
  APPROACH_DURATION_MS,
  BANNER_HEIGHT,
  DEPART_DURATION_MS,
  RIDER_HEIGHT,
  RIDER_WIDTH,
  STREET_LOOP_DURATION_MS,
  STREET_SCROLL_DISTANCE,
  STREET_TILE_OVERLAP,
  STREET_TILE_WIDTH,
  THUMBS_UP_DURATION_MS,
  THUMBS_UP_HOLD_MS,
  THUMBS_UP_LOWER_MS,
  THUMBS_UP_RAISE_MS,
  buildCoinDropConfigs,
  getRiderWaypoints,
} from '../utils/loginRiderAnimation';
import {
  PIXEL_COIN_GRID_SIZE,
  PIXEL_COIN_RECTS,
  PIXEL_FRONT_WHEEL_GRID_X,
  PIXEL_REAR_WHEEL_GRID_X,
  PIXEL_ROBOT_GRID_H,
  PIXEL_ROBOT_GRID_W,
  PIXEL_ROBOT_RECTS_NORMAL,
  PIXEL_ROBOT_RECTS_THUMBSUP,
  PIXEL_WHEEL_GRID_Y,
} from '../utils/pixelRobotSprites';

const LOGIN_STREET_PARALLAX = require('../../assets/images/login-street-pixel-robot.jpg');
const LOGIN_RIDER_SPRITE = require('../../assets/images/login-rider-pixel-robot.png');
const LOGIN_RIDER_THUMBSUP_SPRITE = require('../../assets/images/login-rider-pixel-robot-thumbsup.png');
const DUMRI_COIN_GOLD_SPRITE = require('../../assets/images/dumri-coin-gold-pixel.png');

// Exact wheel center positions inside RIDER_WIDTH x RIDER_HEIGHT (from 96x54 hi-res pixel-art grid)
const PIXEL_UNIT_X = RIDER_WIDTH / PIXEL_ROBOT_GRID_W;
const PIXEL_UNIT_Y = RIDER_HEIGHT / PIXEL_ROBOT_GRID_H;
const REAR_WHEEL_CX = PIXEL_REAR_WHEEL_GRID_X * PIXEL_UNIT_X;
const FRONT_WHEEL_CX = PIXEL_FRONT_WHEEL_GRID_X * PIXEL_UNIT_X;
const WHEEL_CY = PIXEL_WHEEL_GRID_Y * PIXEL_UNIT_Y;
const SPOKE_SIZE = Math.round(6.6 * PIXEL_UNIT_X);

const COIN_SLOT_COUNT = 6;

export interface LoginRiderParallaxBannerProps {
  style?: StyleProp<ViewStyle>;
}

/**
 * Animated 16-bit Pixel Art Robot Rider Banner placed directly above the Login role tabs.
 *
 * Design approved by Founder (Option 1 — 16-bit Pixel Art Robot Rider):
 * - Seamless 16-bit pixel-art Thai neighborhood street (`login-street-pixel-robot.jpg`) scrolling
 *   smoothly right-to-left with 2px tile overlap (`STREET_TILE_OVERLAP`).
 * - Chibi yellow delivery robot with smiling glowing cyan LED eyes cruising left-to-right on a
 *   16-bit yellow scooter with DUMRI 'D' delivery box, scattering crisp pixel 24K Gold DUMRI coins.
 * - Near center stage, the robot slows smoothly for exactly 1.0 second (`THUMBS_UP_DURATION_MS`),
 *   keeping the left arm safely on the handlebar while raising a pixel Thumbs-Up with happy `^ ^`
 *   LED eyes and golden pixel sparkles.
 * - Cross-platform 60 FPS (`useNativeDriver` on iOS/Android): `shapeRendering="crispEdges"` pixel
 *   SVGs on Web + matching nearest-neighbor transparent PNG sprites (`login-rider-pixel-robot.png`,
 *   `login-rider-pixel-robot-thumbsup.png`, `dumri-coin-gold-pixel.png`) on Native.
 */
export function LoginRiderParallaxBanner({ style }: LoginRiderParallaxBannerProps) {
  const [bannerWidth, setBannerWidth] = useState<number>(380);

  const streetAnim = useRef(new Animated.Value(0)).current;
  const riderXAnim = useRef(new Animated.Value(-RIDER_WIDTH - 12)).current;
  const thumbsUpAnim = useRef(new Animated.Value(0)).current;
  const wheelAnim = useRef(new Animated.Value(0)).current;
  const bounceAnim = useRef(new Animated.Value(0)).current;
  const puffAnim = useRef(new Animated.Value(0)).current;
  const windAnim = useRef(new Animated.Value(0)).current;
  const lampAnim = useRef(new Animated.Value(0)).current;

  const coinAnims = useRef(
    Array.from({ length: COIN_SLOT_COUNT }, () => ({
      x: new Animated.Value(-40),
      y: new Animated.Value(76),
      opacity: new Animated.Value(0),
      scaleX: new Animated.Value(1),
    }))
  ).current;

  const useNative = Platform.OS !== 'web';
  const coinConfigs = useMemo(() => buildCoinDropConfigs(bannerWidth), [bannerWidth]);

  useEffect(() => {
    const streetLoop = Animated.loop(
      Animated.timing(streetAnim, {
        toValue: 1,
        duration: STREET_LOOP_DURATION_MS,
        easing: Easing.linear,
        useNativeDriver: useNative,
      })
    );

    const wheelLoop = Animated.loop(
      Animated.timing(wheelAnim, {
        toValue: 1,
        duration: 360,
        easing: Easing.linear,
        useNativeDriver: useNative,
      })
    );

    const bounceLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(bounceAnim, {
          toValue: 1,
          duration: 160,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
        Animated.timing(bounceAnim, {
          toValue: 0,
          duration: 160,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: useNative,
        }),
      ])
    );

    const puffLoop = Animated.loop(
      Animated.timing(puffAnim, {
        toValue: 1,
        duration: 620,
        easing: Easing.out(Easing.quad),
        useNativeDriver: useNative,
      })
    );

    const windLoop = Animated.loop(
      Animated.timing(windAnim, {
        toValue: 1,
        duration: 650,
        easing: Easing.linear,
        useNativeDriver: useNative,
      })
    );

    const lampLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(lampAnim, {
          toValue: 1,
          duration: 420,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: useNative,
        }),
        Animated.timing(lampAnim, {
          toValue: 0,
          duration: 420,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: useNative,
        }),
      ])
    );

    streetLoop.start();
    wheelLoop.start();
    bounceLoop.start();
    puffLoop.start();
    windLoop.start();
    lampLoop.start();

    return () => {
      streetLoop.stop();
      wheelLoop.stop();
      bounceLoop.stop();
      puffLoop.stop();
      windLoop.stop();
      lampLoop.stop();
    };
  }, [bounceAnim, lampAnim, puffAnim, streetAnim, useNative, wheelAnim, windAnim]);

  useEffect(() => {
    const { startX, centerX, holdEndX, endX } = getRiderWaypoints(bannerWidth);

    riderXAnim.setValue(startX);
    thumbsUpAnim.setValue(0);
    coinAnims.forEach((slot, i) => {
      const cfg = coinConfigs[i];
      slot.x.setValue(cfg ? cfg.spawnX : -40);
      slot.y.setValue(cfg ? cfg.spawnY : 76);
      slot.opacity.setValue(0);
      slot.scaleX.setValue(1);
    });

    // Track 1: Rider horizontal motion (Approach -> 1.0s gentle slow glide -> Depart)
    const riderXSeq = Animated.sequence([
      Animated.timing(riderXAnim, {
        toValue: startX,
        duration: 0,
        useNativeDriver: useNative,
      }),
      Animated.timing(riderXAnim, {
        toValue: centerX,
        duration: APPROACH_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.timing(riderXAnim, {
        toValue: holdEndX,
        duration: THUMBS_UP_DURATION_MS,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: useNative,
      }),
      Animated.timing(riderXAnim, {
        toValue: endX,
        duration: DEPART_DURATION_MS,
        easing: Easing.in(Easing.quad),
        useNativeDriver: useNative,
      }),
    ]);

    // Track 2: Synchronized 1.0s Thumbs-Up gesture (140ms raise + 720ms hold + 140ms lower = 1000ms)
    const thumbsUpSeq = Animated.sequence([
      Animated.timing(thumbsUpAnim, {
        toValue: 0,
        duration: 0,
        useNativeDriver: useNative,
      }),
      Animated.delay(APPROACH_DURATION_MS),
      Animated.timing(thumbsUpAnim, {
        toValue: 1,
        duration: THUMBS_UP_RAISE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.delay(THUMBS_UP_HOLD_MS),
      Animated.timing(thumbsUpAnim, {
        toValue: 0,
        duration: THUMBS_UP_LOWER_MS,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: useNative,
      }),
      Animated.delay(DEPART_DURATION_MS),
    ]);

    // Track 3..8: Synchronized 24K Gold Dumri Coins dropping & bouncing along the road
    const coinTracks = coinConfigs.map((cfg, idx) => {
      const slot = coinAnims[idx];
      const driftVisibleMs = Math.round(cfg.driftDurationMs * 0.72);
      const driftFadeMs = Math.max(120, cfg.driftDurationMs - driftVisibleMs);
      const driftMidMs = Math.round(cfg.driftDurationMs * 0.5);

      return Animated.sequence([
        Animated.parallel([
          Animated.timing(slot.x, { toValue: cfg.spawnX, duration: 0, useNativeDriver: useNative }),
          Animated.timing(slot.y, { toValue: cfg.spawnY, duration: 0, useNativeDriver: useNative }),
          Animated.timing(slot.opacity, { toValue: 0, duration: 0, useNativeDriver: useNative }),
          Animated.timing(slot.scaleX, { toValue: 1, duration: 0, useNativeDriver: useNative }),
        ]),
        Animated.delay(cfg.spawnDelayMs),
        // Soft upward arc out from rear delivery box
        Animated.parallel([
          Animated.timing(slot.x, {
            toValue: cfg.apexX,
            duration: cfg.riseDurationMs,
            easing: Easing.out(Easing.quad),
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.y, {
            toValue: cfg.apexY,
            duration: cfg.riseDurationMs,
            easing: Easing.out(Easing.quad),
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.opacity, {
            toValue: 1,
            duration: Math.round(cfg.riseDurationMs * 0.65),
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.scaleX, {
            toValue: 0.72,
            duration: cfg.riseDurationMs,
            useNativeDriver: useNative,
          }),
        ]),
        // Fall onto asphalt road
        Animated.parallel([
          Animated.timing(slot.x, {
            toValue: cfg.landX,
            duration: cfg.fallDurationMs,
            easing: Easing.linear,
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.y, {
            toValue: cfg.floorY,
            duration: cfg.fallDurationMs,
            easing: Easing.in(Easing.quad),
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.scaleX, {
            toValue: 1,
            duration: cfg.fallDurationMs,
            useNativeDriver: useNative,
          }),
        ]),
        // Delicate golden bounce up
        Animated.parallel([
          Animated.timing(slot.x, {
            toValue: cfg.bounceX,
            duration: cfg.bounceUpDurationMs,
            easing: Easing.linear,
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.y, {
            toValue: cfg.bouncePeakY,
            duration: cfg.bounceUpDurationMs,
            easing: Easing.out(Easing.quad),
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.scaleX, {
            toValue: 0.82,
            duration: cfg.bounceUpDurationMs,
            useNativeDriver: useNative,
          }),
        ]),
        // Settle cleanly onto asphalt
        Animated.parallel([
          Animated.timing(slot.x, {
            toValue: cfg.settleX,
            duration: cfg.bounceDownDurationMs,
            easing: Easing.linear,
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.y, {
            toValue: cfg.floorY,
            duration: cfg.bounceDownDurationMs,
            easing: Easing.in(Easing.quad),
            useNativeDriver: useNative,
          }),
          Animated.timing(slot.scaleX, {
            toValue: 1,
            duration: cfg.bounceDownDurationMs,
            useNativeDriver: useNative,
          }),
        ]),
        // Drift leftward at road speed with subtle golden glint, then fade smoothly
        Animated.parallel([
          Animated.timing(slot.x, {
            toValue: cfg.driftEndX,
            duration: cfg.driftDurationMs,
            easing: Easing.linear,
            useNativeDriver: useNative,
          }),
          Animated.sequence([
            Animated.timing(slot.scaleX, {
              toValue: 0.84,
              duration: driftMidMs,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: useNative,
            }),
            Animated.timing(slot.scaleX, {
              toValue: 1,
              duration: cfg.driftDurationMs - driftMidMs,
              easing: Easing.inOut(Easing.sin),
              useNativeDriver: useNative,
            }),
          ]),
          Animated.sequence([
            Animated.delay(driftVisibleMs),
            Animated.timing(slot.opacity, {
              toValue: 0,
              duration: driftFadeMs,
              easing: Easing.out(Easing.quad),
              useNativeDriver: useNative,
            }),
          ]),
        ]),
        ...(cfg.tailDelayMs > 0 ? [Animated.delay(cfg.tailDelayMs)] : []),
      ]);
    });

    const masterLoop = Animated.loop(
      Animated.parallel([riderXSeq, thumbsUpSeq, ...coinTracks])
    );

    masterLoop.start();
    return () => {
      masterLoop.stop();
    };
  }, [bannerWidth, coinAnims, coinConfigs, riderXAnim, thumbsUpAnim, useNative]);

  const handleLayout = (e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    if (w > 120 && Math.abs(w - bannerWidth) > 4) {
      setBannerWidth(w);
    }
  };

  const streetTranslateX = streetAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -STREET_SCROLL_DISTANCE],
  });

  const wheelRotate = wheelAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const bounceTranslateY = bounceAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.4, -1.6],
  });

  const bounceRotate = bounceAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0.35deg', '-0.5deg'],
  });

  const normalPoseOpacity = thumbsUpAnim.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [1, 0.2, 0],
  });

  const thumbsPoseOpacity = thumbsUpAnim.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [0, 0.85, 1],
  });

  const windDampOpacity = thumbsUpAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.16],
  });

  const puffTranslateX = puffAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -28],
  });
  const puffTranslateY = puffAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -8],
  });
  const puffScale = puffAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.55, 1.55],
  });
  const puffOpacity = puffAnim.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0.65, 0.5, 0],
  });

  const windTranslateX = windAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [14, -56],
  });
  const windOpacity = windAnim.interpolate({
    inputRange: [0, 0.2, 0.8, 1],
    outputRange: [0, 0.9, 0.6, 0],
  });

  const lampOpacity = lampAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.28, 0.52],
  });

  const renderSpinningSpokes = (cx: number) => (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.spokeOverlay,
        {
          left: cx - SPOKE_SIZE / 2,
          top: WHEEL_CY - SPOKE_SIZE / 2,
          width: SPOKE_SIZE,
          height: SPOKE_SIZE,
          transform: [{ rotate: wheelRotate }],
        },
      ]}
    >
      <View style={styles.spokeBarH} />
      <View style={styles.spokeBarV} />
      <View style={[styles.spokeBarH, styles.spokeDiag1]} />
      <View style={[styles.spokeBarH, styles.spokeDiag2]} />
      <View style={styles.wheelHubDot} />
    </Animated.View>
  );

  const renderWebRiderSvg = (mode: 'normal' | 'thumbsup') => {
    const rects = mode === 'thumbsup' ? PIXEL_ROBOT_RECTS_THUMBSUP : PIXEL_ROBOT_RECTS_NORMAL;
    return (
      <svg
        viewBox={`0 0 ${PIXEL_ROBOT_GRID_W} ${PIXEL_ROBOT_GRID_H}`}
        width={RIDER_WIDTH}
        height={RIDER_HEIGHT}
        shapeRendering="crispEdges"
        style={{ display: 'block', overflow: 'visible', imageRendering: 'pixelated' }}
      >
        {rects.map((r, idx) => (
          <rect
            key={`${mode}_${idx}`}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            fill={r.fill}
            fillOpacity={r.opacity}
          />
        ))}
      </svg>
    );
  };

  const renderGoldDumriCoin = (size: number, id: number) => {
    if (Platform.OS !== 'web') {
      return (
        <Image
          source={DUMRI_COIN_GOLD_SPRITE}
          style={{ width: size, height: size }}
          resizeMode="contain"
        />
      );
    }

    return (
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${PIXEL_COIN_GRID_SIZE} ${PIXEL_COIN_GRID_SIZE}`}
        shapeRendering="crispEdges"
        style={{
          display: 'block',
          imageRendering: 'pixelated',
          filter: 'drop-shadow(0 1px 0 rgba(15, 23, 42, 0.45))',
        }}
      >
        {PIXEL_COIN_RECTS.map((r, idx) => (
          <rect
            key={`coin_${id}_${idx}`}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            fill={r.fill}
          />
        ))}
      </svg>
    );
  };

  const webPixelStyle = Platform.OS === 'web' ? ({ imageRendering: 'pixelated' } as any) : undefined;

  return (
    <View
      style={[styles.bannerContainer, style]}
      onLayout={handleLayout}
      accessibilityRole="image"
      accessibilityLabel="หุ่นยนต์ไรเดอร์ดำริสไตล์เกมพิกเซล 16-bit ขับมอเตอร์ไซค์สีเหลืองพร้อมเหรียญดำริสีทองและชูนิ้วโป้งยอดเยี่ยม"
    >
      {/* LAYER 1: 16-bit Pixel Art Thai Neighborhood Street Parallax (2px overlap removes center seam) */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.streetTrack,
          { transform: [{ translateX: streetTranslateX }] },
        ]}
      >
        <Image
          source={LOGIN_STREET_PARALLAX}
          style={[styles.streetTile, webPixelStyle]}
          resizeMode="cover"
        />
        <Image
          source={LOGIN_STREET_PARALLAX}
          style={[styles.streetTile, styles.streetTileOverlap, webPixelStyle]}
          resizeMode="cover"
        />
        <Image
          source={LOGIN_STREET_PARALLAX}
          style={[styles.streetTile, styles.streetTileOverlap, webPixelStyle]}
          resizeMode="cover"
        />
      </Animated.View>

      {/* Soft top daylight mist blending smoothly into pure white Login header */}
      <View pointerEvents="none" style={styles.topWhiteFade} />

      {/* LAYER 2: Small 24K Gold DUMRI Coins gently dropping & bouncing along the road */}
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {coinConfigs.map((cfg, idx) => {
          const slot = coinAnims[idx];
          return (
            <Animated.View
              key={cfg.id}
              pointerEvents="none"
              style={[
                styles.coinCarrier,
                {
                  width: cfg.size,
                  height: cfg.size,
                  opacity: slot.opacity,
                  transform: [
                    { translateX: slot.x },
                    { translateY: slot.y },
                    { scaleX: slot.scaleX },
                  ],
                },
              ]}
            >
              {renderGoldDumriCoin(cfg.size, cfg.id)}
            </Animated.View>
          );
        })}
      </View>

      {/* LAYER 3: DUMRI Yellow-Motorcycle Rider Cruising Left -> Right + 1s Thumbs-Up */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.riderCarrier,
          { transform: [{ translateX: riderXAnim }] },
        ]}
      >
        {/* Ground shadow directly on asphalt road */}
        <View style={styles.groundShadow} />

        {/* Aerodynamic speed wind streaks (softly fade during 1s thumbs-up slow-down) */}
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: windDampOpacity }]}>
          <Animated.View
            style={[
              styles.windLine,
              styles.windLineTop,
              { opacity: windOpacity, transform: [{ translateX: windTranslateX }] },
            ]}
          />
          <Animated.View
            style={[
              styles.windLine,
              styles.windLineMid,
              { opacity: windOpacity, transform: [{ translateX: windTranslateX }] },
            ]}
          />
          <Animated.View
            style={[
              styles.windLine,
              styles.windLineBot,
              { opacity: windOpacity, transform: [{ translateX: windTranslateX }] },
            ]}
          />
        </Animated.View>

        {/* Subtle exhaust puffs behind muffler */}
        <Animated.View
          style={[
            styles.exhaustPuff,
            {
              opacity: puffOpacity,
              transform: [
                { translateX: puffTranslateX },
                { translateY: puffTranslateY },
                { scale: puffScale },
              ],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.exhaustPuffSmall,
            {
              opacity: puffOpacity,
              transform: [
                { translateX: puffTranslateX },
                { translateY: puffTranslateY },
                { scale: puffScale },
              ],
            },
          ]}
        />

        {/* Glowing LED headlight beam ahead of front cowl (Native soft beam; Web renders tapered SVG cone) */}
        {Platform.OS !== 'web' && (
          <Animated.View style={[styles.headlightBeam, { opacity: lampOpacity }]} />
        )}

        {/* Bouncing Motorcycle + Rider Character (Normal <-> 1.0s Thumbs-Up smooth crossfade) */}
        <Animated.View
          style={[
            styles.riderVisualWrap,
            {
              transform: [
                { translateY: bounceTranslateY },
                { rotate: bounceRotate },
              ],
            },
          ]}
        >
          {/* Normal Riding Pose */}
          <Animated.View
            pointerEvents="none"
            style={[styles.poseLayer, { opacity: normalPoseOpacity }]}
          >
            {Platform.OS === 'web' ? (
              renderWebRiderSvg('normal')
            ) : (
              <Image
                source={LOGIN_RIDER_SPRITE}
                style={{ width: RIDER_WIDTH, height: RIDER_HEIGHT }}
                resizeMode="contain"
              />
            )}
          </Animated.View>

          {/* 1.0s Thumbs-Up Pose */}
          <Animated.View
            pointerEvents="none"
            style={[styles.poseLayer, { opacity: thumbsPoseOpacity }]}
          >
            {Platform.OS === 'web' ? (
              renderWebRiderSvg('thumbsup')
            ) : (
              <Image
                source={LOGIN_RIDER_THUMBSUP_SPRITE}
                style={{ width: RIDER_WIDTH, height: RIDER_HEIGHT }}
                resizeMode="contain"
              />
            )}
          </Animated.View>

          {/* Unified Cross-Platform Rotating Alloy Spokes on Rear & Front Wheels */}
          {renderSpinningSpokes(REAR_WHEEL_CX)}
          {renderSpinningSpokes(FRONT_WHEEL_CX)}
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  bannerContainer: {
    width: '100%',
    height: BANNER_HEIGHT,
    borderRadius: 14,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    backgroundColor: '#F1F5F9',
    marginBottom: 16,
    position: 'relative',
  },
  streetTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: STREET_TILE_WIDTH * 3 - STREET_TILE_OVERLAP * 2,
    height: BANNER_HEIGHT,
    flexDirection: 'row',
  },
  streetTile: {
    width: STREET_TILE_WIDTH,
    height: BANNER_HEIGHT,
  },
  streetTileOverlap: {
    marginLeft: -STREET_TILE_OVERLAP,
  },
  topWhiteFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 12,
    backgroundColor: 'rgba(255, 255, 255, 0.32)',
  },
  coinCarrier: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  riderCarrier: {
    position: 'absolute',
    bottom: 4,
    left: 0,
    width: RIDER_WIDTH,
    height: RIDER_HEIGHT,
  },
  riderVisualWrap: {
    width: RIDER_WIDTH,
    height: RIDER_HEIGHT,
    position: 'relative',
  },
  poseLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: RIDER_WIDTH,
    height: RIDER_HEIGHT,
  },
  groundShadow: {
    position: 'absolute',
    bottom: 1,
    left: 30,
    width: 98,
    height: 5,
    borderRadius: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.34)',
  },
  windLine: {
    position: 'absolute',
    height: 2,
    borderRadius: 0,
  },
  windLineTop: {
    top: 17,
    left: -14,
    width: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.90)',
  },
  windLineMid: {
    top: 34,
    left: -20,
    width: 28,
    backgroundColor: 'rgba(250, 204, 21, 0.88)',
  },
  windLineBot: {
    top: 50,
    left: -10,
    width: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.80)',
  },
  exhaustPuff: {
    position: 'absolute',
    bottom: 15,
    left: 10,
    width: 7,
    height: 7,
    borderRadius: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.82)',
  },
  exhaustPuffSmall: {
    position: 'absolute',
    bottom: 13,
    left: 4,
    width: 5,
    height: 5,
    borderRadius: 0,
    backgroundColor: 'rgba(226, 232, 240, 0.80)',
  },
  headlightBeam: {
    position: 'absolute',
    top: 26,
    right: -12,
    width: 48,
    height: 22,
    borderTopRightRadius: 14,
    borderBottomRightRadius: 14,
    borderTopLeftRadius: 3,
    borderBottomLeftRadius: 3,
    backgroundColor: 'rgba(254, 240, 138, 0.65)',
  },
  spokeOverlay: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spokeBarH: {
    position: 'absolute',
    width: '100%',
    height: 1.4,
    backgroundColor: '#E2E8F0',
    borderRadius: 1,
  },
  spokeBarV: {
    position: 'absolute',
    height: '100%',
    width: 1.4,
    backgroundColor: '#E2E8F0',
    borderRadius: 1,
  },
  spokeDiag1: {
    transform: [{ rotate: '45deg' }],
    backgroundColor: '#CBD5E1',
    height: 1.1,
  },
  spokeDiag2: {
    transform: [{ rotate: '-45deg' }],
    backgroundColor: '#CBD5E1',
    height: 1.1,
  },
  wheelHubDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#FACC15',
  },
});
