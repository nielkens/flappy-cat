import { useEffect, useRef, useCallback } from 'react';

// ─── Game constants (all in units-per-second at 60fps baseline) ─────────────
const FPS = 60;                          // target frame rate for unit conversion
// Gravity: 18 px/frame² equivalent → snappy Flappy-Bird-style fall.
// Peak height at flap ≈ 510²/(2×1080) ≈ 120px — clean arc, won't reach top.
const GRAVITY = 18 * FPS;               // px/s²
const FLAP_VELOCITY = -8.5 * FPS;       // px/s  (−510 px/s → 120px rise)
const PIPE_SPEED = 4.5 * FPS;           // px/s — matches Flappy Bird proportional speed
const PIPE_WIDTH = 62;
const PIPE_GAP = 195;                    // keep current spacing (feels good)
const PIPE_SPAWN_MS = (105 / FPS) * 1000;
const GROUND_HEIGHT = 60;
// Sprite size: cat image is 1194×1194 source; displayed at 80px to feel right on mobile
const SPRITE_SIZE = 80;

// ─── Colors ──────────────────────────────────────────────────────────────────
const CAT_BODY = '#F97316';      // orange-500
const CAT_BELLY = '#FDBA74';     // orange-300
const CAT_WING = '#EA580C';      // orange-600
const CAT_MASK = '#1C1917';      // near-black
const CAT_EYE = '#FFFFFF';
const CAT_PUPIL = '#000000';
const CAT_NOSE = '#FDA4AF';      // pink
const PIPE_COLOR = '#22C55E';    // green-500
const PIPE_DARK = '#16A34A';     // green-600
const PIPE_CAP = '#15803D';      // green-700
const SKY_TOP = '#BAE6FD';       // sky-200
const SKY_BOTTOM = '#7DD3FC';    // sky-300
const GROUND_COLOR = '#A3E635';  // lime-400
const GROUND_DARK = '#65A30D';   // lime-600
const CLOUD_COLOR = 'rgba(255,255,255,0.85)';

// ─── Types ───────────────────────────────────────────────────────────────────
interface Pipe {
  x: number;
  topHeight: number;
  passed: boolean;
}

interface Cloud {
  x: number;
  y: number;
  w: number;
  speed: number;
}

type GameState = 'idle' | 'playing' | 'dead';

// ─── Drawing helpers ─────────────────────────────────────────────────────────
function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawCat(ctx: CanvasRenderingContext2D, cx: number, cy: number, angle: number) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  const bw = 38, bh = 30;

  // ── Wing (back, behind body) ────────────────────────────────────
  ctx.fillStyle = CAT_WING;
  ctx.beginPath();
  ctx.moveTo(-4, 0);
  ctx.lineTo(-22, -18);
  ctx.lineTo(-14, 8);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(-4, 4);
  ctx.lineTo(-20, 16);
  ctx.lineTo(-10, 10);
  ctx.closePath();
  ctx.fill();

  // ── Body ─────────────────────────────────────────────────────────
  ctx.fillStyle = CAT_BODY;
  ctx.beginPath();
  ctx.ellipse(0, 0, bw / 2, bh / 2, 0, 0, Math.PI * 2);
  ctx.fill();

  // ── Belly patch ──────────────────────────────────────────────────
  ctx.fillStyle = CAT_BELLY;
  ctx.beginPath();
  ctx.ellipse(4, 4, 10, 8, 0, 0, Math.PI * 2);
  ctx.fill();

  // ── Ears ─────────────────────────────────────────────────────────
  ctx.fillStyle = CAT_BODY;
  // left ear
  ctx.beginPath();
  ctx.moveTo(-8, -13);
  ctx.lineTo(-16, -24);
  ctx.lineTo(-2, -18);
  ctx.closePath();
  ctx.fill();
  // right ear
  ctx.beginPath();
  ctx.moveTo(4, -13);
  ctx.lineTo(10, -24);
  ctx.lineTo(14, -16);
  ctx.closePath();
  ctx.fill();

  // ── Ear inner ────────────────────────────────────────────────────
  ctx.fillStyle = CAT_BELLY;
  ctx.beginPath();
  ctx.moveTo(-8, -14);
  ctx.lineTo(-13, -21);
  ctx.lineTo(-4, -17);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(5, -14);
  ctx.lineTo(9, -21);
  ctx.lineTo(12, -16);
  ctx.closePath();
  ctx.fill();

  // ── Black mask ───────────────────────────────────────────────────
  ctx.fillStyle = CAT_MASK;
  ctx.beginPath();
  ctx.ellipse(2, -6, 14, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  // extend mask upward between ears
  ctx.beginPath();
  ctx.ellipse(0, -10, 10, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  // ── Eyes ─────────────────────────────────────────────────────────
  // left eye
  ctx.fillStyle = CAT_EYE;
  ctx.beginPath();
  ctx.ellipse(-4, -7, 5, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = CAT_PUPIL;
  ctx.beginPath();
  ctx.ellipse(-3, -7, 3, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  // right eye
  ctx.fillStyle = CAT_EYE;
  ctx.beginPath();
  ctx.ellipse(8, -7, 5, 5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = CAT_PUPIL;
  ctx.beginPath();
  ctx.ellipse(9, -7, 3, 3, 0, 0, Math.PI * 2);
  ctx.fill();
  // eye shine
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath(); ctx.ellipse(-2, -9, 1.5, 1.5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(10, -9, 1.5, 1.5, 0, 0, Math.PI * 2); ctx.fill();

  // ── Nose ─────────────────────────────────────────────────────────
  ctx.fillStyle = CAT_NOSE;
  ctx.beginPath();
  ctx.ellipse(2, -2, 3, 2, 0, 0, Math.PI * 2);
  ctx.fill();

  // ── Whiskers ─────────────────────────────────────────────────────
  ctx.strokeStyle = 'rgba(255,255,255,0.7)';
  ctx.lineWidth = 1;
  for (const [sx, sy, ex, ey] of [
    [-2, -2, -22, -5], [-2, -1, -22, 1], [-2, 0, -20, 6],
    [6, -2, 24, -5], [6, -1, 24, 1], [6, 0, 22, 6],
  ] as [number, number, number, number][]) {
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(ex, ey); ctx.stroke();
  }

  // ── Tail ─────────────────────────────────────────────────────────
  ctx.strokeStyle = CAT_BODY;
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-18, 8);
  ctx.quadraticCurveTo(-30, 20, -22, 30);
  ctx.quadraticCurveTo(-16, 38, -8, 32);
  ctx.stroke();

  ctx.restore();
}

function drawPipe(
  ctx: CanvasRenderingContext2D,
  x: number, topHeight: number, canvasH: number, groundH: number
) {
  const capW = PIPE_WIDTH + 10;
  const capH = 18;
  const bottom = canvasH - groundH;

  // ── Top pipe ─────────────────────────────────────────────────────
  ctx.fillStyle = PIPE_COLOR;
  drawRoundRect(ctx, x, 0, PIPE_WIDTH, topHeight - capH, 4);
  ctx.fill();

  ctx.fillStyle = PIPE_CAP;
  drawRoundRect(ctx, x - 5, topHeight - capH, capW, capH, 6);
  ctx.fill();

  // highlight stripe on top pipe
  ctx.fillStyle = PIPE_DARK;
  ctx.fillRect(x + PIPE_WIDTH - 14, 0, 8, topHeight - capH);

  // ── Bottom pipe ──────────────────────────────────────────────────
  const botY = topHeight + PIPE_GAP;
  const botH = bottom - botY;

  ctx.fillStyle = PIPE_COLOR;
  drawRoundRect(ctx, x, botY + capH, PIPE_WIDTH, botH - capH, 4);
  ctx.fill();

  ctx.fillStyle = PIPE_CAP;
  drawRoundRect(ctx, x - 5, botY, capW, capH, 6);
  ctx.fill();

  // highlight stripe on bottom pipe
  ctx.fillStyle = PIPE_DARK;
  ctx.fillRect(x + PIPE_WIDTH - 14, botY + capH, 8, botH - capH);
}

function drawGround(ctx: CanvasRenderingContext2D, w: number, h: number, offset: number) {
  // Grass strip
  ctx.fillStyle = GROUND_COLOR;
  ctx.fillRect(0, h - GROUND_HEIGHT, w, GROUND_HEIGHT);

  // Dark band at the top of ground
  ctx.fillStyle = GROUND_DARK;
  ctx.fillRect(0, h - GROUND_HEIGHT, w, 10);

  // Dirt
  ctx.fillStyle = '#CA8A04';
  ctx.fillRect(0, h - GROUND_HEIGHT + 10, w, GROUND_HEIGHT - 10);

  // Ground texture dashes
  ctx.fillStyle = 'rgba(120,60,0,0.25)';
  for (let i = 0; i < 12; i++) {
    const bx = ((i * 70 - offset * 0.5) % (w + 60)) - 30;
    ctx.fillRect(bx, h - GROUND_HEIGHT + 15, 40, 6);
  }
}

function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, w: number) {
  ctx.fillStyle = CLOUD_COLOR;
  const h = w * 0.45;
  ctx.beginPath();
  ctx.ellipse(x, y, w * 0.5, h * 0.5, 0, 0, Math.PI * 2);
  ctx.ellipse(x - w * 0.28, y + h * 0.15, w * 0.3, h * 0.38, 0, 0, Math.PI * 2);
  ctx.ellipse(x + w * 0.28, y + h * 0.1, w * 0.35, h * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();
}

// ─── Component ───────────────────────────────────────────────────────────────
export default function FlappyCat() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<GameState>('idle');
  const catYRef = useRef(0);
  const catVRef = useRef(0);
  const pipesRef = useRef<Pipe[]>([]);
  const scoreRef = useRef(0);
  const bestRef = useRef(0);
  const rafRef = useRef(0);
  const cloudsRef = useRef<Cloud[]>([]);
  const groundOffsetRef = useRef(0);
  const flashRef = useRef(0);
  const lastTimeRef = useRef<number | null>(null);
  const pipeTimerRef = useRef(0);
  const catImageRef = useRef<HTMLImageElement | null>(null);
  const processedImageRef = useRef<HTMLCanvasElement | null>(null);
  // Split-sprite canvases (set once on image load)
  const wingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bodyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wingPivotRef = useRef({ x: 0.5, y: 0.5 }); // normalised pivot in [0,1] space
  const imageLoadedRef = useRef(false);
  const wingPhaseRef = useRef(0);  // continuous phase for idle hover animation (radians)
  const flapPhaseRef = useRef(1);  // 0→1 per tap; drives the one-flap-per-tap animation

  const initClouds = (w: number) => {
    cloudsRef.current = Array.from({ length: 5 }, (_, i) => ({
      x: (w / 5) * i + Math.random() * 80,
      y: 40 + Math.random() * 80,
      w: 80 + Math.random() * 60,
      speed: 0.3 + Math.random() * 0.3,
    }));
  };

  const resetGame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    catYRef.current = canvas.height * 0.5;   // start at vertical centre
    catVRef.current = 0;
    pipesRef.current = [];
    scoreRef.current = 0;
    groundOffsetRef.current = 0;
    flashRef.current = 0;
    lastTimeRef.current = null;
    pipeTimerRef.current = 0;
    stateRef.current = 'idle';
  }, []);

  const flap = useCallback(() => {
    if (stateRef.current === 'idle') {
      stateRef.current = 'playing';
    }
    if (stateRef.current === 'playing') {
      catVRef.current = FLAP_VELOCITY;
      flapPhaseRef.current = 0; // kick off one wing-flap cycle on every tap
    }
    if (stateRef.current === 'dead') {
      resetGame();
    }
  }, [resetGame]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // ── Load cat sprite & strip white / near-white background ─────
    const img = new Image();
    // Cache-bust so a stale flappycat.png from the previous upload isn't reused
    img.src = import.meta.env.BASE_URL + 'flappycat.png?v=2';
    img.onload = () => {
      const proc = document.createElement('canvas');
      const iW = img.naturalWidth, iH = img.naturalHeight;
      proc.width = iW;
      proc.height = iH;
      const pCtx = proc.getContext('2d', { willReadFrequently: true })!;
      pCtx.drawImage(img, 0, 0);
      const id = pCtx.getImageData(0, 0, iW, iH);
      const px = id.data;

      // ── Flood-fill from all four edges ────────────────────────────
      // This removes only background pixels (bright, low-saturation)
      // that are connected to the image boundary — interior white pixels
      // like the cat's wings are NOT reached and are preserved.
      const visited = new Uint8Array(iW * iH);
      const queue: number[] = [];

      const isBackground = (pi: number): boolean => {
        const r = px[pi], g = px[pi + 1], b = px[pi + 2], a = px[pi + 3];
        if (a < 10) return true; // already transparent
        const brightness = (r + g + b) / 3;
        const sat = Math.max(r, g, b) === 0 ? 0 : (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b);
        return brightness > 195 && sat < 0.20;
      };

      const seed = (x: number, y: number) => {
        const idx = y * iW + x;
        if (visited[idx]) return;
        if (isBackground(idx * 4)) { visited[idx] = 1; queue.push(idx); }
      };

      for (let x = 0; x < iW; x++) { seed(x, 0); seed(x, iH - 1); }
      for (let y = 0; y < iH; y++) { seed(0, y); seed(iW - 1, y); }

      let qi = 0;
      while (qi < queue.length) {
        const cur = queue[qi++];
        const cy = Math.floor(cur / iW), cx = cur - cy * iW;
        for (const [nx, ny] of [[cx+1,cy],[cx-1,cy],[cx,cy+1],[cx,cy-1]] as [number,number][]) {
          if (nx < 0 || nx >= iW || ny < 0 || ny >= iH) continue;
          const ni = ny * iW + nx;
          if (!visited[ni] && isBackground(ni * 4)) { visited[ni] = 1; queue.push(ni); }
        }
      }

      // Erase all flooded (background) pixels
      for (let i = 0; i < iW * iH; i++) {
        if (visited[i]) {
          const pi = i * 4;
          const brightness = (px[pi] + px[pi+1] + px[pi+2]) / 3;
          // Soft fade so anti-aliased edges blend smoothly
          const t = Math.min(1, Math.max(0, (brightness - 190) / 40));
          px[pi + 3] = Math.round(px[pi + 3] * (1 - t));
        }
      }

      pCtx.putImageData(id, 0, 0);
      processedImageRef.current = proc; // kept as fallback

      // ── Split into wing layer + body layer (connected-component) ──
      //
      // Pure position/brightness heuristics fail when the eye mask sits in
      // the same column band as the wings.  Instead we use a BFS seeded from
      // the unambiguous bright-white feather pixels and expand only into
      // adjacent non-orange pixels.  The mask is enclosed by orange face fur,
      // so the BFS can never reach it from the wing seeds.
      //
      // "Orange" guard: red is dominant and saturation is high.
      const isOrangePx = (ri: number, gi: number, bi: number) =>
        ri > 160 && ri > gi * 1.25 && ri > bi * 1.5;

      // Step A — seed: bright, desaturated pixels are definitely feathers.
      const nPx = iW * iH;
      const wingMask = new Uint8Array(nPx); // 0=undecided/body, 1=wing
      const bfsQueue = new Int32Array(nPx);
      let bfsHead = 0, bfsTail = 0;

      for (let i = 0; i < nPx; i++) {
        const pi = i * 4;
        if (px[pi + 3] < 10) continue;
        const r = px[pi], g = px[pi + 1], b = px[pi + 2];
        const br = (r + g + b) / 3;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        if (br > 185 && sat < 0.25) {          // white feather seed
          wingMask[i] = 1;
          bfsQueue[bfsTail++] = i;
        }
      }

      // Step B — BFS: grow into adjacent non-transparent, non-orange pixels.
      // This captures the black wing-base outline that rings the feathers
      // without ever crossing the orange fur that surrounds the eye mask.
      while (bfsHead < bfsTail) {
        const i = bfsQueue[bfsHead++];
        const iy = Math.floor(i / iW), ix = i - iy * iW;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = ix + dx, ny = iy + dy;
            if (nx < 0 || nx >= iW || ny < 0 || ny >= iH) continue;
            const ni = ny * iW + nx;
            if (wingMask[ni]) continue;                  // already visited
            const npi = ni * 4;
            if (px[npi + 3] < 10) continue;             // transparent
            const r = px[npi], g = px[npi + 1], b = px[npi + 2];
            if (isOrangePx(r, g, b)) continue;          // body — hard stop
            wingMask[ni] = 1;
            bfsQueue[bfsTail++] = ni;
          }
        }
      }

      // Step C — build wing/body canvases and track wing x-span for pivot.
      const wCvs = document.createElement('canvas');
      wCvs.width = iW; wCvs.height = iH;
      const wCtx2 = wCvs.getContext('2d')!;
      const wId = wCtx2.createImageData(iW, iH);
      const wd = wId.data;

      const bCvs = document.createElement('canvas');
      bCvs.width = iW; bCvs.height = iH;
      const bCtx2 = bCvs.getContext('2d')!;
      const bId = bCtx2.createImageData(iW, iH);
      const bd = bId.data;

      let wingMinX = Infinity, wingMaxX = 0;
      for (let i = 0; i < nPx; i++) {
        const pi = i * 4;
        if (px[pi + 3] < 10) continue;
        const r = px[pi], g = px[pi + 1], b = px[pi + 2], a = px[pi + 3];
        if (wingMask[i]) {
          wd[pi] = r; wd[pi+1] = g; wd[pi+2] = b; wd[pi+3] = a;
          const ix = i - Math.floor(i / iW) * iW;
          if (ix < wingMinX) wingMinX = ix;
          if (ix > wingMaxX) wingMaxX = ix;
        } else {
          bd[pi] = r; bd[pi+1] = g; bd[pi+2] = b; bd[pi+3] = a;
        }
      }

      // Step D — pivot = centroid of the rightmost 12 % of wing x-span
      // (the attachment strip where wings meet the cat's back).
      const pivThresh = wingMinX + 0.88 * (wingMaxX - wingMinX);
      let pivXs = 0, pivYs = 0, pivN = 0;
      for (let i = 0; i < nPx; i++) {
        if (!wingMask[i]) continue;
        const iy = Math.floor(i / iW), ix = i - iy * iW;
        if (ix >= pivThresh) { pivXs += ix; pivYs += iy; pivN++; }
      }
      wingPivotRef.current = pivN > 0
        ? { x: pivXs / pivN / iW, y: pivYs / pivN / iH }
        : { x: 0.40, y: 0.50 };

      wCtx2.putImageData(wId, 0, 0);
      bCtx2.putImageData(bId, 0, 0);
      wingCanvasRef.current = wCvs;
      bodyCanvasRef.current = bCvs;
      imageLoadedRef.current = true;
    };
    catImageRef.current = img;

    const resize = () => {
      // Clamp to a nice mobile size
      const maxW = Math.min(window.innerWidth, 430);
      const maxH = Math.min(window.innerHeight, 932);
      canvas.width = maxW;
      canvas.height = maxH;
      canvas.style.width = maxW + 'px';
      canvas.style.height = maxH + 'px';
      if (stateRef.current === 'idle') {
        catYRef.current = maxH * 0.5;   // vertical centre on resize
      }
      initClouds(maxW);
    };
    resize();
    window.addEventListener('resize', resize);

    // ── Event listeners ────────────────────────────────────────────
    const onPointer = (e: MouseEvent | TouchEvent) => {
      e.preventDefault();
      flap();
    };
    canvas.addEventListener('mousedown', onPointer, { passive: false });
    canvas.addEventListener('touchstart', onPointer, { passive: false });

    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' || e.code === 'ArrowUp') flap();
    };
    window.addEventListener('keydown', onKey);

    // ── Game loop ──────────────────────────────────────────────────
    const loop = (now: number) => {
      rafRef.current = requestAnimationFrame(loop);

      // Delta time in seconds, clamped to avoid huge jumps after tab switches
      if (lastTimeRef.current === null) lastTimeRef.current = now;
      const dtMs = Math.min(now - lastTimeRef.current, 50); // cap at 50ms
      const dt = dtMs / 1000; // seconds
      lastTimeRef.current = now;

      const W = canvas.width;
      const H = canvas.height;
      const CAT_X = W * 0.22;
      const CAT_RADIUS = 20;

      // ── Sky gradient ──────────────────────────────────────────────
      const grad = ctx.createLinearGradient(0, 0, 0, H - GROUND_HEIGHT);
      grad.addColorStop(0, SKY_TOP);
      grad.addColorStop(1, SKY_BOTTOM);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // ── Flash overlay (on death) ──────────────────────────────────
      if (flashRef.current > 0) {
        ctx.fillStyle = `rgba(255,255,255,${flashRef.current / 10})`;
        ctx.fillRect(0, 0, W, H);
        flashRef.current = Math.max(0, flashRef.current - dtMs / (1000 / 60));
      }

      // ── Clouds ────────────────────────────────────────────────────
      cloudsRef.current.forEach((c) => {
        drawCloud(ctx, c.x, c.y, c.w);
        if (stateRef.current === 'playing') {
          c.x -= c.speed * dt * FPS;
          if (c.x + c.w < -80) {
            c.x = W + 80;
            c.y = 30 + Math.random() * 100;
            c.w = 80 + Math.random() * 60;
          }
        }
      });

      // ── Wing animation phase ──────────────────────────────────────
      // idle  : gentle continuous hover via wingPhaseRef (1.2 Hz)
      // playing: flapPhaseRef advances 0→1 over ~0.35 s per tap
      if (stateRef.current === 'idle') {
        wingPhaseRef.current += 1.2 * Math.PI * 2 * dt;
      }
      if (stateRef.current === 'playing') {
        flapPhaseRef.current = Math.min(1, flapPhaseRef.current + dt / 0.35);
      }

      // ── Physics ───────────────────────────────────────────────────
      if (stateRef.current === 'playing') {
        catVRef.current += GRAVITY * dt;
        // Terminal-velocity cap so fast falls don't feel unfair
        catVRef.current = Math.min(catVRef.current, 900);
        catYRef.current += catVRef.current * dt;
        groundOffsetRef.current += PIPE_SPEED * dt;

        // Pipe spawning via time accumulator
        pipeTimerRef.current += dtMs;
        if (pipeTimerRef.current >= PIPE_SPAWN_MS) {
          pipeTimerRef.current -= PIPE_SPAWN_MS;
          const minTop = 60;
          const maxTop = H - GROUND_HEIGHT - PIPE_GAP - 60;
          const topHeight = minTop + Math.random() * (maxTop - minTop);
          pipesRef.current.push({ x: W + 10, topHeight, passed: false });
        }

        // Move & score pipes
        pipesRef.current.forEach((p) => {
          p.x -= PIPE_SPEED * dt;
          if (!p.passed && p.x + PIPE_WIDTH < CAT_X) {
            p.passed = true;
            scoreRef.current++;
            if (scoreRef.current > bestRef.current) {
              bestRef.current = scoreRef.current;
            }
          }
        });
        pipesRef.current = pipesRef.current.filter((p) => p.x > -PIPE_WIDTH - 10);

        // ── Ceiling clamp — stop the cat, don't kill it ──────────────
        if (catYRef.current - CAT_RADIUS < 10) {
          catYRef.current = 10 + CAT_RADIUS;
          catVRef.current = 0;
        }

        // ── Collision detection ──────────────────────────────────────
        const died =
          catYRef.current + CAT_RADIUS > H - GROUND_HEIGHT ||
          pipesRef.current.some((p) => {
            const inX = CAT_X + CAT_RADIUS - 8 > p.x && CAT_X - CAT_RADIUS + 8 < p.x + PIPE_WIDTH;
            const inTopPipe = catYRef.current - CAT_RADIUS + 8 < p.topHeight;
            const inBotPipe = catYRef.current + CAT_RADIUS - 8 > p.topHeight + PIPE_GAP;
            return inX && (inTopPipe || inBotPipe);
          });

        if (died) {
          stateRef.current = 'dead';
          flashRef.current = 10;
          catVRef.current = -2 * FPS * 0.016; // small upward bounce on death
        }
      }

      // ── Idle bobbing (centred vertically) ────────────────────────
      if (stateRef.current === 'idle') {
        catYRef.current = canvas.height * 0.5 + Math.sin(now / 350) * 5;
        groundOffsetRef.current += 0.5 * dt * FPS;
      }

      // ── Dead cat falls ────────────────────────────────────────────
      if (stateRef.current === 'dead') {
        catVRef.current += GRAVITY * dt;
        catYRef.current += catVRef.current * dt;
        catYRef.current = Math.min(catYRef.current, H - GROUND_HEIGHT - CAT_RADIUS);
      }

      // ── Draw pipes ────────────────────────────────────────────────
      pipesRef.current.forEach((p) => {
        drawPipe(ctx, p.x, p.topHeight, H, GROUND_HEIGHT);
      });

      // ── Ground ────────────────────────────────────────────────────
      drawGround(ctx, W, H, groundOffsetRef.current);

      // ── Cat sprite ────────────────────────────────────────────────
      // Velocity (px/s) → rotation angle, Flappy Bird style:
      //   flap peak  ≈ -372 px/s → −16° (slight nose-up)
      //   level      ≈    0 px/s →   0° (horizontal)
      //   falling    ≈ +300 px/s → +25° (nose-down)
      //   dead                   → +25° (locked nose-down)
      const angle = stateRef.current === 'dead'
        ? 0.44
        : Math.max(-0.28, Math.min(0.44, catVRef.current / 600));

      // ── Wing angle ────────────────────────────────────────────────
      // idle   : gentle continuous hover (wingPhaseRef, slow sine)
      // playing: one arc per tap (flapPhaseRef 0→1, sin gives 0→max→0)
      // dead   : wings at rest (angle 0)
      let wingAngle = 0;
      if (stateRef.current === 'idle') {
        wingAngle = -Math.sin(wingPhaseRef.current) * 0.28;
      } else if (stateRef.current === 'playing') {
        // sin(phase×π) gives a smooth single-stroke arc per tap
        wingAngle = -Math.sin(flapPhaseRef.current * Math.PI) * 0.52;
      }

      if (imageLoadedRef.current && wingCanvasRef.current && bodyCanvasRef.current) {
        const S = SPRITE_SIZE;
        const { x: pivNx, y: pivNy } = wingPivotRef.current;
        // Pivot in display coords (sprite centred at 0,0)
        const pivDx = (pivNx - 0.5) * S;
        const pivDy = (pivNy - 0.5) * S;

        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.translate(CAT_X, catYRef.current);
        ctx.rotate(angle); // overall body tilt (velocity-based)

        // Draw wings BEHIND the body; rotate only the wing canvas around its
        // attachment point so the rest of the sprite stays completely still.
        ctx.save();
        ctx.translate(pivDx, pivDy);     // move origin to attachment point
        ctx.rotate(wingAngle);            // flap the wings around that point
        // Draw the full-size wing canvas offset so its pivot pixel sits at origin
        ctx.drawImage(wingCanvasRef.current, -S / 2 - pivDx, -S / 2 - pivDy, S, S);
        ctx.restore();

        // Draw the body on top — no extra transform, perfectly stable
        ctx.drawImage(bodyCanvasRef.current, -S / 2, -S / 2, S, S);

        ctx.restore();
      } else if (imageLoadedRef.current && processedImageRef.current) {
        // Fallback: full sprite without per-wing animation
        ctx.save();
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.translate(CAT_X, catYRef.current);
        ctx.rotate(angle);
        ctx.drawImage(processedImageRef.current, -SPRITE_SIZE / 2, -SPRITE_SIZE / 2, SPRITE_SIZE, SPRITE_SIZE);
        ctx.restore();
      } else {
        drawCat(ctx, CAT_X, catYRef.current, angle);
      }

      // ── Score ─────────────────────────────────────────────────────
      if (stateRef.current === 'playing' || stateRef.current === 'dead') {
        ctx.textAlign = 'center';
        ctx.font = 'bold 38px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillText(String(scoreRef.current), W / 2 + 2, 60 + 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(String(scoreRef.current), W / 2, 60);
      }

      // ── Idle screen ───────────────────────────────────────────────
      if (stateRef.current === 'idle') {
        // Panel
        const pw = 230, ph = 120;
        const px = (W - pw) / 2, py = H * 0.55;
        ctx.fillStyle = 'rgba(0,0,0,0.38)';
        drawRoundRect(ctx, px, py, pw, ph, 18);
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.font = 'bold 30px system-ui, sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('FLAPPY CAT', W / 2, py + 42);

        ctx.font = '17px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillText('Tap or click to start!', W / 2, py + 74);

        if (bestRef.current > 0) {
          ctx.font = '14px system-ui, sans-serif';
          ctx.fillStyle = 'rgba(255,255,200,0.85)';
          ctx.fillText(`Best: ${bestRef.current}`, W / 2, py + 103);
        }
      }

      // ── Game over screen ──────────────────────────────────────────
      if (stateRef.current === 'dead') {
        const pw = 240, ph = 160;
        const px = (W - pw) / 2, py = H * 0.48 - ph / 2;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        drawRoundRect(ctx, px, py, pw, ph, 20);
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.font = 'bold 30px system-ui, sans-serif';
        ctx.fillStyle = '#F87171'; // red-400
        ctx.fillText('GAME OVER', W / 2, py + 44);

        ctx.font = '20px system-ui, sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText(`Score: ${scoreRef.current}`, W / 2, py + 76);

        ctx.font = '16px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(255,255,200,0.9)';
        ctx.fillText(`Best: ${bestRef.current}`, W / 2, py + 104);

        // Restart button
        const bw = 160, bh = 40;
        const bx = (W - bw) / 2, by = py + 116;
        ctx.fillStyle = '#22C55E';
        drawRoundRect(ctx, bx, by, bw, bh, 10);
        ctx.fill();
        ctx.font = 'bold 18px system-ui, sans-serif';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillText('Tap to Restart', W / 2, by + 27);
      }
    };

    rafRef.current = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafRef.current);
      canvas.removeEventListener('mousedown', onPointer);
      canvas.removeEventListener('touchstart', onPointer);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', resize);
    };
  }, [flap]);

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: '#0f172a',
        overflow: 'hidden',
        userSelect: 'none',
        WebkitUserSelect: 'none',
      }}
    >
      <canvas
        ref={canvasRef}
        style={{ display: 'block', cursor: 'pointer', touchAction: 'none' }}
      />
    </div>
  );
}
