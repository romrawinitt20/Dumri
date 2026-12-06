/**
 * Pure deterministic animation geometry & timeline helpers for LoginRiderParallaxBanner.
 *
 * Visual story approved by Founder (Option 1 — clean, zero text overlays, original street):
 * 1. Approach (0 -> 1950ms): Rider cruises in from left to center stage while scattering
 *    small 24K Gold DUMRI Lotus coins gently along the road.
 * 2. Thumbs-Up Hold (1950 -> 2950ms, exact 1000ms): Rider slows smoothly near center,
 *    keeps left hand safely on handlebar, raises right hand in a warm Thumbs-Up gesture
 *    with subtle golden sparkles, and nods gently.
 * 3. Depart (2950 -> 5400ms): Rider lowers hand back to grip and accelerates smoothly off
 *    to the right while scattering a final few golden coins along the road.
 */

export const BANNER_HEIGHT = 128;
export const STREET_ASPECT = 1280 / 357;
export const STREET_TILE_WIDTH = Math.round(BANNER_HEIGHT * STREET_ASPECT); // 459px
/** 2px overlap eliminates the thin vertical white seam where Tile 1 meets Tile 2 */
export const STREET_TILE_OVERLAP = 2;
export const STREET_SCROLL_DISTANCE = STREET_TILE_WIDTH - STREET_TILE_OVERLAP; // 457px
export const STREET_LOOP_DURATION_MS = 9500;
export const STREET_PX_PER_SEC = STREET_SCROLL_DISTANCE / (STREET_LOOP_DURATION_MS / 1000);

export const RIDER_WIDTH = 168;
export const RIDER_HEIGHT = Math.round((RIDER_WIDTH * 54) / 96); // 95px (exact 96x54 pixel-art ratio)
export const RIDER_SCALE = RIDER_WIDTH / 190;

export const APPROACH_DURATION_MS = 1950;
export const THUMBS_UP_RAISE_MS = 140;
export const THUMBS_UP_HOLD_MS = 720;
export const THUMBS_UP_LOWER_MS = 140;
export const THUMBS_UP_DURATION_MS =
  THUMBS_UP_RAISE_MS + THUMBS_UP_HOLD_MS + THUMBS_UP_LOWER_MS; // 1000ms exact
export const DEPART_DURATION_MS = 2450;
export const CYCLE_DURATION_MS =
  APPROACH_DURATION_MS + THUMBS_UP_DURATION_MS + DEPART_DURATION_MS; // 5400ms

export const THUMBS_UP_DRIFT_PX = 12;

export type RiderPhase = 'approach' | 'thumbs_up' | 'depart';

export interface RiderPose {
  riderX: number;
  thumbsUpOpacity: number;
  phase: RiderPhase;
}

export interface CoinDropConfig {
  id: number;
  spawnDelayMs: number;
  spawnX: number;
  spawnY: number;
  apexX: number;
  apexY: number;
  landX: number;
  floorY: number;
  bounceX: number;
  bouncePeakY: number;
  settleX: number;
  driftEndX: number;
  riseDurationMs: number;
  fallDurationMs: number;
  bounceUpDurationMs: number;
  bounceDownDurationMs: number;
  driftDurationMs: number;
  tailDelayMs: number;
  size: number;
}

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

function easeInQuad(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped * clamped;
}

function easeInOutSin(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return -(Math.cos(Math.PI * clamped) - 1) / 2;
}

export function getRiderWaypoints(bannerWidth: number): {
  startX: number;
  centerX: number;
  holdEndX: number;
  endX: number;
} {
  const safeWidth = Math.max(220, bannerWidth);
  const startX = -RIDER_WIDTH - 12;
  const centerX = Math.round((safeWidth - RIDER_WIDTH) * 0.48);
  const holdEndX = centerX + THUMBS_UP_DRIFT_PX;
  const endX = safeWidth + 24;
  return { startX, centerX, holdEndX, endX };
}

export function evaluateRiderPose(timeMs: number, bannerWidth: number): RiderPose {
  const { startX, centerX, holdEndX, endX } = getRiderWaypoints(bannerWidth);
  const t = Math.max(0, Math.min(CYCLE_DURATION_MS, timeMs));
  const holdEndMs = APPROACH_DURATION_MS + THUMBS_UP_DURATION_MS;

  if (t < APPROACH_DURATION_MS) {
    const p = t / APPROACH_DURATION_MS;
    return {
      riderX: startX + (centerX - startX) * easeOutCubic(p),
      thumbsUpOpacity: 0,
      phase: 'approach',
    };
  }

  if (t <= holdEndMs) {
    const localT = t - APPROACH_DURATION_MS;
    const p = localT / THUMBS_UP_DURATION_MS;
    let thumbsUpOpacity = 1;
    if (localT < THUMBS_UP_RAISE_MS) {
      thumbsUpOpacity = easeOutCubic(localT / THUMBS_UP_RAISE_MS);
    } else if (localT > THUMBS_UP_RAISE_MS + THUMBS_UP_HOLD_MS) {
      const rem = THUMBS_UP_DURATION_MS - localT;
      thumbsUpOpacity = easeOutCubic(Math.max(0, rem) / THUMBS_UP_LOWER_MS);
    }
    return {
      riderX: centerX + (holdEndX - centerX) * easeInOutSin(p),
      thumbsUpOpacity,
      phase: 'thumbs_up',
    };
  }

  const p = (t - holdEndMs) / DEPART_DURATION_MS;
  return {
    riderX: holdEndX + (endX - holdEndX) * easeInQuad(p),
    thumbsUpOpacity: 0,
    phase: 'depart',
  };
}

/**
 * 6 small 24K Gold Dumri Lotus coins dropped gently along the road behind the delivery box
 * (3 while cruising in, 3 as the rider drives off after giving the 1-second thumbs-up).
 */
const COIN_SPAWN_SPECS = [
  { id: 1, spawnDelayMs: 520, floorY: 108, size: 15, arcBack: 14 },
  { id: 2, spawnDelayMs: 980, floorY: 112, size: 14, arcBack: 18 },
  { id: 3, spawnDelayMs: 1440, floorY: 107, size: 15, arcBack: 16 },
  { id: 4, spawnDelayMs: 3220, floorY: 111, size: 15, arcBack: 15 },
  { id: 5, spawnDelayMs: 3680, floorY: 107, size: 14, arcBack: 19 },
  { id: 6, spawnDelayMs: 4140, floorY: 112, size: 15, arcBack: 16 },
] as const;

export function buildCoinDropConfigs(bannerWidth: number): CoinDropConfig[] {
  const riseDurationMs = 150;
  const fallDurationMs = 280;
  const bounceUpDurationMs = 130;
  const bounceDownDurationMs = 130;

  return COIN_SPAWN_SPECS.map((spec) => {
    const pose = evaluateRiderPose(spec.spawnDelayMs, bannerWidth);
    // Rear delivery box sits near local x = 18..38, y = 76 inside banner top-down coords
    const spawnX = Math.round(pose.riderX + 20);
    const spawnY = 76;
    const apexX = spawnX - Math.round(spec.arcBack * 0.45);
    const apexY = spawnY - 12;
    const landX = spawnX - spec.arcBack;
    const bounceX = landX - 6;
    const bouncePeakY = spec.floorY - 6;
    const settleX = bounceX - 5;

    const activeDropMs =
      riseDurationMs + fallDurationMs + bounceUpDurationMs + bounceDownDurationMs; // 690ms
    const remainingCycleMs = Math.max(450, CYCLE_DURATION_MS - spec.spawnDelayMs - activeDropMs);
    const driftDurationMs = Math.min(1850, remainingCycleMs);
    const tailDelayMs = Math.max(0, CYCLE_DURATION_MS - spec.spawnDelayMs - activeDropMs - driftDurationMs);
    const driftPx = Math.round((driftDurationMs / 1000) * STREET_PX_PER_SEC);
    const driftEndX = settleX - driftPx;

    return {
      id: spec.id,
      spawnDelayMs: spec.spawnDelayMs,
      spawnX,
      spawnY,
      apexX,
      apexY,
      landX,
      floorY: spec.floorY,
      bounceX,
      bouncePeakY,
      settleX,
      driftEndX,
      riseDurationMs,
      fallDurationMs,
      bounceUpDurationMs,
      bounceDownDurationMs,
      driftDurationMs,
      tailDelayMs,
      size: spec.size,
    };
  });
}
