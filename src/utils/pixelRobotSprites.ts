/**
 * High-Detail 16-bit Pixel Art Sprite Engine for DUMRI's Login Robot Rider Banner.
 *
 * Grid geometry:
 * - Rider sprite: 96 x 54 pixel grid (16:9 ratio -> rendered at 168 x 94 px on screen,
 *   matching the exact 16-bit pixel density of the Thai neighborhood houses backdrop).
 * - Delivery box: 23 x 19 pixel blocks with pure white stripe, solid black medallion circle,
 *   and an explicit 6 x 7 bold yellow pixel `D_EMBLEM_BITMAP` for unmistakable brand clarity.
 * - Gold DUMRI coin: 14 x 14 pixel grid with centered bold 'D'.
 *
 * Rendered with SVG `shapeRendering="crispEdges"` on Web and exported via identical
 * nearest-neighbor RGBA PNG rasterization for Android/iOS.
 */

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fill: string;
  opacity?: number;
}

export const PIXEL_ROBOT_GRID_W = 96;
export const PIXEL_ROBOT_GRID_H = 54;

// Exact wheel center coordinates on the 96 x 54 pixel grid
export const PIXEL_REAR_WHEEL_GRID_X = 26;
export const PIXEL_FRONT_WHEEL_GRID_X = 64;
export const PIXEL_WHEEL_GRID_Y = 46;

export const PIXEL_COIN_GRID_SIZE = 14;

// Explicit 6x7 bold pixel bitmap for letter 'D' inside the DUMRI delivery box medallion
export const D_EMBLEM_BITMAP: string[] = [
  'YYYY..',
  'YY..YY',
  'YY..YY',
  'YY..YY',
  'YY..YY',
  'YY..YY',
  'YYYY..',
];

const C = {
  OUTLINE: '#0F172A',
  YELLOW: '#FACC15',
  YELLOW_HI: '#FEF08A',
  YELLOW_SH: '#CA8A04',
  WHITE: '#FFFFFF',
  SILVER: '#CBD5E1',
  STEEL: '#64748B',
  DARK_RIM: '#334155',
  SEAT: '#1E293B',
  SCREEN: '#09111F',
  CYAN: '#22D3EE',
  CYAN_HI: '#A5F3FC',
  RED: '#EF4444',
  RED_HI: '#FCA5A5',
  HEADLIGHT: '#FEF9C3',
  SPARKLE: '#FDE047',
} as const;

interface Cell {
  fill: string;
  opacity?: number;
}

class PixelCanvas {
  readonly w: number;
  readonly h: number;
  private grid: Array<Cell | null>;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.grid = new Array(w * h).fill(null);
  }

  set(x: number, y: number, fill: string, opacity?: number) {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || xi >= this.w || yi < 0 || yi >= this.h) return;
    this.grid[yi * this.w + xi] = opacity !== undefined ? { fill, opacity } : { fill };
  }

  fillRect(x: number, y: number, w: number, h: number, fill: string, opacity?: number) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.set(x + dx, y + dy, fill, opacity);
      }
    }
  }

  outlinedRect(x: number, y: number, w: number, h: number, fill: string, outline: string = C.OUTLINE) {
    this.fillRect(x, y, w, h, outline);
    if (w > 2 && h > 2) {
      this.fillRect(x + 1, y + 1, w - 2, h - 2, fill);
    }
  }

  outlinedRoundedRect(x: number, y: number, w: number, h: number, fill: string, outline: string = C.OUTLINE) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const isCorner =
          (dx === 0 && dy === 0) ||
          (dx === w - 1 && dy === 0) ||
          (dx === 0 && dy === h - 1) ||
          (dx === w - 1 && dy === h - 1);
        if (isCorner) continue;
        const isEdge =
          dx === 0 ||
          dx === w - 1 ||
          dy === 0 ||
          dy === h - 1 ||
          (dx === 1 && dy === 1) ||
          (dx === w - 2 && dy === 1) ||
          (dx === 1 && dy === h - 2) ||
          (dx === w - 2 && dy === h - 2);
        this.set(x + dx, y + dy, isEdge ? outline : fill);
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, fill: string, opacity?: number) {
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const nx = (x - cx) / rx;
        const ny = (y - cy) / ry;
        if (nx * nx + ny * ny <= 1.0) {
          this.set(x, y, fill, opacity);
        }
      }
    }
  }

  outlinedEllipse(cx: number, cy: number, rx: number, ry: number, fill: string, outline: string = C.OUTLINE) {
    this.fillEllipse(cx, cy, rx, ry, outline);
    if (rx > 1.2 && ry > 1.2) {
      this.fillEllipse(cx, cy, rx - 1.15, ry - 1.15, fill);
    }
  }

  drawLine(x0: number, y0: number, x1: number, y1: number, fill: string, thickness = 1) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = Math.round(x0 + (x1 - x0) * t);
      const y = Math.round(y0 + (y1 - y0) * t);
      if (thickness <= 1) {
        this.set(x, y, fill);
      } else {
        const half = Math.floor(thickness / 2);
        this.fillRect(x - half, y - half, thickness, thickness, fill);
      }
    }
  }

  drawSparkle(cx: number, cy: number, size: number, fill: string = C.SPARKLE) {
    this.set(cx, cy, C.WHITE);
    for (let d = 1; d <= size; d++) {
      this.set(cx - d, cy, fill);
      this.set(cx + d, cy, fill);
      this.set(cx, cy - d, fill);
      this.set(cx, cy + d, fill);
    }
  }

  toRects(): PixelRect[] {
    const rects: PixelRect[] = [];
    for (let y = 0; y < this.h; y++) {
      let x = 0;
      while (x < this.w) {
        const cell = this.grid[y * this.w + x];
        if (!cell) {
          x++;
          continue;
        }
        let runEnd = x + 1;
        while (runEnd < this.w) {
          const next = this.grid[y * this.w + runEnd];
          if (!next || next.fill !== cell.fill || next.opacity !== cell.opacity) break;
          runEnd++;
        }
        rects.push({
          x,
          y,
          w: runEnd - x,
          h: 1,
          fill: cell.fill,
          ...(cell.opacity !== undefined ? { opacity: cell.opacity } : {}),
        });
        x = runEnd;
      }
    }
    return rects;
  }
}

function drawWheel(cv: PixelCanvas, cx: number, cy: number) {
  // Crisp 13x13 pixel rubber tire + dark rim + bright silver hub
  cv.fillEllipse(cx, cy, 6.4, 6.4, C.OUTLINE);
  cv.fillEllipse(cx, cy, 4.9, 4.9, C.DARK_RIM);
  cv.fillEllipse(cx, cy, 3.3, 3.3, C.SILVER);
  cv.fillRect(cx - 1, cy - 1, 2, 2, C.WHITE);
  cv.set(cx, cy, C.YELLOW);
}

function buildRobotRiderSprite(mode: 'normal' | 'thumbsup'): PixelRect[] {
  const cv = new PixelCanvas(PIXEL_ROBOT_GRID_W, PIXEL_ROBOT_GRID_H);

  // 1. Stepped 16-bit Pixel Headlight Beam Cone (behind front cowl)
  for (let x = 67; x <= 94; x++) {
    const p = (x - 67) / 27;
    const topY = Math.round(25 - p * 3);
    const botY = Math.round(31 + p * 11);
    const opacity = p < 0.35 ? 0.52 : p < 0.7 ? 0.30 : 0.14;
    for (let y = topY; y <= botY; y++) {
      cv.set(x, y, C.YELLOW_HI, opacity);
    }
  }

  // 2. Chrome Exhaust Pipe (rear low)
  cv.outlinedRect(10, 43, 10, 4, C.STEEL);
  cv.fillRect(11, 44, 7, 1, C.SILVER);

  // 3. Wheels (Rear cx=26, Front cx=64, cy=46)
  drawWheel(cv, PIXEL_REAR_WHEEL_GRID_X, PIXEL_WHEEL_GRID_Y);
  drawWheel(cv, PIXEL_FRONT_WHEEL_GRID_X, PIXEL_WHEEL_GRID_Y);

  // 4. Scooter Main Chassis & Retro Vespa Body
  // Rear body fairing curving cleanly over rear wheel
  cv.outlinedEllipse(26, 40, 12.5, 6.2, C.YELLOW);
  cv.fillRect(15, 42, 23, 4, C.YELLOW);
  cv.fillRect(14, 46, 24, 1, C.OUTLINE);
  // Restore clean wheel arch cutout over rear wheel
  drawWheel(cv, PIXEL_REAR_WHEEL_GRID_X, PIXEL_WHEEL_GRID_Y);
  // Upper rear body yellow highlight & lower shade
  cv.fillRect(18, 35, 16, 2, C.YELLOW_HI);
  cv.fillRect(17, 42, 19, 1, C.YELLOW_SH);
  // 3 iconic retro scooter side air-vent slats
  cv.fillRect(20, 38, 7, 1, C.OUTLINE);
  cv.fillRect(21, 40, 6, 1, C.OUTLINE);
  // Red pixel tail light
  cv.outlinedRect(13, 36, 4, 4, C.RED);
  cv.set(14, 37, C.RED_HI);

  // Low step-through footboard deck (leaves open space above so scooter silhouette is crystal clear!)
  cv.outlinedRect(34, 43, 24, 5, C.YELLOW);
  cv.fillRect(35, 46, 22, 1, C.YELLOW_SH);
  cv.fillRect(36, 43, 20, 1, C.SEAT); // black rubber footboard mat

  // Front fork & steering column
  cv.drawLine(56, 26, 63, 44, C.OUTLINE, 3);
  cv.drawLine(56, 26, 63, 44, C.SILVER, 1);

  // Front yellow curved leg shield (sloped forward cleanly like a classic scooter)
  for (let row = 0; row < 19; row++) {
    const y = 26 + row;
    const xStart = Math.round(52 + row * 0.25);
    const width = row < 5 ? 9 : row < 14 ? 8 : 7;
    cv.set(xStart, y, C.OUTLINE);
    cv.fillRect(xStart + 1, y, width - 2, 1, C.YELLOW);
    if (row >= 2 && row <= 13) cv.set(xStart + width - 2, y, C.YELLOW_HI);
    cv.set(xStart + width - 1, y, C.OUTLINE);
  }
  cv.fillRect(53, 25, 9, 1, C.OUTLINE);

  // Front yellow curved mudguard / fender over front wheel
  cv.outlinedEllipse(65, 42, 7.6, 3.2, C.YELLOW);
  cv.fillRect(58, 43, 14, 4, C.OUTLINE);
  cv.fillRect(59, 44, 12, 3, C.YELLOW);
  // Re-draw front wheel cleanly in front of mudguard lower area
  drawWheel(cv, PIXEL_FRONT_WHEEL_GRID_X, PIXEL_WHEEL_GRID_Y);
  // Re-draw top arch of yellow mudguard neatly over tire top
  cv.fillRect(59, 39, 12, 1, C.OUTLINE);
  cv.fillRect(58, 40, 14, 2, C.YELLOW);
  cv.fillRect(60, 40, 9, 1, C.YELLOW_HI);
  cv.set(57, 41, C.OUTLINE);
  cv.set(72, 41, C.OUTLINE);
  cv.fillRect(58, 42, 14, 1, C.OUTLINE);

  // Handlebar, rearview mirror & glowing headlight cowl
  cv.outlinedRoundedRect(54, 23, 12, 6, C.YELLOW);
  cv.fillRect(56, 24, 7, 1, C.YELLOW_HI);
  // Glowing LED Headlight lens
  cv.outlinedRect(64, 24, 4, 5, C.HEADLIGHT);
  cv.fillRect(65, 25, 2, 3, C.WHITE);
  // Handlebar grip (left side)
  cv.outlinedRect(51, 25, 5, 3, C.SEAT);
  // Rearview mirror stem + mirror head
  cv.drawLine(58, 23, 59, 19, C.OUTLINE, 1);
  cv.outlinedRect(57, 17, 5, 3, C.DARK_RIM);
  cv.fillRect(58, 18, 3, 1, C.SILVER);

  // Black Saddle Seat
  cv.outlinedRoundedRect(29, 32, 16, 5, C.SEAT);
  cv.fillRect(31, 33, 12, 1, C.DARK_RIM);

  // Steel rear cargo rack supporting delivery box
  cv.outlinedRect(10, 34, 18, 3, C.STEEL);
  cv.fillRect(11, 35, 16, 1, C.SILVER);

  // 5. BIG, CRYSTAL-CLEAR DUMRI DELIVERY BOX (x=3..26, y=15..34 -> 24 x 20 px!)
  cv.outlinedRoundedRect(3, 15, 24, 20, C.YELLOW);
  // Lid seam & bright top highlight
  cv.fillRect(4, 16, 22, 2, C.YELLOW_HI);
  cv.fillRect(4, 19, 22, 1, C.YELLOW_SH);
  // Bottom shadow stripe
  cv.fillRect(4, 32, 22, 2, C.YELLOW_SH);
  // Pure Crisp White Horizontal Band across center
  cv.fillRect(4, 22, 22, 8, C.WHITE);
  // Big Solid Black Medallion Circle centered at (15, 25.5)
  cv.fillEllipse(15, 25.5, 5.8, 5.6, C.OUTLINE);
  // Crisp Bold Yellow Letter 'D' (`D_EMBLEM_BITMAP`, 6x7 px centered at x=12..17, y=22..28)
  for (let r = 0; r < D_EMBLEM_BITMAP.length; r++) {
    const row = D_EMBLEM_BITMAP[r];
    for (let c = 0; c < row.length; c++) {
      if (row[c] === 'Y') {
        cv.set(12 + c, 22 + r, r === 0 ? C.YELLOW_HI : C.YELLOW);
      }
    }
  }

  // 6. CHIBI YELLOW DELIVERY ROBOT RIDER (Clear Proportions & Articulated Limbs)
  // 6a. Left Supporting Arm (visible behind body in thumbsup pose, gripping handlebar safely!)
  if (mode === 'thumbsup') {
    cv.drawLine(44, 26, 52, 26, C.OUTLINE, 4);
    cv.drawLine(44, 26, 52, 26, C.SILVER, 2);
    cv.outlinedRect(51, 25, 4, 3, C.SEAT);
  }

  // 6b. Robot Legs & Yellow Boots sitting cleanly on seat -> footboard
  // Upper thigh (white mechanical armor)
  cv.outlinedRoundedRect(36, 32, 11, 5, C.WHITE);
  cv.fillRect(38, 35, 8, 1, C.SILVER);
  // Dark mechanical knee joint
  cv.outlinedRect(44, 33, 4, 4, C.SEAT);
  // Lower shin (yellow robot leg armor)
  cv.outlinedRect(44, 36, 5, 6, C.YELLOW);
  cv.fillRect(45, 37, 2, 4, C.YELLOW_HI);
  // Yellow robot boot on footboard
  cv.outlinedRoundedRect(43, 40, 9, 4, C.YELLOW);
  cv.fillRect(44, 42, 7, 1, C.YELLOW_SH);

  // 6c. Robot Torso (Yellow shoulder jacket + white chest plate + cyan LED badge)
  cv.outlinedRoundedRect(33, 21, 14, 13, C.YELLOW);
  cv.fillRect(35, 22, 4, 10, C.YELLOW_HI);
  // White front chest plate
  cv.outlinedRect(38, 23, 8, 8, C.WHITE);
  cv.fillRect(41, 25, 3, 2, C.CYAN); // cute chest indicator LED
  cv.fillRect(34, 31, 12, 2, C.SEAT); // mechanical waist belt

  // 6d. Chibi Robot Head & Yellow Helmet (Big, Round, Expressive!)
  // Helmet dome
  cv.outlinedEllipse(42, 12, 11.2, 9.6, C.YELLOW);
  // Top helmet antenna nub
  cv.outlinedRect(40, 1, 4, 3, C.YELLOW_HI);
  // Crisp bright highlight on upper-left dome
  cv.fillRect(36, 5, 6, 2, C.YELLOW_HI);
  cv.fillRect(35, 7, 3, 1, C.WHITE);
  // Lower amber shading
  cv.fillRect(34, 19, 14, 1, C.YELLOW_SH);
  // Cute side robot ear-pod (left side of helmet)
  cv.outlinedRoundedRect(30, 10, 5, 7, C.YELLOW);
  cv.fillRect(31, 11, 2, 3, C.YELLOW_HI);
  cv.fillRect(31, 15, 2, 1, C.YELLOW_SH);

  // Dark helmet cap brim visor sticking out right
  cv.outlinedRect(49, 8, 7, 3, C.SEAT);
  cv.fillRect(50, 9, 5, 1, C.DARK_RIM);

  // Big Dark LED Glass Face Screen (x=38..52, y=10..19)
  cv.outlinedRoundedRect(38, 10, 15, 10, C.SCREEN);

  // Glowing Cyan LED Eyes & Smile!
  if (mode === 'normal') {
    // Left happy glowing arched eye (x=41..44, y=13..15)
    cv.fillRect(41, 13, 3, 2, C.CYAN);
    cv.set(42, 13, C.CYAN_HI);
    // Right happy glowing arched eye (x=47..50, y=13..15)
    cv.fillRect(47, 13, 3, 2, C.CYAN);
    cv.set(48, 13, C.CYAN_HI);
    // Cute glowing cyan smile (x=44..47, y=17)
    cv.set(43, 16, C.CYAN);
    cv.fillRect(44, 17, 3, 1, C.CYAN);
    cv.set(47, 16, C.CYAN);
  } else {
    // Extra-happy joyful ^ ^ LED eyes during 1.0s Thumbs-Up!
    cv.set(41, 14, C.CYAN);
    cv.set(42, 13, C.CYAN_HI);
    cv.set(43, 14, C.CYAN);

    cv.set(47, 14, C.CYAN);
    cv.set(48, 13, C.CYAN_HI);
    cv.set(49, 14, C.CYAN);

    // Big cheerful cyan smile
    cv.set(43, 16, C.CYAN);
    cv.fillRect(44, 17, 3, 1, C.CYAN_HI);
    cv.set(47, 16, C.CYAN);
  }

  // 6e. Foreground Right Robot Arm (Normal handlebar grip OR Raised Pixel Thumbs-Up!)
  if (mode === 'normal') {
    // Yellow shoulder pad
    cv.outlinedRoundedRect(38, 22, 6, 5, C.YELLOW);
    // White mechanical forearm stretching to handlebar
    cv.drawLine(43, 25, 51, 26, C.OUTLINE, 5);
    cv.drawLine(43, 25, 51, 26, C.WHITE, 3);
    // Yellow wrist cuff + dark robot glove gripping bar
    cv.fillRect(49, 24, 2, 4, C.YELLOW);
    cv.outlinedRect(51, 24, 4, 4, C.SEAT);
  } else {
    // Yellow shoulder pad
    cv.outlinedRoundedRect(38, 22, 6, 5, C.YELLOW);
    // White mechanical forearm angled UP cleanly away from helmet
    cv.drawLine(43, 25, 53, 21, C.OUTLINE, 5);
    cv.drawLine(43, 25, 53, 21, C.WHITE, 3);
    cv.drawLine(53, 21, 56, 15, C.OUTLINE, 5);
    cv.drawLine(53, 21, 56, 15, C.WHITE, 3);
    // Yellow robot wrist cuff
    cv.outlinedRect(54, 15, 5, 3, C.YELLOW);
    // Crisp Pixel THUMBS-UP Hand! (Fist + vertical raised thumb sticking straight UP!)
    cv.outlinedRoundedRect(54, 10, 6, 6, C.YELLOW);
    cv.fillRect(55, 11, 4, 4, C.YELLOW_HI);
    cv.fillRect(58, 12, 1, 1, C.YELLOW_SH);
    cv.fillRect(58, 14, 1, 1, C.YELLOW_SH);
    // Raised thumb pointing straight up (x=55..57, y=6..10)
    cv.outlinedRect(55, 6, 4, 5, C.YELLOW_HI);
    cv.fillRect(56, 7, 2, 3, C.YELLOW);
    cv.set(56, 7, C.WHITE);

    // 3 Crisp Golden Pixel Star Sparkles celebrating the Thumbs-Up!
    cv.drawSparkle(63, 6, 2, C.SPARKLE);
    cv.drawSparkle(67, 12, 1, C.YELLOW_HI);
    cv.drawSparkle(59, 3, 1, C.SPARKLE);
  }

  return cv.toRects();
}

// 14 x 14 pixel grid — 24K Gold Monochrome DUMRI Lotus 'D' Coin
const COIN_PALETTE: Record<string, { hex: string; opacity?: number }> = {
  '.': { hex: '' },
  'K': { hex: '#78350F' },
  'O': { hex: '#CA8A04' },
  'Y': { hex: '#FACC15' },
  'L': { hex: '#FEF08A' },
  'W': { hex: '#FFFBEB' },
};

const COIN_GRID: string[] = [
  '....KKKKKK....',
  '..KKLLYYYYKK..',
  '.KLLYYLLYYOOK.',
  '.KLYYLLLLYYOK.',
  'KLYYOOOOOOYYOK',
  'KYYOOWWWOOYYOK',
  'KYYOOWYYWOYYOK',
  'KYYOOWYYWOYYOK',
  'KYYOOWYYWOYYOK',
  'KYYOOWWWOOYYOK',
  '.KYYOOOOOOYOK.',
  '.KOOYYYYYYOOK.',
  '..KKOOOOOOKK..',
  '....KKKKKK....',
];

export function compilePixelGrid(
  rows: string[],
  palette: Record<string, { hex: string; opacity?: number }>,
  width: number
): PixelRect[] {
  const rects: PixelRect[] = [];
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    let x = 0;
    while (x < width) {
      const ch = row[x] || '.';
      const entry = palette[ch];
      if (!entry || !entry.hex) {
        x++;
        continue;
      }
      let runEnd = x + 1;
      while (runEnd < width && (row[runEnd] || '.') === ch) {
        runEnd++;
      }
      rects.push({
        x,
        y,
        w: runEnd - x,
        h: 1,
        fill: entry.hex,
        ...(entry.opacity !== undefined ? { opacity: entry.opacity } : {}),
      });
      x = runEnd;
    }
  }
  return rects;
}

export const PIXEL_ROBOT_RECTS_NORMAL: PixelRect[] = buildRobotRiderSprite('normal');
export const PIXEL_ROBOT_RECTS_THUMBSUP: PixelRect[] = buildRobotRiderSprite('thumbsup');
export const PIXEL_COIN_RECTS: PixelRect[] = compilePixelGrid(
  COIN_GRID,
  COIN_PALETTE,
  PIXEL_COIN_GRID_SIZE
);
