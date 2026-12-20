/**
 * Graceful Canvas 2D fallback used when WebGL is unavailable (or ?fallback=1).
 * It mirrors the same five-act story and camera keys in a lighter 2D style:
 * pomegranate network → seeds → constellation → open book → stars spread.
 * All UI, scroll, fortune and sound logic is shared with the WebGL version.
 */
import { isCompactLayout } from './config.js';
import {
  Z_WIDE,
  Z_COMPACT,
  sampleKeys,
  wideShiftFraction,
  POM_WIDE,
  POM_COMPACT,
  sampleOffset,
} from './camera.js';
import {
  CONSTELLATION_POINTS,
  CONSTELLATION_EDGES,
  smoothstep,
  smootherstep,
  clamp01,
  lerp,
} from './particles.js';

const TAU = Math.PI * 2;
const BODY_Y = -0.14;
const DEG = Math.PI / 180;
const STAR_RGB = [
  [255, 243, 221],
  [255, 210, 141],
  [169, 198, 255],
  [255, 231, 197],
  [255, 183, 160],
  [234, 217, 255],
];

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgba(rgb, alpha) {
  return `rgba(${Math.round(rgb[0])},${Math.round(rgb[1])},${Math.round(rgb[2])},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function randomDirection(rng) {
  const a = rng() * TAU;
  const u = rng() * 2 - 1;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  return [Math.cos(a) * s, u, Math.sin(a) * s];
}

export class FallbackScene {
  constructor(canvas, config, quality) {
    this.canvas = canvas;
    this.config = config;
    this.quality = quality;
    this.ctx = canvas.getContext('2d');
    if (!this.ctx) throw new Error('Canvas 2D is unavailable');
    this.w = 1;
    this.h = 1;
    this.dpr = 1;
    this.compact = false;
    this.zKeys = Z_WIDE;
    this.fortune = null;
    this.pendingFortune = null;
    this.turning = false;
    this.turnPending = false;
    this.turnT = 0;
    this.turnApplied = false;
    this.openProgress = 0;
    this.reading = 0;
    this.readingTarget = 0;
    this._lastTime = 0;
    this._buildModel();
    this.setViewport(window.innerWidth, window.innerHeight);
  }

  setFortune(fortune) {
    if (!fortune) {
      this.fortune = null;
      this.pendingFortune = null;
      this.turning = false;
      this.turnPending = false;
      this.turnT = 0;
      this.turnApplied = false;
      this.readingTarget = 0;
      return;
    }
    this.readingTarget = 1;
    if (this.quality.reducedMotion) {
      this.fortune = fortune;
      this.pendingFortune = null;
      this.turning = false;
      this.turnPending = false;
      return;
    }
    this.pendingFortune = fortune;
    this.turning = false;
    this.turnPending = true;
    this.turnT = 0;
    this.turnApplied = false;
  }

  clearFortune() {
    this.setFortune(null);
  }

  _buildModel() {
    const rng = mulberry32(0xfa11bac);
    const q = this.quality;

    /* ---------- Background stars ---------- */
    const starColors = ['223,233,255', '255,242,220', '255,210,154', '169,199,255', '255,208,200'];
    this.bgStars = [];
    const bgCount = q.isMobile ? 105 : 190;
    for (let i = 0; i < bgCount; i += 1) {
      this.bgStars.push({
        x: rng(),
        y: rng(),
        size: 0.45 + Math.pow(rng(), 2.1) * 1.5,
        phase: rng() * TAU,
        alpha: 0.32 + rng() * 0.58,
        color: starColors[Math.floor(rng() * starColors.length)],
        drift: 2 + rng() * 6,
      });
    }

    /* ---------- Pomegranate network ---------- */
    const nodes = [];
    const bodyCount = Math.min(q.bodyNodes, 230);
    for (let i = 0; i < bodyCount; i += 1) {
      const y = 1 - (2 * (i + 0.5)) / bodyCount;
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      const phi = i * 2.399963229728653 + 0.35;
      const theta = Math.acos(Math.min(1, Math.max(-1, y)));
      const silhouette = 1 + 0.07 * y;
      const lobes =
        1 +
        0.024 * Math.sin(3 * phi + 0.6) * ring * ring +
        0.014 * Math.sin(2 * phi - 1.2 * theta + 0.4);
      const R = 1.74 * ring * silhouette * lobes * (0.965 + 0.035 * rng());
      const bx = R * Math.cos(phi);
      const by = 1.56 * y + BODY_Y;
      const bz = R * Math.sin(phi);
      const len = Math.hypot(bx, by - BODY_Y, bz) || 1;
      const ad = randomDirection(rng);
      const ar = 0.12 + Math.pow(rng(), 0.7) * 0.58;
      const sd = randomDirection(rng);
      nodes.push({
        base: [bx, by, bz],
        dir: [bx / len, (by - BODY_Y) / len, bz / len],
        assemble: [ad[0] * ar, BODY_Y + ad[1] * ar * 0.8, ad[2] * ar],
        scatter: sd,
        dist: 0.7 + rng() * 2.0,
        crown: false,
        bright: rng() > 0.87,
        size: 2.5 + rng() * 1.7,
      });
    }
    const bodyNodesCount = nodes.length;

    const crownStart = nodes.length;
    const ringY = [1.35, 1.54, 1.73];
    const ringR = [0.36, 0.25, 0.31];
    const pushCrown = (x, y, z, size) => {
      const len = Math.hypot(x, y - BODY_Y, z) || 1;
      const ad = randomDirection(rng);
      const ar = 0.06 + rng() * 0.28;
      const sd = randomDirection(rng);
      nodes.push({
        base: [x, y + BODY_Y, z],
        dir: [x / len, (y + BODY_Y - BODY_Y) / len, z / len],
        assemble: [ad[0] * ar, BODY_Y + 1.15 + ad[1] * ar, ad[2] * ar],
        scatter: [sd[0], sd[1] * 0.6 + 0.35, sd[2]],
        dist: 0.85 + rng() * 1.65,
        crown: true,
        bright: rng() > 0.25,
        size: 3.1 + rng() * 1.2,
      });
    };
    for (let ring = 0; ring < 3; ring += 1) {
      for (let k = 0; k < 6; k += 1) {
        const angle = (k / 6) * TAU + ring * (Math.PI / 6) + 0.2;
        const wobble = 1 + 0.05 * Math.sin(k * 2.4 + ring);
        pushCrown(Math.cos(angle) * ringR[ring] * wobble, ringY[ring], Math.sin(angle) * ringR[ring] * wobble, 3.1 + ring * 0.2);
      }
    }
    for (let k = 0; k < 6; k += 1) {
      const angle = (k / 6) * TAU + 0.2;
      const r = 0.43 + 0.025 * Math.sin(k * 2.1);
      pushCrown(Math.cos(angle) * r, 1.93 + (k % 2 === 0 ? 0.055 : -0.025), Math.sin(angle) * r, 3.6);
    }
    this._push = null;
    this.bodyNodesCount = bodyNodesCount;
    this.crownStart = crownStart;
    this.nodes = nodes;

    const edges = [];
    const seen = new Set();
    const maxDist2 = 0.62 * 0.62;
    for (let i = 0; i < bodyNodesCount; i += 1) {
      const a = nodes[i].base;
      const nearest = [];
      for (let j = 0; j < bodyNodesCount; j += 1) {
        if (j === i) continue;
        const b = nodes[j].base;
        const dx = a[0] - b[0];
        const dy = a[1] - b[1];
        const dz = a[2] - b[2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 0.11 * 0.11 && d2 < maxDist2) nearest.push([d2, j]);
      }
      nearest.sort((m, n) => m[0] - n[0]);
      for (let n = 0; n < Math.min(2, nearest.length); n += 1) {
        const j = nearest[n][1];
        const key = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push([i, j]);
      }
    }
    const C = crownStart;
    for (let k = 0; k < 6; k += 1) {
      const next = (k + 1) % 6;
      edges.push([C + k, C + next]);
      edges.push([C + 6 + k, C + 6 + next]);
      edges.push([C + 12 + k, C + 12 + next]);
      edges.push([C + k, C + 6 + k]);
      edges.push([C + 6 + k, C + 12 + k]);
      edges.push([C + 12 + k, C + 18 + k]);
    }
    this.edges = edges;

    /* ---------- Seeds / orbiting lights / stars ---------- */
    const seedCount = Math.min(q.seedCount, 86);
    const orbitN = Math.min(q.orbitCount, seedCount - 4);
    const K = Math.min(q.constellationCount, orbitN, CONSTELLATION_POINTS.length);
    this.seedCount = seedCount;
    this.orbitN = orbitN;
    this.constellationN = K;

    const tilt = -0.13;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);
    const seeds = [];
    for (let i = 0; i < seedCount; i += 1) {
      const dir = randomDirection(rng);
      const rr = 0.25 + Math.pow(rng(), 0.55) * 0.78;
      const interior = [dir[0] * rr * 1.32, BODY_Y + dir[1] * rr * 1.2, dir[2] * rr * 1.32];
      const rgb = [236 + rng() * 19, 48 + rng() * 48, 68 + rng() * 36];
      let starIdx = Math.floor(rng() * STAR_RGB.length);
      let target = [0, 0, 0];
      let starCore = 2.0 + rng() * 1.2;

      if (i < K) {
        const p = CONSTELLATION_POINTS[i];
        target = [
          p[0] * cosT - p[1] * sinT,
          p[0] * sinT + p[1] * cosT + 0.18,
          -6 + p[2],
        ];
        if (i < 5) starIdx = i % 3 === 1 ? 0 : 1;
        else if (i < 17) starIdx = [0, 2, 0, 3, 1, 2, 0, 3, 0, 2, 1, 0][i - 5];
        else starIdx = i % 2 === 0 ? 0 : 3;
        starCore = 2.7 + rng() * 1.3;
      } else if (i < orbitN) {
        target = [(rng() * 2 - 1) * 6.2, (rng() * 2 - 1) * 3.9 + 0.5, -9.5 + rng() * 6.2];
        starCore = 1.95 + rng() * 1.0;
      } else {
        target = [(rng() * 2 - 1) * 10.5, (rng() * 2 - 1) * 6.1 + 0.4, -14.5 + rng() * 11.2];
        starCore = 1.6 + rng() * 0.9;
      }

      const driftDir = randomDirection(rng);
      const driftAmp = i < K ? 0.06 + rng() * 0.1 : i < orbitN ? 0.45 + rng() * 0.55 : 0.65 + rng() * 0.75;

      seeds.push({
        interior,
        rgb,
        starRgb: STAR_RGB[starIdx],
        target,
        starCore,
        seedCore: 3.4 + rng() * 1.1,
        phase: rng() * TAU,
        orbit: i < orbitN
          ? {
              radius: 2.35 + rng() * 1.25,
              angle: (i / orbitN) * TAU + rng() * 0.44,
              y: -1.25 + rng() * 2.5,
              speed: (0.16 + rng() * 0.2) * (rng() > 0.5 ? 1 : -1),
            }
          : null,
        drift: [driftDir[0] * driftAmp, driftDir[1] * driftAmp, driftDir[2] * driftAmp * 0.4],
      });
    }
    this.seeds = seeds;
    this.seedScreens = new Array(seedCount);
  }

  setViewport(width, height) {
    this.w = Math.max(1, width);
    this.h = Math.max(1, height);
    this.compact = isCompactLayout(this.w, this.h);
    this.zKeys = this.compact ? Z_COMPACT : Z_WIDE;
    this.dpr = Math.min(window.devicePixelRatio || 1, this.quality.dprMax || 1.5, 1.5);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
  }

  _view(z) {
    const { w, h, compact } = this;
    const aspect = w / h;
    const tan = Math.tan(21 * DEG);
    if (compact) {
      return { cx: w * 0.5, cy: h * 0.33, ppu: w / (2 * z * tan * aspect), aspect };
    }
    return {
      cx: w * (0.5 + wideShiftFraction(aspect) * 0.5),
      cy: h * 0.5,
      ppu: h / (2 * z * tan),
      aspect,
    };
  }

  render(time, progress) {
    const ctx = this.ctx;
    const p = clamp01(progress);
    const t = this.quality.reducedMotion ? time * 0.25 : time;
    const dt = Math.min(0.05, Math.max(0, time - this._lastTime));
    this._lastTime = time;
    this.reading += (this.readingTarget - this.reading) * (1 - Math.exp(-dt * 5.5));
    this.openProgress += (this.reading - this.openProgress) * (1 - Math.exp(-dt * 6));
    if (this.turnPending && this.openProgress > 0.84) {
      this.turnPending = false;
      this.turning = true;
      this.turnT = 0;
      this.turnApplied = false;
    }
    if (this.turning) {
      this.turnT = Math.min(1, this.turnT + dt / 0.85);
      if (!this.turnApplied && this.turnT >= 0.52 && this.pendingFortune) {
        this.turnApplied = true;
        this.fortune = this.pendingFortune;
        this.pendingFortune = null;
      }
      if (this.turnT >= 1) this.turning = false;
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, this.w, this.h);

    this._drawStars(ctx, t, p);
    this._drawPomegranate(ctx, p, t);
    this._drawBook(ctx, p, t);
  }

  _drawStars(ctx, t, p) {
    const { w, h } = this;
    const level =
      0.42 +
      0.2 * smoothstep(0.02, 0.2, p) +
      0.34 * smoothstep(0.34, 0.6, p) -
      0.14 * smoothstep(0.62, 0.72, p) +
      0.1 * smoothstep(0.84, 1, p);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.bgStars.length; i += 1) {
      const s = this.bgStars[i];
      const twinkle = 0.68 + 0.32 * Math.sin(t * 0.62 + s.phase);
      const alpha = clamp01(level) * s.alpha * twinkle;
      const x = s.x * w + Math.sin(t * 0.05 + s.phase) * s.drift;
      const y = s.y * h;
      ctx.fillStyle = `rgba(${s.color},${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, s.size, 0, TAU);
      ctx.fill();
      if (s.size > 1.25) {
        ctx.fillStyle = `rgba(${s.color},${(alpha * 0.16).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, s.size * 3.2, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _drawPomegranate(ctx, p, t) {
    if (p > 0.6 && smoothstep(0.035, 0.125, p) <= 0) return;
    const { w, h, compact } = this;
    const camZ = sampleKeys(this.zKeys, p);
    const { cx: cxBase, cy: cyBase, ppu: ppuBaseRaw } = this._view(camZ);
    const travel = smoothstep(0.4, 0.46, p) * (1 - smoothstep(0.5, 0.57, p));
    const off = sampleOffset(compact ? POM_COMPACT : POM_WIDE, p);
    const ppuBase = ppuBaseRaw * off[3] * (camZ / Math.max(1, camZ - off[2]));
    const cx = cxBase + (compact ? 0.11 : 0.35) * travel * ppuBaseRaw + off[0] * ppuBaseRaw;
    const cy = cyBase + 0.06 * travel * ppuBaseRaw - off[1] * ppuBaseRaw;

    /* ---------- Body network (only while the fruit exists) ---------- */
    const assemble = smoothstep(0.008, 0.125, p);
    const open = smoothstep(0.205, 0.35, p);
    const dissolve = smoothstep(0.385, 0.535, p);
    const fadeIn = smoothstep(0.005, 0.095, p);
    const bodyFade = 1 - smoothstep(0.08, 0.78, dissolve);
    const bodyOpacity = 0.95 * fadeIn * bodyFade * (1 - 0.12 * open);

    // Crimson halo behind the network
    const auraAlpha = 0.42 * fadeIn * (1 - smoothstep(0.18, 0.86, dissolve)) * (1 - 0.14 * open);
    if (auraAlpha > 0.004) {
      const auraR = (2.5 + 0.35 * open + 0.45 * dissolve) * ppuBase;
      const aura = ctx.createRadialGradient(cx, cy, 0, cx, cy, auraR);
      aura.addColorStop(0, `rgba(255,58,94,${(auraAlpha * 0.52).toFixed(3)})`);
      aura.addColorStop(0.45, `rgba(210,32,74,${(auraAlpha * 0.2).toFixed(3)})`);
      aura.addColorStop(1, 'rgba(180,20,60,0)');
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = aura;
      ctx.fillRect(cx - auraR, cy - auraR, auraR * 2, auraR * 2);
      ctx.restore();
    }

    if (bodyOpacity > 0.004) {
      const nodes = this.nodes;
      const n = nodes.length;
      const screens = new Float32Array(n * 2);
      const visible = new Uint8Array(n);
      const rotY = 0.26 + p * 0.95 + t * 0.038;
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);

      for (let i = 0; i < n; i += 1) {
        const node = nodes[i];
        const b = node.base;
        const d = node.dir;
        const sc = node.scatter;
        const a = node.assemble;
        let fx = b[0] + d[0] * 0.3 * open + sc[0] * node.dist * dissolve;
        let fy = b[1] + d[1] * 0.24 * open + (node.crown ? 0.06 * open : 0) + sc[1] * node.dist * dissolve;
        let fz = b[2] + d[2] * 0.3 * open + sc[2] * node.dist * dissolve;
        const x = a[0] + (fx - a[0]) * assemble;
        const y = a[1] + (fy - a[1]) * assemble;
        const z = a[2] + (fz - a[2]) * assemble;
        const rx = x * cosY + z * sinY;
        const rz = -x * sinY + z * cosY;
        const persp = Math.max(0.55, Math.min(2.05, camZ / Math.max(camZ - rz, camZ * 0.35)));
        const sx = cx + rx * ppuBase * persp;
        const sy = cy - y * ppuBase * persp;
        screens[i * 2] = sx;
        screens[i * 2 + 1] = sy;
        visible[i] = sx > -60 && sx < w + 60 && sy > -60 && sy < h + 60 ? 1 : 0;
      }

      // Proximity connections
      const lineFade = 1 - smoothstep(0.0, 0.36, dissolve);
      const lineOpacity = 0.4 * fadeIn * lineFade * (1 - 0.3 * open + 0.08 * open * open);
      if (lineOpacity > 0.004) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = `rgba(255,86,118,${(lineOpacity * 0.78).toFixed(3)})`;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        const edges = this.edges;
        for (let e = 0; e < edges.length; e += 1) {
          const i = edges[e][0] * 2;
          const j = edges[e][1] * 2;
          ctx.moveTo(screens[i], screens[i + 1]);
          ctx.lineTo(screens[j], screens[j + 1]);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Glowing nodes
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i += 1) {
        if (!visible[i]) continue;
        const node = nodes[i];
        const x = screens[i * 2];
        const y = screens[i * 2 + 1];
        const persp = Math.max(0.62, Math.min(1.75, 1.25 - y / Math.max(h, 1) * 0.1));
        const core = (0.85 + node.size * 0.34) * persp;
        ctx.fillStyle = `rgba(240,48,82,${(0.26 * bodyOpacity).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, core * 2.6, 0, TAU);
        ctx.fill();
        ctx.fillStyle = node.bright
          ? `rgba(255,196,198,${(0.95 * bodyOpacity).toFixed(3)})`
          : `rgba(255,104,126,${(0.86 * bodyOpacity).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, core, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    /* ---------- Seeds → orbiting lights → constellation stars ---------- */
    const starFadeIn = smoothstep(0.035, 0.125, p);
    if (starFadeIn <= 0.002) return;

    const f = compact ? 0.66 : 1.12;
    const zCenter = compact ? -4.3 : -6;
    const spread = smootherstep(0.845, 1, p);
    const seedScreens = this.seedScreens;

    for (let i = 0; i < this.seedCount; i += 1) {
      const seed = this.seeds[i];
      let detach = 0;
      let starT;
      let colorT;
      let px;
      let py;
      let pz;

      if (seed.orbit) {
        const delay = i / Math.max(this.orbitN - 1, 1);
        detach = smootherstep(0.205 + delay * 0.035, 0.345 + delay * 0.03, p);
        starT = smootherstep(0.392 + delay * 0.032, 0.552 + delay * 0.036, p);
        colorT = smootherstep(0.335 + delay * 0.03, 0.535 + delay * 0.036, p);

        const angle = seed.orbit.angle + t * seed.orbit.speed;
        const breathe = Math.sin(t * 0.34 + seed.phase) * 0.12;
        const ox = Math.cos(angle) * (seed.orbit.radius + breathe);
        const oy = seed.orbit.y + Math.sin(t * 0.42 + seed.phase * 1.7) * 0.22;
        const oz = Math.sin(angle) * (seed.orbit.radius + breathe) * 0.82 + 0.12;
        const s = seed.interior;

        px = s[0] + (ox - s[0]) * detach;
        py = s[1] + (oy - s[1]) * detach + Math.sin(detach * Math.PI) * 0.42;
        pz = s[2] + (oz - s[2]) * detach;
        const swirl = Math.sin(detach * Math.PI) * 0.22;
        const cs = Math.cos(swirl);
        const sn = Math.sin(swirl);
        const rx = px * cs - pz * sn;
        pz = px * sn + pz * cs;
        px = rx;
      } else {
        const innerN = Math.max(this.seedCount - this.orbitN, 1);
        const delay = (i - this.orbitN) / Math.max(innerN - 1, 1);
        starT = smootherstep(0.388 + delay * 0.04, 0.54 + delay * 0.04, p);
        colorT = smootherstep(0.355 + delay * 0.04, 0.525 + delay * 0.04, p);
        px = seed.interior[0];
        py = seed.interior[1];
        pz = seed.interior[2];
        const swirl = starT * Math.PI;
        px += Math.sin(swirl) * Math.sin(seed.phase + starT * 3.2) * 0.55;
        py += Math.sin(swirl) * 0.4;
        pz -= Math.sin(swirl) * 0.4;
      }

      const tx = seed.target[0] * f + seed.drift[0] * spread * 2.4;
      const ty = seed.target[1] * f + seed.drift[1] * spread * 2.4;
      const tz = zCenter + (seed.target[2] + 6) * f + seed.drift[2] * spread * 2.4;

      if (starT > 0) {
        const arc = Math.sin(starT * Math.PI);
        px += (tx - px) * starT;
        py += (ty - py) * starT + arc * (seed.orbit ? 0.22 : 0.35);
        pz += (tz - pz) * starT;
      }

      const persp = Math.max(0.45, Math.min(1.8, camZ / Math.max(camZ - pz, camZ * 0.42)));
      const sx = cx + px * ppuBase * persp;
      const sy = cy - py * ppuBase * persp;

      const rgb = [
        seed.rgb[0] + (seed.starRgb[0] - seed.rgb[0]) * colorT,
        seed.rgb[1] + (seed.starRgb[1] - seed.rgb[1]) * colorT,
        seed.rgb[2] + (seed.starRgb[2] - seed.rgb[2]) * colorT,
      ];
      const core = lerp(seed.seedCore, seed.starCore, colorT) * persp;
      seedScreens[i] = { x: sx, y: sy, rgb, core, persp };
    }

    // Constellation lines
    const lineAlpha = 0.5 * smoothstep(0.544, 0.612, p) * (1 - 0.48 * spread);
    if (lineAlpha > 0.004) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = `rgba(212,225,255,${lineAlpha.toFixed(3)})`;
      ctx.lineWidth = 1.05;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let e = 0; e < CONSTELLATION_EDGES.length; e += 1) {
        const a = seedScreens[CONSTELLATION_EDGES[e][0]];
        const b = seedScreens[CONSTELLATION_EDGES[e][1]];
        if (!a || !b) continue;
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Seed lights and stars
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const orbitAlpha = 0.9 + 0.1 * smoothstep(0.2, 0.3, p);
    for (let i = 0; i < this.seedCount; i += 1) {
      const s = seedScreens[i];
      if (!s) continue;
      if (s.x < -40 || s.x > w + 40 || s.y < -40 || s.y > h + 40) continue;
      const alpha = 0.95 * starFadeIn * orbitAlpha;
      const r = Math.max(0.85, s.core);
      ctx.fillStyle = rgba(s.rgb, 0.24 * alpha);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r * 3.3, 0, TAU);
      ctx.fill();
      ctx.fillStyle = rgba(s.rgb, alpha);
      ctx.beginPath();
      ctx.arc(s.x, s.y, r, 0, TAU);
      ctx.fill();

      // gentle glints on constellation stars
      if (i < this.constellationN && p > 0.56) {
        const glint = smoothstep(0.56, 0.63, p) * (1 - 0.5 * spread);
        ctx.strokeStyle = rgba(s.rgb, 0.4 * glint * alpha);
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(s.x - r * 4.2, s.y);
        ctx.lineTo(s.x + r * 4.2, s.y);
        ctx.moveTo(s.x, s.y - r * 4.2);
        ctx.lineTo(s.x, s.y + r * 4.2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _pageArt(ctx, x0, top, W, H, isLeft) {
    const cx = x0 + W * 0.5;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(140,92,48,0.42)';
    ctx.lineWidth = 0.012;
    ctx.strokeRect(x0 + 0.075, top + 0.075, W - 0.15, H - 0.15);

    if (!isLeft) {
      this._rule(ctx, cx, top + H * 0.11, W * 0.3, 0.014, 'rgba(132,84,44,0.58)');
      this._spark(ctx, cx, top + H * 0.165, 0.026, 'rgba(146,96,50,0.8)');
      this._rule(ctx, cx, top + H * 0.26, W * 0.5, 0.034, 'rgba(78,32,30,0.78)');
      this._rule(ctx, cx, top + H * 0.335, W * 0.42, 0.04, 'rgba(104,48,36,0.78)');
      this._rule(ctx, cx, top + H * 0.405, W * 0.5, 0.008, 'rgba(140,92,48,0.4)');
      this._rule(ctx, cx, top + H * 0.49, W * 0.56, 0.017, 'rgba(74,42,38,0.62)');
      this._rule(ctx, cx, top + H * 0.56, W * 0.63, 0.017, 'rgba(74,42,38,0.62)');
      this._rule(ctx, cx, top + H * 0.63, W * 0.46, 0.017, 'rgba(74,42,38,0.62)');
      this._spark(ctx, cx, top + H * 0.72, 0.03, 'rgba(150,100,54,0.84)');
      this._spark(ctx, cx - 0.08, top + H * 0.72, 0.012, 'rgba(150,100,54,0.6)');
      this._spark(ctx, cx + 0.08, top + H * 0.72, 0.012, 'rgba(150,100,54,0.6)');
      this._rule(ctx, cx, top + H * 0.835, W * 0.46, 0.011, 'rgba(110,72,48,0.46)');
      this._rule(ctx, cx, top + H * 0.875, W * 0.36, 0.011, 'rgba(110,72,48,0.4)');
    } else {
      this._rule(ctx, cx, top + H * 0.13, W * 0.36, 0.032, 'rgba(78,32,30,0.78)');
      this._rule(ctx, cx, top + H * 0.19, W * 0.46, 0.011, 'rgba(110,72,48,0.46)');

      // Dotted orbit + pomegranate line motif
      const mx = cx;
      const my = top + H * 0.48;
      ctx.save();
      ctx.setLineDash([0.012, 0.07]);
      ctx.strokeStyle = 'rgba(146,98,52,0.46)';
      ctx.lineWidth = 0.009;
      ctx.beginPath();
      ctx.ellipse(mx, my, W * 0.3, W * 0.31, 0, 0, TAU);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = 'rgba(108,58,36,0.72)';
      ctx.lineWidth = 0.016;
      ctx.beginPath();
      ctx.moveTo(mx - W * 0.13, my - H * 0.06);
      ctx.bezierCurveTo(mx - W * 0.28, my - H * 0.02, mx - W * 0.28, my + H * 0.09, mx - W * 0.12, my + H * 0.15);
      ctx.bezierCurveTo(mx - W * 0.04, my + H * 0.18, mx + W * 0.04, my + H * 0.18, mx + W * 0.12, my + H * 0.15);
      ctx.bezierCurveTo(mx + W * 0.28, my + H * 0.09, mx + W * 0.28, my - H * 0.02, mx + W * 0.13, my - H * 0.06);
      ctx.bezierCurveTo(mx + W * 0.07, my - H * 0.09, mx - W * 0.07, my - H * 0.09, mx - W * 0.13, my - H * 0.06);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(mx - W * 0.12, my - H * 0.06);
      ctx.lineTo(mx - W * 0.1, my - H * 0.1);
      ctx.lineTo(mx - W * 0.06, my - H * 0.115);
      ctx.lineTo(mx - W * 0.03, my - H * 0.09);
      ctx.lineTo(mx, my - H * 0.14);
      ctx.lineTo(mx + W * 0.03, my - H * 0.09);
      ctx.lineTo(mx + W * 0.06, my - H * 0.115);
      ctx.lineTo(mx + W * 0.1, my - H * 0.1);
      ctx.lineTo(mx + W * 0.12, my - H * 0.06);
      ctx.stroke();

      const sparkles = [
        [-0.1, -0.02, 0.036],
        [-0.015, -0.055, 0.03],
        [0.07, -0.03, 0.034],
        [0.115, 0.03, 0.026],
        [-0.085, 0.065, 0.03],
        [0.015, 0.085, 0.028],
        [-0.12, 0.01, 0.018],
      ];
      sparkles.forEach(([dx, dy, r], i) => {
        this._spark(ctx, mx + dx * W, my + dy * H, r, i % 3 === 0 ? 'rgba(160,106,58,0.82)' : 'rgba(132,58,58,0.8)');
      });

      this._rule(ctx, cx, top + H * 0.78, W * 0.56, 0.017, 'rgba(74,42,38,0.62)');
      this._rule(ctx, cx, top + H * 0.845, W * 0.5, 0.017, 'rgba(74,42,38,0.62)');
      this._spark(ctx, cx, top + H * 0.915, 0.024, 'rgba(146,98,52,0.72)');
    }
    ctx.restore();
  }

  _rule(ctx, cx, y, width, height, color) {
    ctx.save();
    ctx.fillStyle = color;
    const r = height / 2;
    const x = cx - width / 2;
    ctx.beginPath();
    ctx.moveTo(x + r, y - r);
    ctx.lineTo(x + width - r, y - r);
    ctx.arc(x + width - r, y, r, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(x + r, y + r);
    ctx.arc(x + r, y, r, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _spark(ctx, x, y, r, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.quadraticCurveTo(x + r * 0.14, y - r * 0.14, x + r, y);
    ctx.quadraticCurveTo(x + r * 0.14, y + r * 0.14, x, y + r);
    ctx.quadraticCurveTo(x - r * 0.14, y + r * 0.14, x - r, y);
    ctx.quadraticCurveTo(x - r * 0.14, y - r * 0.14, x, y - r);
    ctx.fill();
    ctx.restore();
  }

  _drawBook(ctx, p, t) {
    const appear = smoothstep(0.612, 0.68, p);
    const disappear = smootherstep(0.876, 0.932, p);
    if (p <= 0.61 || p >= 0.935 || appear <= 0.0005) return;

    const { w, h, compact } = this;
    const aspect = w / h;
    const reading = clamp01(this.reading || 0);
    const camZ = sampleKeys(this.zKeys, p) * (1 - (compact ? 0.1 : 0.24) * reading);
    const view = this._view(camZ);
    let cx = view.cx;
    let cy = view.cy;
    const ppu = view.ppu;
    if (reading > 0) {
      if (compact) cy += (h * 0.5 - cy) * reading;
      else cx += (w * 0.5 - cx) * reading;
    }

    const appearEase = 1 - Math.pow(1 - appear, 3);
    const closing = smoothstep(0.83, 0.89, p);
    const openEase = smootherstep(0, 1, clamp01(this.openProgress || 0)) * (1 - closing);
    const pageFade = smoothstep(0.42, 0.92, openEase);

    const W = 1.25;
    const H = 1.6;
    const wideScale = compact ? 1 : aspect > 2 ? 1.42 : aspect >= 1.5 ? 1.14 : 1;
    const baseScale = (0.6 + 0.4 * appearEase) * (1 - disappear) * wideScale;
    // Compact reading view fits the complete open spread to the viewport width
    // and keeps it centred; desktop keeps its existing closer framing.
    const fitScale = ((2 * camZ * Math.tan(21 * DEG) * aspect) * 0.9 / (2 * W)) * (1 - disappear);
    const scale = compact ? baseScale + (fitScale - baseScale) * reading : baseScale * (1 + 0.72 * reading);
    const unit = ppu * scale;

    const top = -H / 2;
    const bob = Math.sin(t * 0.5) * 0.07 * appear * (1 - reading);

    // Halo
    const glowAlpha = appear * (0.2 + 0.42 * openEase) * (1 - disappear) * (0.88 + 0.12 * Math.sin(t * 1.15));
    const glowR = Math.max(12, (2.5 + 3.2 * openEase) * unit);
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
    glow.addColorStop(0, `rgba(255,205,140,${(0.46 * glowAlpha).toFixed(3)})`);
    glow.addColorStop(0.42, `rgba(255,155,98,${(0.17 * glowAlpha).toFixed(3)})`);
    glow.addColorStop(1, 'rgba(255,140,90,0)');
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = glow;
    ctx.fillRect(cx - glowR, cy - glowR, glowR * 2, glowR * 2);
    ctx.restore();

    // Book local transform (x right, y down, units = world units)
    ctx.save();
    ctx.translate(cx, cy - bob * unit);
    ctx.scale(unit, unit);
    ctx.rotate(0.018 * Math.sin(t * 0.27));
    const offsetX = -W * 0.24 * (1 - openEase);
    ctx.translate(offsetX, 0);

    // Back cover
    ctx.fillStyle = '#270710';
    ctx.fillRect(-0.04, top - 0.04, W + 0.08, H + 0.08);

    // Right page block
    const rightGrad = ctx.createLinearGradient(0, top, 0, top + H);
    rightGrad.addColorStop(0, '#efdfc3');
    rightGrad.addColorStop(1, '#cdb38a');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(0, top, W, H);

    if (pageFade > 0.01) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0.012, top, W - 0.012, H);
      ctx.clip();
      ctx.globalAlpha = pageFade;
      if (this.fortune) {
        this._fortuneArt(ctx, unit, offsetX, top, W, H, this.fortune);
      } else {
        this._pageArt(ctx, 0, top, W, H, false);
      }
      ctx.restore();
    }

    // Hinged left half: hScale sweeps from +1 (closed over the pages) to -1 (open on the left)
    const hScale = Math.cos(Math.PI * openEase);
    if (Math.abs(hScale) > 0.012) {
      ctx.save();
      ctx.scale(hScale, 1);

      // page stack under the cover
      ctx.fillStyle = '#ead8ba';
      ctx.fillRect(0, top, W, H);

      if (hScale > 0) {
        // closed cover facing the reader
        const coverGrad = ctx.createLinearGradient(0, top, W, top + H);
        coverGrad.addColorStop(0, '#5f1329');
        coverGrad.addColorStop(0.48, '#430d1d');
        coverGrad.addColorStop(1, '#280711');
        ctx.fillStyle = coverGrad;
        ctx.fillRect(-0.035, top - 0.04, W + 0.07, H + 0.08);

        // spine shading
        const spineGrad = ctx.createLinearGradient(-0.035, 0, 0.09, 0);
        spineGrad.addColorStop(0, 'rgba(0,0,0,0.46)');
        spineGrad.addColorStop(0.55, 'rgba(255,170,130,0.18)');
        spineGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = spineGrad;
        ctx.fillRect(-0.035, top - 0.02, 0.125, H + 0.04);

        // gold tooling
        ctx.strokeStyle = 'rgba(236,198,138,0.82)';
        ctx.lineWidth = 0.014;
        ctx.strokeRect(0.055, top + 0.065, W - 0.14, H - 0.14);
        ctx.strokeStyle = 'rgba(236,198,138,0.36)';
        ctx.lineWidth = 0.007;
        ctx.strokeRect(0.09, top + 0.1, W - 0.21, H - 0.2);

        // arabesque corner pieces
        const cornerGold = 'rgba(236,198,138,0.78)';
        this._coverCorner(ctx, 0.12, top + 0.12, 1, 1, 0.26, cornerGold);
        this._coverCorner(ctx, W - 0.12, top + 0.12, -1, 1, 0.26, cornerGold);
        this._coverCorner(ctx, 0.12, -top - 0.12, 1, -1, 0.26, cornerGold);
        this._coverCorner(ctx, W - 0.12, -top - 0.12, -1, -1, 0.26, cornerGold);

        // central illuminated medallion (shamsa)
        this._coverShamsa(ctx, W * 0.5, top + H * 0.3, 0.2);

        // small divider under the medallion
        ctx.strokeStyle = 'rgba(236,198,138,0.5)';
        ctx.lineWidth = 0.006;
        ctx.beginPath();
        ctx.moveTo(W * 0.5 - 0.2, top + H * 0.535);
        ctx.lineTo(W * 0.5 + 0.2, top + H * 0.535);
        ctx.stroke();
      } else {
        // inside cover with a left-hand page
        ctx.save();
        ctx.beginPath();
        ctx.rect(0.012, top, W - 0.012, H);
        ctx.clip();
        this._pageArt(ctx, 0, top, W, H, true);
        ctx.restore();
      }
      ctx.restore();
    }

    // Turning page: a paper leaf swings around the spine right → left.
    if (this.turning) {
      const te = smootherstep(0, 1, clamp01(this.turnT));
      const ts = Math.cos(Math.PI * te);
      if (Math.abs(ts) > 0.02) {
        ctx.save();
        ctx.scale(ts, 1);
        const pageGrad = ctx.createLinearGradient(0, top, W, top + H);
        pageGrad.addColorStop(0, '#f7ecd6');
        pageGrad.addColorStop(0.5, '#f0e1c6');
        pageGrad.addColorStop(1, '#e2cca7');
        ctx.fillStyle = pageGrad;
        ctx.fillRect(0.014, top, W - 0.028, H);
        ctx.strokeStyle = 'rgba(144,96,50,0.34)';
        ctx.lineWidth = 0.012;
        ctx.strokeRect(0.09, top + 0.08, W - 0.18, H - 0.16);
        ctx.strokeStyle = 'rgba(144,96,50,0.22)';
        ctx.lineWidth = 0.006;
        ctx.strokeRect(0.104, top + 0.094, W - 0.208, H - 0.188);
        // shading near the spine to suggest paper curvature
        const spineShade = ctx.createLinearGradient(0, 0, 0.26, 0);
        spineShade.addColorStop(0, 'rgba(96,58,34,0.26)');
        spineShade.addColorStop(1, 'rgba(96,58,34,0)');
        ctx.fillStyle = spineShade;
        ctx.fillRect(0.014, top, 0.26, H);
        this._spark(ctx, W * 0.5, top + H * 0.5, 0.05, 'rgba(150,100,54,0.5)');
        ctx.restore();
      }
    }

    // Ribbon bookmark
    if (pageFade > 0.01) {
      ctx.save();
      ctx.globalAlpha = pageFade;
      ctx.fillStyle = '#8e1f32';
      ctx.beginPath();
      ctx.moveTo(0.07, top + H - 0.16);
      ctx.lineTo(0.145, top + H - 0.16);
      ctx.lineTo(0.195, top + H + 0.31);
      ctx.lineTo(0.12, top + H + 0.25);
      ctx.lineTo(0.06, top + H + 0.32);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore(); // end local book transform

    // Cover title, kept in screen space so Persian shaping stays crisp
    if (hScale > 0.22) {
      const titleAlpha = smoothstep(0.22, 0.8, hScale) * (1 - 0.2 * openEase);
      const screenX = cx + (offsetX + W * 0.5 * hScale) * unit;
      const screenY = cy - bob * unit + (top + H * 0.66) * unit;
      const coverPx = W * hScale * unit;
      const fontSize = Math.max(10, Math.min(coverPx * 0.2, H * unit * 0.16));
      ctx.save();
      ctx.globalAlpha = titleAlpha;
      ctx.fillStyle = '#f3d7a7';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.direction = 'rtl';
      ctx.font = `700 ${fontSize}px "Vazirmatn", "Tahoma", sans-serif`;
      ctx.shadowColor = 'rgba(255,175,105,0.35)';
      ctx.shadowBlur = 14;
      ctx.fillText('دیوان حافظ', screenX, screenY);
      ctx.shadowBlur = 0;
      ctx.font = `500 ${Math.max(8, fontSize * 0.3)}px "Vazirmatn", "Tahoma", sans-serif`;
      ctx.fillStyle = 'rgba(243,215,167,0.82)';
      ctx.fillText('حافظ شیرازی', screenX, screenY + fontSize * 0.78);
      ctx.restore();
    }
  }

  /** Persian arabesque corner piece for the closed cover. */
  _coverCorner(ctx, x, y, sx, sy, s, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(sx, sy);
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.014;
    ctx.beginPath();
    ctx.moveTo(0, s);
    ctx.lineTo(0, s * 0.34);
    ctx.quadraticCurveTo(0, 0, s * 0.34, 0);
    ctx.lineTo(s, 0);
    ctx.stroke();
    ctx.lineWidth = 0.011;
    ctx.beginPath();
    ctx.moveTo(s * 0.24, s * 0.72);
    ctx.bezierCurveTo(s * 0.5, s * 0.68, s * 0.66, s * 0.52, s * 0.48, s * 0.4);
    ctx.bezierCurveTo(s * 0.38, s * 0.34, s * 0.3, s * 0.45, s * 0.4, s * 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s * 0.6, s * 0.28);
    ctx.bezierCurveTo(s * 0.74, s * 0.16, s * 0.9, s * 0.22, s * 0.78, s * 0.38);
    ctx.bezierCurveTo(s * 0.71, s * 0.35, s * 0.65, s * 0.32, s * 0.6, s * 0.28);
    ctx.stroke();
    this._spark(ctx, s * 0.48, s * 0.4, s * 0.05, color);
    this._spark(ctx, s * 0.24, s * 0.72, s * 0.045, color);
    ctx.restore();
  }

  /** Illuminated medallion for the closed cover. */
  _coverShamsa(ctx, cx, cy, R) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.strokeStyle = 'rgba(236,198,138,0.82)';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.save();
    ctx.setLineDash([0.012, 0.03]);
    ctx.strokeStyle = 'rgba(236,198,138,0.42)';
    ctx.lineWidth = 0.007;
    ctx.beginPath();
    ctx.arc(0, 0, R * 1.14, 0, TAU);
    ctx.stroke();
    ctx.restore();

    ctx.lineWidth = 0.011;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.stroke();

    ctx.lineWidth = 0.009;
    for (let i = 0; i < 16; i += 1) {
      ctx.save();
      ctx.rotate((i / 16) * TAU);
      ctx.beginPath();
      ctx.moveTo(R * 0.56, 0);
      ctx.bezierCurveTo(R * 0.7, -R * 0.17, R * 0.9, -R * 0.12, R * 0.97, 0);
      ctx.bezierCurveTo(R * 0.9, R * 0.12, R * 0.7, R * 0.17, R * 0.56, 0);
      ctx.stroke();
      ctx.restore();
    }

    ctx.lineWidth = 0.008;
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.54, 0, TAU);
    ctx.stroke();

    ctx.beginPath();
    for (let i = 0; i < 16; i += 1) {
      const rr = i % 2 === 0 ? R * 0.48 : R * 0.24;
      const a = (i / 16) * TAU - Math.PI / 2;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(236,198,138,0.16)';
    ctx.fill();
    ctx.lineWidth = 0.009;
    ctx.stroke();

    this._spark(ctx, 0, 0, R * 0.12, '#f5ddb0');
    ctx.restore();
  }

  _wrapLines(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  /** Draw the fortune in screen-pixel space, aligned to the right-hand page. */
  _fortuneArt(ctx, unit, offsetX, top, W, H, fortune) {
    ctx.save();
    ctx.scale(1 / unit, 1 / unit);
    const px0 = offsetX * unit;
    const py0 = top * unit;
    const pw = W * unit;
    const ph = H * unit;
    const pad = pw * 0.14;
    const maxWidth = pw - pad * 2;
    const centerX = px0 + pw / 2;
    const rightX = px0 + pw - pad;

    ctx.direction = 'rtl';
    ctx.textBaseline = 'middle';

    // title
    const titleSize = Math.max(9, pw * (this.compact ? 0.082 : 0.075));
    ctx.font = `700 ${titleSize}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
    ctx.fillStyle = '#46201f';
    ctx.textAlign = 'center';
    ctx.fillText(fortune.title || 'فال شب یلدا', centerX, py0 + ph * 0.13);

    // divider sparkle
    this._spark(ctx, centerX, py0 + ph * 0.19, pw * 0.016, 'rgba(148,100,52,0.86)');

    // poem
    const bodySize = Math.max(9, pw * (this.compact ? 0.076 : 0.072));
    const lineHeight = bodySize * (this.compact ? 1.62 : 1.75);
    ctx.font = `500 ${bodySize}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
    ctx.fillStyle = '#3a1c1c';
    ctx.textAlign = 'right';
    const lines = this._wrapLines(ctx, fortune.text || '', maxWidth);
    let y = py0 + ph * 0.3;
    for (const line of lines) {
      if (y > py0 + ph * 0.72) break;
      ctx.fillText(line, rightX, y);
      y += lineHeight;
    }

    // interpretation
    const meaning = (fortune.interpretation || '').trim();
    if (meaning) {
      const mSize = Math.max(8, pw * (this.compact ? 0.06 : 0.052));
      const mLine = mSize * 1.85;
      ctx.font = `400 ${mSize}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
      ctx.fillStyle = 'rgba(92,56,40,0.84)';
      const mLines = this._wrapLines(ctx, meaning, maxWidth * 0.92);
      let my = y + mLine * 0.5;
      if (my + (mLines.length - 1) * mLine > py0 + ph * 0.93) {
        my = Math.max(my, py0 + ph * 0.93 - (mLines.length - 1) * mLine);
      }
      for (const line of mLines) {
        if (my > py0 + ph * 0.94) break;
        ctx.fillText(line, rightX, my);
        my += mLine;
      }
    }
    ctx.restore();
  }

  dispose() {
    if (this.ctx) this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
