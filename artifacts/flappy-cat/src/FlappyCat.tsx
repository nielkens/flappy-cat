import { supabase } from "./lib/supabase";
import { useEffect, useRef, useCallback } from 'react';

// ─── Game constants ───────────────────────────────────────────────────────────
const FPS           = 60;
const GRAVITY       = 19 * FPS;      // 1140 px/s² — snappy natural fall
const FLAP_VELOCITY = -7.0 * FPS;   // -420 px/s  — smooth, controllable arc
const PIPE_SPEED    = 3.6 * FPS;    // 216 px/s
const PIPE_WIDTH    = 62;
const PIPE_GAP      = 195;
const PIPE_SPAWN_MS = 1800;
const GROUND_HEIGHT = 64;
const SPRITE_SIZE   = 80;
const CAT_RADIUS    = 22;
const CAT_X         = 90;

// Wing crop — left portion of the sprite (normalised [0,1])
const WN_X = 0.00, WN_Y = 0.22;   // top-left of crop in sprite coords
const WN_W = 0.41, WN_H = 0.55;   // width / height of crop
// Pivot = right-center of crop (attachment point where wing meets body)
const WN_PX = WN_X + WN_W;        // 0.41
const WN_PY = WN_Y + WN_H * 0.5;  // 0.495

// Background themes
const BG_SCORES = [0, 20, 40, 60, 80] as const;
type BgTheme = 'morning' | 'sunset' | 'night' | 'neon' | 'space';
const BG_THEMES: BgTheme[] = ['morning', 'sunset', 'night', 'neon', 'space'];
const getBgIdx = (score: number): number => {
  for (let i = BG_SCORES.length - 1; i >= 0; i--)
    if (score >= BG_SCORES[i]) return i;
  return 0;
};

// ─── Types ────────────────────────────────────────────────────────────────────
interface Pipe      { x: number; topHeight: number; passed: boolean; }
interface Cloud     { x: number; y: number; w: number; speed: number; }
interface StarDot   { x: number; y: number; r: number; phase: number; spd: number; }
interface SpaceDust { x: number; y: number; vx: number; vy: number; r: number; alpha: number; col: string; }
interface ScorePop  { x: number; y: number; alpha: number; }
type GameState = 'idle' | 'playing' | 'dead';

// ─── Utility ─────────────────────────────────────────────────────────────────
function rrect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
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

function spawnDust(W: number, H: number): SpaceDust {
  const cols = ['#FFFFFF', '#AAB4FF', '#CCBBFF', '#E0D8FF'];
  return {
    x: Math.random() * W,
    y: Math.random() * (H - GROUND_HEIGHT),
    vx: -(0.4 + Math.random() * 0.8),
    vy: (Math.random() - 0.5) * 12,
    r: 0.5 + Math.random() * 2,
    alpha: 0.15 + Math.random() * 0.55,
    col: cols[Math.floor(Math.random() * cols.length)],
  };
}

// ─── Cat fallback (before sprite loads) ──────────────────────────────────────
function drawCat(ctx: CanvasRenderingContext2D, cx: number, cy: number, bodyAngle: number, wingAngle = 0) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(bodyAngle);
  // wing (behind body)
  ctx.save();
  ctx.translate(-4, 0);
  ctx.rotate(wingAngle);
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(-18,-16); ctx.lineTo(-12,8); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(0,4); ctx.lineTo(-16,16); ctx.lineTo(-8,10); ctx.closePath(); ctx.fill();
  ctx.restore();
  // body
  ctx.fillStyle = '#F97316';
  ctx.beginPath(); ctx.ellipse(0, 0, 19, 15, 0, 0, Math.PI*2); ctx.fill();
  // belly
  ctx.fillStyle = '#FDBA74';
  ctx.beginPath(); ctx.ellipse(4, 4, 10, 8, 0, 0, Math.PI*2); ctx.fill();
  // ears
  ctx.fillStyle = '#F97316';
  [[-8,-13,-16,-24,-2,-18],[4,-13,10,-24,14,-16]].forEach(([x1,y1,x2,y2,x3,y3])=>{
    ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.lineTo(x3,y3); ctx.closePath(); ctx.fill();
  });
  // mask
  ctx.fillStyle = '#1C1917';
  ctx.beginPath(); ctx.ellipse(2,-6,14,9,0,0,Math.PI*2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(0,-10,10,6,0,0,Math.PI*2); ctx.fill();
  // eyes
  [[-4,-7],[8,-7]].forEach(([ex,ey])=>{
    ctx.fillStyle='#FFF'; ctx.beginPath(); ctx.ellipse(ex,ey,5,5,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#000'; ctx.beginPath(); ctx.ellipse(ex+1,ey,3,3,0,0,Math.PI*2); ctx.fill();
  });
  // nose
  ctx.fillStyle='#FDA4AF'; ctx.beginPath(); ctx.ellipse(2,-2,3,2,0,0,Math.PI*2); ctx.fill();
  ctx.restore();
}

// ─── Pipe (redesigned) ────────────────────────────────────────────────────────
function drawPipe(ctx: CanvasRenderingContext2D, x: number, topHeight: number, canvasH: number, groundH: number) {
  const floor  = canvasH - groundH;
  const capW   = PIPE_WIDTH + 16;
  const capH   = 30;
  const capX   = x - (capW - PIPE_WIDTH) / 2;

  // ── Stone palette ──────────────────────────────────────────────────────────
  const S_MORTAR = 'rgba(0,0,0,0.22)';
  const MOSS     = 'rgba(68,110,28,0.82)';
  const VINE_STR = '#3D6B18';
  const LEAF_STR = '#62A030';
  const GRASS    = '#78CC48';

  // ── Stone shaft (body) ─────────────────────────────────────────────────────
  const drawShaft = (sx: number, sy: number, sw: number, sh: number) => {
    if (sh <= 0) return;

    // Base stone gradient: lit left face → shadow right face
    const hg = ctx.createLinearGradient(sx, 0, sx + sw, 0);
    hg.addColorStop(0,    '#CEC0AE');
    hg.addColorStop(0.12, '#A89880');
    hg.addColorStop(0.80, '#887060');
    hg.addColorStop(1,    '#6A5848');
    ctx.fillStyle = hg;
    ctx.fillRect(sx, sy, sw, sh);

    // Horizontal block courses (ashlar masonry pattern)
    const courseH = 28;
    for (let by = sy; by < sy + sh; by += courseH) {
      // Mortar joint
      ctx.fillStyle = S_MORTAR;
      ctx.fillRect(sx, by, sw, 2);
      // Subtle top-of-block catch light
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fillRect(sx, by + 2, sw, 5);
      // Alternating vertical seam → ashlar look
      const row   = Math.floor((by - sy) / courseH);
      const seamX = sx + sw * (row % 2 === 0 ? 0.55 : 0.35);
      ctx.fillStyle = 'rgba(0,0,0,0.14)';
      ctx.fillRect(seamX, by + 2, 1.5, courseH - 2);
      // Hairline crack on every 3rd block
      if (row % 3 === 1) {
        ctx.strokeStyle = 'rgba(0,0,0,0.18)';
        ctx.lineWidth   = 1;
        ctx.beginPath();
        ctx.moveTo(sx + sw * 0.62, by + 8);
        ctx.lineTo(sx + sw * 0.57, by + 15);
        ctx.lineTo(sx + sw * 0.63, by + 22);
        ctx.stroke();
      }
    }

    // Left edge highlight strip
    const lg = ctx.createLinearGradient(sx, 0, sx + 7, 0);
    lg.addColorStop(0, 'rgba(255,255,255,0.30)');
    lg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = lg;
    ctx.fillRect(sx, sy, 7, sh);

    // Right edge shadow strip
    const rg = ctx.createLinearGradient(sx + sw - 8, 0, sx + sw, 0);
    rg.addColorStop(0, 'rgba(0,0,0,0)');
    rg.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = rg;
    ctx.fillRect(sx + sw - 8, sy, 8, sh);

    // Moss blobs at block corners
    ctx.fillStyle = MOSS;
    for (let my = sy + courseH * 0.5; my < sy + sh - 6; my += courseH) {
      ctx.beginPath();
      ctx.ellipse(sx + sw - 7, my + 4, 7, 4, 0.4, 0, Math.PI * 2);
      ctx.fill();
      if (Math.floor((my - sy) / courseH) % 2 === 0) {
        ctx.beginPath();
        ctx.ellipse(sx + 8, my + 5, 6, 3, -0.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };

  // ── Ornate stone cap ───────────────────────────────────────────────────────
  const drawCap = (cx2: number, cy2: number, cw2: number, ch2: number, isTop: boolean) => {
    // Cap body — slightly lighter, warmer tone than shaft
    const hg = ctx.createLinearGradient(cx2, 0, cx2 + cw2, 0);
    hg.addColorStop(0,    '#D4C6B2');
    hg.addColorStop(0.10, '#BAA890');
    hg.addColorStop(0.82, '#907A64');
    hg.addColorStop(1,    '#6A5844');
    ctx.fillStyle = hg;
    rrect(ctx, cx2, cy2, cw2, ch2, 5);
    ctx.fill();

    // Top-face catch light
    const tg = ctx.createLinearGradient(cx2, cy2, cx2, cy2 + 8);
    tg.addColorStop(0, 'rgba(255,255,255,0.38)');
    tg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = tg;
    ctx.fillRect(cx2 + 5, cy2, cw2 - 10, 8);

    // Bottom shadow
    const bg = ctx.createLinearGradient(cx2, cy2 + ch2 - 6, cx2, cy2 + ch2);
    bg.addColorStop(0, 'rgba(0,0,0,0)');
    bg.addColorStop(1, 'rgba(0,0,0,0.28)');
    ctx.fillStyle = bg;
    ctx.fillRect(cx2 + 5, cy2 + ch2 - 6, cw2 - 10, 6);

    // Left bevel highlight
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(cx2, cy2, 5, ch2);
    // Right bevel shadow
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(cx2 + cw2 - 5, cy2, 5, ch2);

    // Engraved detail lines (carved stonework)
    ctx.strokeStyle = 'rgba(0,0,0,0.20)';
    ctx.lineWidth   = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx2 + 7, cy2 + 7);
    ctx.lineTo(cx2 + cw2 - 7, cy2 + 7);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath();
    ctx.moveTo(cx2 + 7, cy2 + 8.5);
    ctx.lineTo(cx2 + cw2 - 7, cy2 + 8.5);
    ctx.stroke();

    // Gap-facing decorations ────────────────────────────────────────────────
    const gapY = isTop ? cy2 + ch2 : cy2;  // edge that faces the opening
    const dir  = isTop ? 1 : -1;            // +1 downward, -1 upward

    // Moss fringe along gap edge
    ctx.fillStyle = MOSS;
    for (let mx = cx2 + 5; mx < cx2 + cw2 - 5; mx += 12) {
      ctx.beginPath();
      ctx.ellipse(mx + 3, gapY, 5, 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Tiny grass tufts growing from gap edge
    ctx.strokeStyle = GRASS;
    ctx.lineWidth   = 1.5;
    ctx.lineCap     = 'round';
    for (let gx = cx2 + 8; gx < cx2 + cw2 - 6; gx += 9) {
      const h = 5 + (Math.sin(gx * 0.73) > 0.2 ? 3 : 0);
      ctx.beginPath(); ctx.moveTo(gx,     gapY); ctx.lineTo(gx - 2, gapY + dir * h);       ctx.stroke();
      ctx.beginPath(); ctx.moveTo(gx + 3, gapY); ctx.lineTo(gx + 5, gapY + dir * (h - 2)); ctx.stroke();
    }

    // Hanging vines with leaves
    ctx.lineWidth = 1.5;
    for (let vx = cx2 + 12; vx < cx2 + cw2 - 10; vx += 20) {
      const vLen = 14 + (Math.sin(vx * 1.1) > 0 ? 9 : 4);
      ctx.strokeStyle = VINE_STR;
      ctx.lineCap     = 'round';
      ctx.beginPath();
      ctx.moveTo(vx, gapY);
      ctx.bezierCurveTo(
        vx - 4, gapY + dir * vLen * 0.38,
        vx + 4, gapY + dir * vLen * 0.65,
        vx,     gapY + dir * vLen,
      );
      ctx.stroke();
      // Leaf at vine tip
      ctx.fillStyle = LEAF_STR;
      ctx.beginPath();
      ctx.ellipse(vx - 4, gapY + dir * (vLen - 4), 5, 3, dir * -0.55, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  // ── Top pillar ─────────────────────────────────────────────────────────────
  const topBody = Math.max(0, topHeight - capH);
  drawShaft(x, 0, PIPE_WIDTH, topBody);
  drawCap(capX, topHeight - capH, capW, capH, true);

  // ── Bottom pillar ──────────────────────────────────────────────────────────
  const botY = topHeight + PIPE_GAP;
  const botH = Math.max(0, floor - botY);
  drawCap(capX, botY, capW, capH, false);
  drawShaft(x, botY + capH, PIPE_WIDTH, botH - capH);
}

// ─── Ground (theme-aware) ─────────────────────────────────────────────────────
interface GroundPalette { sod: string; soil: string; tip: string; flowers: string[]; }
const GROUND_PAL: Record<BgTheme, GroundPalette> = {
  morning: { sod:'#4CAF50', soil:'#8B5E3C', tip:'#34C759', flowers:['#FF6B6B','#FFD93D','#FF9FF3','#74B9FF'] },
  sunset:  { sod:'#2D5A1F', soil:'#6B3A1A', tip:'#3A7A2A', flowers:['#FF6B35','#FFB347','#FF8C00'] },
  night:   { sod:'#1A3C1A', soil:'#1A1A1A', tip:'#2A4A2A', flowers:['#6B88FF','#B088FF','#88AAFF'] },
  neon:    { sod:'#10001F', soil:'#0A0014', tip:'#2A0050', flowers:['#00FFFF','#FF00FF','#FF1493'] },
  space:   { sod:'#37474F', soil:'#1C2833', tip:'#455A64', flowers:['#78909C','#90A4AE'] },
};

function drawGround(ctx: CanvasRenderingContext2D, W: number, H: number, offset: number, theme: BgTheme) {
  const p  = GROUND_PAL[theme];
  const gy = H - GROUND_HEIGHT;

  // Soil base
  ctx.fillStyle = p.soil;
  ctx.fillRect(0, gy, W, GROUND_HEIGHT);

  // Sod strip
  ctx.fillStyle = p.sod;
  ctx.fillRect(0, gy, W, 14);

  // Grass tips (scrolling jagged)
  ctx.fillStyle = p.tip;
  for (let gx = -16; gx < W + 16; gx += 10) {
    const ox = ((gx - offset * 0.55) % (W + 32) + W + 32) % (W + 32) - 16;
    ctx.beginPath(); ctx.moveTo(ox, gy); ctx.lineTo(ox + 4, gy - 7); ctx.lineTo(ox + 8, gy); ctx.fill();
  }

  // Soil texture bands
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  for (let i = 0; i < 3; i++) ctx.fillRect(0, gy + 16 + i * 13, W, 5);

  // Flowers / neon sparks
  if (theme === 'neon') {
    // Neon glow line at sod edge
    const ng = ctx.createLinearGradient(0, gy, 0, gy + 8);
    ng.addColorStop(0, 'rgba(0,255,255,0.75)'); ng.addColorStop(1, 'rgba(0,255,255,0)');
    ctx.fillStyle = ng; ctx.fillRect(0, gy, W, 8);
    ng.addColorStop(0, 'rgba(255,0,255,0.45)'); ng.addColorStop(1, 'rgba(255,0,255,0)');
    ctx.fillStyle = ng; ctx.fillRect(0, gy, W, 5);
  } else {
    p.flowers.forEach((fc, fi) => {
      for (let fx = fi * 35; fx < W + 40; fx += 85 + fi * 20) {
        const ox = ((fx - offset * 0.45 + fi * 50) % (W + 70) + W + 70) % (W + 70) - 35;
        ctx.fillStyle = fc;
        ctx.beginPath(); ctx.arc(ox, gy - 4, 4, 0, Math.PI*2); ctx.fill();
        ctx.strokeStyle = p.tip; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(ox, gy); ctx.lineTo(ox, gy + 10); ctx.stroke();
      }
    });
  }
}

// ─── Cloud ────────────────────────────────────────────────────────────────────
function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, theme: BgTheme) {
  if (theme === 'neon' || theme === 'space') return;
  const h = w * 0.42;
  const col = theme === 'sunset' ? 'rgba(110,50,20,0.50)'
            : theme === 'night'  ? 'rgba(25,45,75,0.45)'
            : 'rgba(255,255,255,0.90)';
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.ellipse(x, y, w * 0.5, h * 0.55, 0, 0, Math.PI*2);
  ctx.ellipse(x - w * 0.28, y + h * 0.18, w * 0.30, h * 0.40, 0, 0, Math.PI*2);
  ctx.ellipse(x + w * 0.29, y + h * 0.10, w * 0.33, h * 0.42, 0, 0, Math.PI*2);
  ctx.fill();
  if (theme === 'morning') {
    const sg = ctx.createLinearGradient(x, y - h * 0.4, x, y + h * 0.6);
    sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(1, 'rgba(200,220,255,0.22)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.5, h * 0.55, 0, 0, Math.PI*2);
    ctx.ellipse(x - w * 0.28, y + h * 0.18, w * 0.30, h * 0.40, 0, 0, Math.PI*2);
    ctx.ellipse(x + w * 0.29, y + h * 0.10, w * 0.33, h * 0.42, 0, 0, Math.PI*2);
    ctx.fill();
  }
}

// ─── Background ───────────────────────────────────────────────────────────────
function drawBg(
  ctx: CanvasRenderingContext2D, W: number, H: number, theme: BgTheme,
  stars: StarDot[], dust: SpaceDust[], now: number
) {
  const skyH = H - GROUND_HEIGHT;
  // Sky gradient
  const sk = ctx.createLinearGradient(0, 0, 0, skyH);
  if (theme === 'morning') {
    sk.addColorStop(0, '#5BBDDE'); sk.addColorStop(0.65, '#89D4ED'); sk.addColorStop(1, '#C8F0FF');
  } else if (theme === 'sunset') {
    sk.addColorStop(0, '#B5341E'); sk.addColorStop(0.35, '#E05830'); sk.addColorStop(0.72, '#F0963A'); sk.addColorStop(1, '#FFC850');
  } else if (theme === 'night') {
    sk.addColorStop(0, '#0C1820'); sk.addColorStop(0.55, '#142030'); sk.addColorStop(1, '#1C2D40');
  } else if (theme === 'neon') {
    sk.addColorStop(0, '#080018'); sk.addColorStop(0.55, '#100025'); sk.addColorStop(1, '#1A003D');
  } else {
    sk.addColorStop(0, '#000005'); sk.addColorStop(0.55, '#010012'); sk.addColorStop(1, '#020018');
  }
  ctx.fillStyle = sk; ctx.fillRect(0, 0, W, skyH);

  if (theme === 'morning') {
    // Sun
    const sx = W * 0.84, sy = 58;
    const sg = ctx.createRadialGradient(sx, sy, 18, sx, sy, 130);
    sg.addColorStop(0, 'rgba(255,240,90,0.9)'); sg.addColorStop(0.4, 'rgba(255,200,50,0.35)'); sg.addColorStop(1, 'rgba(255,150,20,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, 130, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#FFE55C'; ctx.beginPath(); ctx.arc(sx, sy, 28, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#FFD700'; ctx.beginPath(); ctx.arc(sx, sy, 19, 0, Math.PI*2); ctx.fill();
    // Warm haze near ground
    const hz = ctx.createLinearGradient(0, skyH * 0.58, 0, skyH);
    hz.addColorStop(0, 'rgba(255,235,180,0)'); hz.addColorStop(1, 'rgba(255,225,140,0.18)');
    ctx.fillStyle = hz; ctx.fillRect(0, skyH * 0.58, W, skyH * 0.42);
  }

  if (theme === 'sunset') {
    const sx = W * 0.80, sy = skyH * 0.80;
    const sg = ctx.createRadialGradient(sx, sy, 24, sx, sy, 140);
    sg.addColorStop(0, 'rgba(255,110,10,0.95)'); sg.addColorStop(0.4, 'rgba(255,70,0,0.4)'); sg.addColorStop(1, 'rgba(210,40,0,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.arc(sx, sy, 140, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#FF5F00'; ctx.beginPath(); ctx.arc(sx, sy, 34, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#FFB347'; ctx.beginPath(); ctx.arc(sx, sy, 20, 0, Math.PI*2); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.06;
    for (let i = 0; i < 6; i++) {
      const ang = -0.35 + i * 0.12;
      ctx.fillStyle = '#FFD700'; ctx.beginPath();
      ctx.moveTo(sx, sy); ctx.lineTo(sx + Math.cos(ang) * W * 1.5, sy + Math.sin(ang) * H);
      ctx.lineTo(sx + Math.cos(ang + 0.055) * W * 1.5, sy + Math.sin(ang + 0.055) * H); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  if (theme === 'night') {
    const mx = W * 0.16, my = 68;
    const mg = ctx.createRadialGradient(mx, my, 14, mx, my, 85);
    mg.addColorStop(0, 'rgba(210,220,255,0.35)'); mg.addColorStop(1, 'rgba(140,160,220,0)');
    ctx.fillStyle = mg; ctx.beginPath(); ctx.arc(mx, my, 85, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#E8EAF6'; ctx.beginPath(); ctx.arc(mx, my, 22, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#C8CCE8'; ctx.beginPath(); ctx.arc(mx + 6, my - 4, 6, 0, Math.PI*2); ctx.fill();
    stars.forEach(s => {
      const op = 0.45 + 0.55 * Math.sin(s.phase + now * 0.001 * s.spd);
      ctx.fillStyle = `rgba(255,255,255,${op.toFixed(2)})`;
      ctx.beginPath(); ctx.arc(s.x * W, s.y * skyH, s.r, 0, Math.PI*2); ctx.fill();
    });
  }

  if (theme === 'neon') {
    // Sparse stars
    stars.slice(0, 28).forEach(s => {
      const op = 0.25 + 0.20 * Math.sin(s.phase + now * 0.001 * s.spd);
      ctx.fillStyle = `rgba(180,155,255,${op.toFixed(2)})`;
      ctx.beginPath(); ctx.arc(s.x * W, s.y * skyH, s.r * 0.65, 0, Math.PI*2); ctx.fill();
    });
    // Far building silhouettes
    const bxs  = [0.03,0.11,0.19,0.28,0.36,0.45,0.52,0.60,0.68,0.77,0.85,0.92];
    const bhs  = [0.30,0.48,0.26,0.58,0.38,0.52,0.28,0.43,0.50,0.36,0.56,0.42];
    ctx.fillStyle = 'rgba(16,0,32,0.92)';
    bxs.forEach((bx, i) => {
      const bh = skyH * bhs[i];
      ctx.fillRect(bx * W, skyH - bh, 0.065 * W, bh);
    });
    // Neon window glow
    const ncols = ['#00FFFF','#FF00FF','#FF1493','#7B00FF','#00FF88'];
    bxs.forEach((bx, i) => {
      const bh = skyH * bhs[i];
      for (let row = 0; row < 7; row++) {
        for (let col = 0; col < 2; col++) {
          if (Math.sin(bx * 99 + row * 7 + col * 4) > 0.15) {
            ctx.fillStyle = ncols[(i + row + col) % ncols.length];
            ctx.globalAlpha = 0.35 + 0.25 * Math.sin(now * 0.001 + i + row);
            ctx.fillRect(bx * W + col * 0.022 * W + 0.012 * W, skyH - bh + row * 22 + 14, 0.011 * W, 9);
            ctx.globalAlpha = 1;
          }
        }
      }
    });
  }

  if (theme === 'space') {
    stars.forEach(s => {
      const op = 0.35 + 0.65 * Math.sin(s.phase + now * 0.0005 * s.spd);
      ctx.fillStyle = `rgba(255,255,255,${op.toFixed(2)})`;
      ctx.beginPath(); ctx.arc(s.x * W, s.y * skyH, s.r, 0, Math.PI*2); ctx.fill();
    });
    // Planet
    const pg = ctx.createRadialGradient(W * 0.74, 95, 10, W * 0.74, 95, 55);
    pg.addColorStop(0, '#7B68EE'); pg.addColorStop(0.7, '#483D8B'); pg.addColorStop(1, '#18103A');
    ctx.fillStyle = pg; ctx.beginPath(); ctx.arc(W * 0.74, 95, 55, 0, Math.PI*2); ctx.fill();
    ctx.save(); ctx.strokeStyle = 'rgba(155,135,200,0.45)'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.ellipse(W * 0.74, 95, 76, 18, -0.3, 0, Math.PI*2); ctx.stroke();
    ctx.restore();
    // Space dust
    dust.forEach(d => {
      ctx.fillStyle = d.col; ctx.globalAlpha = d.alpha;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI*2); ctx.fill();
      ctx.globalAlpha = 1;
    });
  }
}

// ─── Midground parallax ───────────────────────────────────────────────────────
function drawMidground(ctx: CanvasRenderingContext2D, W: number, H: number, theme: BgTheme, offset: number) {
  const gy = H - GROUND_HEIGHT;
  if (theme === 'morning' || theme === 'sunset' || theme === 'night') {
    const col = theme === 'morning' ? '#4A9A50'
              : theme === 'sunset'  ? '#3A2416'
              : '#182818';
    const period = Math.round(W * 0.55);
    const ox     = -((offset * 0.22) % period);
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(ox - period, gy);
    for (let hx = ox - period; hx < W + period; hx += period) {
      ctx.bezierCurveTo(hx + period * 0.18, gy - 75, hx + period * 0.38, gy - 88, hx + period * 0.5, gy - 72);
      ctx.bezierCurveTo(hx + period * 0.62, gy - 56, hx + period * 0.82, gy - 10, hx + period, gy);
    }
    ctx.lineTo(W + period, gy + 5); ctx.lineTo(ox - period, gy + 5); ctx.closePath(); ctx.fill();
  }
  if (theme === 'neon') {
    const col2 = '#140028';
    const bws  = [0.075, 0.08, 0.065, 0.09, 0.07, 0.082, 0.064, 0.078];
    const bhs2 = [0.16,  0.26, 0.13,  0.32, 0.20, 0.28,  0.14,  0.22 ];
    ctx.fillStyle = col2;
    for (let i = 0; i < 8; i++) {
      const bx = ((i / 8) * W * 1.05 - offset * 0.45 + W) % (W + 80) - 40;
      const bh = (H - GROUND_HEIGHT) * bhs2[i];
      ctx.fillRect(bx, gy - bh, bws[i] * W, bh);
    }
  }
  if (theme === 'space') {
    ctx.fillStyle = '#263238';
    const period2 = 80;
    const ox2 = -((offset * 0.14) % period2);
    ctx.beginPath(); ctx.moveTo(ox2, gy);
    for (let rx = ox2; rx < W + period2; rx += period2) {
      ctx.bezierCurveTo(rx + 20, gy, rx + 28, gy - 18, rx + 40, gy - 16);
      ctx.bezierCurveTo(rx + 52, gy - 14, rx + 60, gy, rx + period2, gy);
    }
    ctx.lineTo(W + period2, gy + 5); ctx.lineTo(ox2, gy + 5); ctx.closePath(); ctx.fill();
  }
}

// ─── Component ────────────────────────────────────────────────────────────────
export default function FlappyCat() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const stateRef        = useRef<GameState>('idle');
  const catYRef         = useRef(0);
  const catVRef         = useRef(0);
  const pipesRef        = useRef<Pipe[]>([]);
  const scoreRef        = useRef(0);
  const bestRef         = useRef(0);
  const rafRef          = useRef(0);
  const cloudsRef       = useRef<Cloud[]>([]);
  const starsRef        = useRef<StarDot[]>([]);
  const dustRef         = useRef<SpaceDust[]>([]);
  const scorePopRef     = useRef<ScorePop[]>([]);
  const groundOffRef    = useRef(0);
  const midOffRef       = useRef(0);
  const flashRef        = useRef(0);
  const shakeRef        = useRef(0);
  const lastTimeRef     = useRef<number | null>(null);
  const pipeTimerRef    = useRef(0);
  const bgIdxRef        = useRef(0);
  const bgFadeRef       = useRef(0);
  const bgFadeOldRef    = useRef(0);
  const fadeInRef       = useRef(1);

  // Sprite refs
  const processedRef    = useRef<HTMLCanvasElement | null>(null);
  const wingCvsRef      = useRef<HTMLCanvasElement | null>(null);
  const bodyCvsRef      = useRef<HTMLCanvasElement | null>(null);
  const imageLoadedRef  = useRef(false);

  // Wing animation
  const wingPhaseRef    = useRef(0);
  const flapPhaseRef    = useRef(1);

  const initClouds = (W: number) => {
    cloudsRef.current = Array.from({ length: 6 }, (_, i) => ({
      x: (W / 6) * i + Math.random() * 55,
      y: 32 + Math.random() * 95,
      w: 80 + Math.random() * 75,
      speed: 0.22 + Math.random() * 0.28,
    }));
  };
  const initStars = () => {
    starsRef.current = Array.from({ length: 85 }, () => ({
      x: Math.random(), y: Math.random(),
      r: 0.5 + Math.random() * 1.6,
      phase: Math.random() * Math.PI * 2,
      spd: 0.5 + Math.random() * 2,
    }));
  };

  const resetGame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    catYRef.current     = canvas.height * 0.5;
    catVRef.current     = 0;
    pipesRef.current    = [];
    scoreRef.current    = 0;
    scorePopRef.current = [];
    groundOffRef.current = 0;
    midOffRef.current    = 0;
    flashRef.current     = 0;
    shakeRef.current     = 0;
    lastTimeRef.current  = null;
    pipeTimerRef.current = 0;
    bgIdxRef.current     = 0;
    bgFadeRef.current    = 0;
    bgFadeOldRef.current = 0;
    wingPhaseRef.current = 0;
    flapPhaseRef.current = 1;
    stateRef.current     = 'idle';
    fadeInRef.current    = 1;
  }, []);

  const flap = useCallback(() => {
    if (stateRef.current === 'idle') {
      stateRef.current     = 'playing';
      catVRef.current      = FLAP_VELOCITY * 0.82; // gentler first tap so cat doesn't shoot to top
      flapPhaseRef.current = 0;
    } else if (stateRef.current === 'playing') {
      catVRef.current      = FLAP_VELOCITY;
      flapPhaseRef.current = 0;
    } else if (stateRef.current === 'dead') {
      resetGame();
    }
  }, [resetGame]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    initStars();

    // ── Load & process sprite ──────────────────────────────────────────────────
    const img = new Image();
    img.src = import.meta.env.BASE_URL + 'flappycat.png?v=2';
    img.onload = () => {
      const iW = img.naturalWidth, iH = img.naturalHeight;

      // 1. Full bg-removed sprite via edge flood-fill
      const proc = document.createElement('canvas');
      proc.width = iW; proc.height = iH;
      const pCtx = proc.getContext('2d', { willReadFrequently: true })!;
      pCtx.drawImage(img, 0, 0);
      const id = pCtx.getImageData(0, 0, iW, iH);
      const px = id.data;

      const vis = new Uint8Array(iW * iH);
      const isBg = (pi: number) => {
        const a = px[pi + 3]; if (a < 10) return true;
        const r = px[pi], g = px[pi+1], b = px[pi+2];
        const br = (r + g + b) / 3;
        const mx = Math.max(r,g,b), mn = Math.min(r,g,b);
        const sat = mx === 0 ? 0 : (mx - mn) / mx;
        return br > 195 && sat < 0.20;
      };
      const qq: number[] = [];
      const seed2 = (x2: number, y2: number) => {
        const idx = y2 * iW + x2;
        if (!vis[idx] && isBg(idx * 4)) { vis[idx] = 1; qq.push(idx); }
      };
      for (let xi = 0; xi < iW; xi++) { seed2(xi, 0); seed2(xi, iH-1); }
      for (let yi = 0; yi < iH; yi++) { seed2(0, yi); seed2(iW-1, yi); }
      let qi2 = 0;
      while (qi2 < qq.length) {
        const cur = qq[qi2++], cy = Math.floor(cur / iW), cx2 = cur - cy * iW;
        for (const [nx, ny] of [[cx2+1,cy],[cx2-1,cy],[cx2,cy+1],[cx2,cy-1]] as [number,number][]) {
          if (nx >= 0 && nx < iW && ny >= 0 && ny < iH) {
            const ni = ny * iW + nx;
            if (!vis[ni] && isBg(ni * 4)) { vis[ni] = 1; qq.push(ni); }
          }
        }
      }
      for (let i = 0; i < iW * iH; i++) {
        if (vis[i]) {
          const pi = i * 4;
          const br = (px[pi] + px[pi+1] + px[pi+2]) / 3;
          const t  = Math.min(1, Math.max(0, (br - 190) / 40));
          px[pi+3] = Math.round(px[pi+3] * (1 - t));
        }
      }
      pCtx.putImageData(id, 0, 0);
      processedRef.current = proc;

      // 2. Wing crop canvas  (only the left portion of the sprite)
      const wx = Math.floor(WN_X * iW), wy = Math.floor(WN_Y * iH);
      const ww = Math.ceil(WN_W  * iW), wh = Math.ceil(WN_H  * iH);
      const wCvs = document.createElement('canvas');
      wCvs.width = ww; wCvs.height = wh;
      const wCtx2 = wCvs.getContext('2d')!;
      wCtx2.drawImage(proc, -wx, -wy);   // offset so wing region starts at (0,0)

      // 3. Body canvas — full sprite with wing rectangle erased (transparent)
      const bCvs = document.createElement('canvas');
      bCvs.width = iW; bCvs.height = iH;
      const bCtx2 = bCvs.getContext('2d')!;
      bCtx2.drawImage(proc, 0, 0);
      bCtx2.globalCompositeOperation = 'destination-out';
      bCtx2.fillStyle = '#000';
      bCtx2.fillRect(wx, wy, ww, wh);
      bCtx2.globalCompositeOperation = 'source-over';

      wingCvsRef.current = wCvs;
      bodyCvsRef.current = bCvs;
      imageLoadedRef.current = true;
    };

    // ── Resize ─────────────────────────────────────────────────────────────────
    const resize = () => {
      const maxW = Math.min(window.innerWidth, 430);
      const maxH = Math.min(window.innerHeight, 932);
      canvas.width  = maxW;
      canvas.height = maxH;
      canvas.style.width  = maxW + 'px';
      canvas.style.height = maxH + 'px';
      if (stateRef.current === 'idle') catYRef.current = maxH * 0.5;
      initClouds(maxW);
      dustRef.current = Array.from({ length: 45 }, () => spawnDust(maxW, maxH));
    };
    resize();
    window.addEventListener('resize', resize);

    // ── Events ─────────────────────────────────────────────────────────────────
    const onPointer = (e: MouseEvent | TouchEvent) => { e.preventDefault(); flap(); };
    const onKey     = (e: KeyboardEvent) => { if (e.code === 'Space' || e.code === 'ArrowUp') flap(); };
    canvas.addEventListener('mousedown', onPointer);
    canvas.addEventListener('touchstart', onPointer, { passive: false });
    window.addEventListener('keydown', onKey);

    // ── Game loop ──────────────────────────────────────────────────────────────
    const loop = (now: number) => {
      rafRef.current = requestAnimationFrame(loop);

      const W = canvas.width, H = canvas.height;
      if (!lastTimeRef.current) lastTimeRef.current = now;
      const dtMs = Math.min(now - lastTimeRef.current, 50);
      const dt   = dtMs / 1000;
      lastTimeRef.current = now;

      const state = stateRef.current;

      // Screen shake
      let shakeX = 0, shakeY = 0;
      if (shakeRef.current > 0) {
        shakeRef.current = Math.max(0, shakeRef.current - dt * 5.5);
        shakeX = (Math.random() - 0.5) * shakeRef.current * 13;
        shakeY = (Math.random() - 0.5) * shakeRef.current * 9;
      }

      // Background theme + fade
      const newIdx = getBgIdx(scoreRef.current);
      if (newIdx !== bgIdxRef.current) {
        bgFadeOldRef.current = bgIdxRef.current;
        bgIdxRef.current     = newIdx;
        bgFadeRef.current    = 1.0;
      }
      bgFadeRef.current = Math.max(0, bgFadeRef.current - dt / 0.85);
      const theme    = BG_THEMES[bgIdxRef.current];
      const oldTheme = BG_THEMES[bgFadeOldRef.current];

      ctx.save();
      ctx.translate(shakeX, shakeY);

      // Draw new background
      drawBg(ctx, W, H, theme, starsRef.current, dustRef.current, now);
      // Cross-fade old background on top
      if (bgFadeRef.current > 0) {
        ctx.save(); ctx.globalAlpha = bgFadeRef.current;
        drawBg(ctx, W, H, oldTheme, starsRef.current, dustRef.current, now);
        ctx.restore();
      }

      // Midground parallax
      drawMidground(ctx, W, H, theme, midOffRef.current);

      // Clouds
      cloudsRef.current.forEach(c => {
        drawCloud(ctx, c.x, c.y, c.w, theme);
        if (state === 'playing') {
          c.x -= c.speed * PIPE_SPEED * 0.35 * dt;
          if (c.x + c.w < -110) {
            c.x = W + 80; c.y = 28 + Math.random() * 105; c.w = 80 + Math.random() * 75;
          }
        }
      });

      // ── Physics ───────────────────────────────────────────────────────────────
      if (state === 'playing') {
        catVRef.current  = Math.min(catVRef.current + GRAVITY * dt, 850);
        catYRef.current += catVRef.current * dt;
        groundOffRef.current += PIPE_SPEED * dt;
        midOffRef.current    += PIPE_SPEED * 0.25 * dt;

        // Space dust drift
        dustRef.current.forEach(d => {
          d.x += d.vx * FPS * dt;
          d.y += d.vy * dt;
          if (d.x < -8) { const nd = spawnDust(W, H); nd.x = W + 6; Object.assign(d, nd); }
        });

        // Pipe spawning
        pipeTimerRef.current += dtMs;
        if (pipeTimerRef.current >= PIPE_SPAWN_MS) {
          pipeTimerRef.current -= PIPE_SPAWN_MS;
          const minTop = 60, maxTop = H - GROUND_HEIGHT - PIPE_GAP - 60;
          pipesRef.current.push({ x: W + 10, topHeight: minTop + Math.random() * (maxTop - minTop), passed: false });
        }

        // Move & score pipes
        pipesRef.current.forEach(p => {
          p.x -= PIPE_SPEED * dt;
          if (!p.passed && p.x + PIPE_WIDTH < CAT_X) {
            p.passed = true;
            scoreRef.current++;
            if (scoreRef.current > bestRef.current) bestRef.current = scoreRef.current;
            scorePopRef.current.push({ x: CAT_X + 34, y: catYRef.current - 28, alpha: 1 });
          }
        });
        pipesRef.current = pipesRef.current.filter(p => p.x > -PIPE_WIDTH - 10);

        // Ceiling clamp
        if (catYRef.current - CAT_RADIUS < 10) {
          catYRef.current = 10 + CAT_RADIUS; catVRef.current = 0;
        }

        // Collision
        const died =
          catYRef.current + CAT_RADIUS > H - GROUND_HEIGHT ||
          pipesRef.current.some(p => {
            const inX   = CAT_X + CAT_RADIUS - 8 > p.x && CAT_X - CAT_RADIUS + 8 < p.x + PIPE_WIDTH;
            const inTop = catYRef.current - CAT_RADIUS + 8 < p.topHeight;
            const inBot = catYRef.current + CAT_RADIUS - 8 > p.topHeight + PIPE_GAP;
            return inX && (inTop || inBot);
          });

        if (died) {
          stateRef.current = 'dead';
          flashRef.current = 10;
          shakeRef.current = 1.0;
          catVRef.current  = -2 * FPS * 0.016;
        }
      }

      if (state === 'idle') {
        catYRef.current   = H * 0.5 + Math.sin(now / 340) * 5;
        groundOffRef.current += 0.5 * dt * FPS;
      }

      if (state === 'dead') {
        catVRef.current  = Math.min(catVRef.current + GRAVITY * dt, 850);
        catYRef.current += catVRef.current * dt;
        catYRef.current  = Math.min(catYRef.current, H - GROUND_HEIGHT - CAT_RADIUS);
      }

      // ── Pipes ─────────────────────────────────────────────────────────────────
      pipesRef.current.forEach(p => drawPipe(ctx, p.x, p.topHeight, H, GROUND_HEIGHT));

      // ── Ground ────────────────────────────────────────────────────────────────
      drawGround(ctx, W, H, groundOffRef.current, theme);

      // ── Wing animation ────────────────────────────────────────────────────────
      if (state === 'idle') wingPhaseRef.current += 1.25 * Math.PI * 2 * dt;
      if (state === 'playing') flapPhaseRef.current = Math.min(1, flapPhaseRef.current + dt / 0.27);

      const wingAngle =
        state === 'idle'    ? -Math.sin(wingPhaseRef.current) * 0.16
        : state === 'playing' ? -Math.sin(flapPhaseRef.current * Math.PI) * 0.46
        : 0;

      // ── Cat sprite ────────────────────────────────────────────────────────────
      const bodyAngle = state === 'dead'
        ? 0.44
        : Math.max(-0.28, Math.min(0.44, catVRef.current / 600));

      ctx.save();
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.translate(CAT_X, catYRef.current);
      ctx.rotate(bodyAngle);

      if (imageLoadedRef.current && wingCvsRef.current && bodyCvsRef.current) {
        const S   = SPRITE_SIZE;
        const wSW = WN_W * S;    // wing canvas display width
        const wSH = WN_H * S;   // wing canvas display height

        // Pivot in sprite-local display coords (origin = sprite centre)
        const pvX = (WN_PX - 0.5) * S;   // ≈ -0.09 × S  (near left of centre)
        const pvY = (WN_PY - 0.5) * S;   // ≈ -0.005 × S (near centre)

        // Draw wing BEHIND body, rotated around its attachment pivot
        ctx.save();
        ctx.translate(pvX, pvY);
        ctx.rotate(wingAngle);
        // Place wing canvas so its right edge aligns with pivot (wing extends left)
        ctx.drawImage(wingCvsRef.current, -wSW, -wSH / 2, wSW, wSH);
        ctx.restore();

        // Draw body on top (wing area is transparent — wing shows through)
        ctx.drawImage(bodyCvsRef.current, -S / 2, -S / 2, S, S);
      } else if (imageLoadedRef.current && processedRef.current) {
        ctx.drawImage(processedRef.current, -SPRITE_SIZE / 2, -SPRITE_SIZE / 2, SPRITE_SIZE, SPRITE_SIZE);
      } else {
        drawCat(ctx, 0, 0, 0, wingAngle);
      }
      ctx.restore();

      // ── Score pops ────────────────────────────────────────────────────────────
      scorePopRef.current = scorePopRef.current.filter(s => s.alpha > 0);
      scorePopRef.current.forEach(sp => {
        sp.y    -= 52 * dt;
        sp.alpha = Math.max(0, sp.alpha - dt / 0.65);
        ctx.save(); ctx.globalAlpha = sp.alpha; ctx.textAlign = 'center';
        ctx.font = 'bold 22px system-ui, sans-serif';
        ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 3;
        ctx.strokeText('+1', sp.x, sp.y);
        ctx.fillStyle = '#FFD700'; ctx.fillText('+1', sp.x, sp.y);
        ctx.restore();
      });

      // ── Score ─────────────────────────────────────────────────────────────────
      if (state === 'playing' || state === 'dead') {
        ctx.textAlign = 'center';
        ctx.font = 'bold 40px system-ui, sans-serif';
        ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillText(String(scoreRef.current), W / 2 + 2, 62);
        ctx.fillStyle = '#FFFFFF';           ctx.fillText(String(scoreRef.current), W / 2, 60);
      }

      // ── Idle screen ───────────────────────────────────────────────────────────
      if (state === 'idle') {
        const pw = 230, ph = 120, px2 = (W - pw) / 2, py2 = H * 0.55;
        ctx.fillStyle = 'rgba(0,0,0,0.38)'; rrect(ctx, px2, py2, pw, ph, 18); ctx.fill();
        ctx.textAlign = 'center';
        ctx.font = 'bold 30px system-ui, sans-serif'; ctx.fillStyle = '#FFFFFF';
        ctx.fillText('FLAPPY CAT', W / 2, py2 + 42);
        ctx.font = '17px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillText('Tap or click to start!', W / 2, py2 + 74);
        if (bestRef.current > 0) {
          ctx.font = '14px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,200,0.85)';
          ctx.fillText(`Best: ${bestRef.current}`, W / 2, py2 + 103);
        }
      }

      // ── Game over screen ──────────────────────────────────────────────────────
      if (state === 'dead') {
        const pw = 240, ph = 160, px2 = (W - pw) / 2, py2 = H * 0.48 - ph / 2;
        ctx.fillStyle = 'rgba(0,0,0,0.55)'; rrect(ctx, px2, py2, pw, ph, 20); ctx.fill();
        ctx.textAlign = 'center';
        ctx.font = 'bold 30px system-ui, sans-serif'; ctx.fillStyle = '#F87171';
        ctx.fillText('GAME OVER', W / 2, py2 + 44);
        ctx.font = '20px system-ui, sans-serif'; ctx.fillStyle = '#FFFFFF';
        ctx.fillText(`Score: ${scoreRef.current}`, W / 2, py2 + 76);
        ctx.font = '16px system-ui, sans-serif'; ctx.fillStyle = 'rgba(255,255,200,0.9)';
        ctx.fillText(`Best: ${bestRef.current}`, W / 2, py2 + 104);
        const bw = 160, bh = 40, bx2 = (W - bw) / 2, by2 = py2 + 116;
        ctx.fillStyle = '#22C55E'; rrect(ctx, bx2, by2, bw, bh, 10); ctx.fill();
        ctx.font = 'bold 18px system-ui, sans-serif'; ctx.fillStyle = '#FFFFFF';
        ctx.fillText('Tap to Restart', W / 2, by2 + 27);
      }

      // ── Flash overlay (death impact — drawn over entire scene) ───────────────
      if (flashRef.current > 0) {
        ctx.fillStyle = `rgba(255,255,255,${flashRef.current / 10})`;
        ctx.fillRect(0, 0, W, H);
        flashRef.current = Math.max(0, flashRef.current - dtMs / (1000 / 60));
      }

      // ── Fade-in overlay ───────────────────────────────────────────────────────
      if (fadeInRef.current > 0) {
        fadeInRef.current = Math.max(0, fadeInRef.current - dt / 0.55);
        ctx.fillStyle = `rgba(0,0,0,${fadeInRef.current.toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
      }

      ctx.restore();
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
        width: '100vw', height: '100vh',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: '#0f172a', overflow: 'hidden',
        userSelect: 'none', WebkitUserSelect: 'none',
      }}
    >
      <canvas ref={canvasRef} style={{ display: 'block', cursor: 'pointer', touchAction: 'none' }} />
    </div>
  );
}
