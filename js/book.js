/**
 * The 3D book of Scene 4.
 *
 * Built from simple geometry only (no external models): a static right half, a
 * hinged left half that swings open toward the viewer, leather covers, page
 * blocks, a spine, a ribbon, two engraved page planes, a warm inner light and
 * a soft additive glow. All cover/page artwork is drawn into canvases at boot.
 */
import { smoothstep, smootherstep, clamp01, lerp } from './particles.js';

const TAU = Math.PI * 2;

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

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function text(ctx, str, x, y, options) {
  const { size = 30, weight = 500, color = '#4b1c1e', dir = 'rtl', align = 'center' } = options || {};
  ctx.save();
  ctx.font = `${weight} ${size}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.direction = dir;
  ctx.fillText(str, x, y);
  ctx.restore();
}

function trackedText(ctx, str, centerX, y, options) {
  const { size = 22, weight = 500, color = '#d9b57d', tracking = 6 } = options || {};
  ctx.save();
  ctx.font = `${weight} ${size}px "Vazirmatn", "Tahoma", sans-serif`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
  const widths = [];
  let total = 0;
  for (const ch of str) {
    const w = ctx.measureText(ch).width;
    widths.push(w);
    total += w;
  }
  total += tracking * Math.max(0, widths.length - 1);
  let x = centerX - total / 2;
  let i = 0;
  for (const ch of str) {
    ctx.fillText(ch, x, y);
    x += widths[i] + tracking;
    i += 1;
  }
  ctx.restore();
}

/** Four-point sparkle with softly concave sides. */
function sparkle(ctx, x, y, radius, color, alpha = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -radius);
  ctx.quadraticCurveTo(radius * 0.13, -radius * 0.13, radius, 0);
  ctx.quadraticCurveTo(radius * 0.13, radius * 0.13, 0, radius);
  ctx.quadraticCurveTo(-radius * 0.13, radius * 0.13, -radius, 0);
  ctx.quadraticCurveTo(-radius * 0.13, -radius * 0.13, 0, -radius);
  ctx.fill();
  ctx.restore();
}

function divider(ctx, cx, y, halfWidth, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - halfWidth, y);
  ctx.lineTo(cx - 22, y);
  ctx.moveTo(cx + 22, y);
  ctx.lineTo(cx + halfWidth, y);
  ctx.stroke();
  sparkle(ctx, cx - 11, y, 4, color, 0.65);
  sparkle(ctx, cx + 11, y, 4, color, 0.65);
  sparkle(ctx, cx, y, 9, color, 0.95);
  ctx.restore();
}

/** Traditional Persian corner piece: bracket, floral scroll and bud. */
function drawArabesqueCorner(ctx, x, y, sx, sy, s, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(sx, sy);
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // outer bracket
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(0, s);
  ctx.lineTo(0, s * 0.34);
  ctx.quadraticCurveTo(0, 0, s * 0.34, 0);
  ctx.lineTo(s, 0);
  ctx.stroke();

  // inner bracket
  ctx.save();
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(s * 0.16, s * 0.74);
  ctx.lineTo(s * 0.16, s * 0.4);
  ctx.quadraticCurveTo(s * 0.16, s * 0.16, s * 0.4, s * 0.16);
  ctx.lineTo(s * 0.74, s * 0.16);
  ctx.stroke();
  ctx.restore();

  // floral scroll tendril
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(s * 0.28, s * 0.74);
  ctx.bezierCurveTo(s * 0.5, s * 0.72, s * 0.68, s * 0.56, s * 0.52, s * 0.43);
  ctx.bezierCurveTo(s * 0.42, s * 0.35, s * 0.32, s * 0.46, s * 0.41, s * 0.53);
  ctx.stroke();

  // leaf
  ctx.beginPath();
  ctx.moveTo(s * 0.62, s * 0.3);
  ctx.bezierCurveTo(s * 0.76, s * 0.17, s * 0.92, s * 0.24, s * 0.79, s * 0.41);
  ctx.bezierCurveTo(s * 0.72, s * 0.38, s * 0.66, s * 0.34, s * 0.62, s * 0.3);
  ctx.stroke();

  // buds
  sparkle(ctx, s * 0.41, s * 0.53, s * 0.042, color, 0.85);
  sparkle(ctx, s * 0.28, s * 0.74, s * 0.034, color, 0.72);
  ctx.restore();
}

/** Illuminated medallion (shamsa): lobed petals, star and rosette. */
function drawShamsa(ctx, cx, cy, R, color, bright) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // dotted outer orbit
  ctx.save();
  ctx.setLineDash([3, 9]);
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, R * 1.14, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // main ring and petal ring
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(0, 0, R, 0, TAU);
  ctx.stroke();

  ctx.lineWidth = 2.2;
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

  // inner rings
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.54, 0, TAU);
  ctx.stroke();
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.34, 0, TAU);
  ctx.stroke();

  // eight-point star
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
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
  ctx.lineWidth = 2;
  ctx.stroke();

  // central rosette
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * TAU;
    sparkle(ctx, Math.cos(a) * R * 0.15, Math.sin(a) * R * 0.15, R * 0.055, bright, 0.9);
  }
  sparkle(ctx, 0, 0, R * 0.12, bright, 0.95);
  ctx.restore();
}

function drawPageFrame(ctx, ink) {
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(28, 28, 744, 968);
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1;
  ctx.strokeRect(37, 37, 726, 950);
  ctx.restore();

  const corners = [
    [58, 58],
    [742, 58],
    [58, 966],
    [742, 966],
  ];
  corners.forEach(([x, y]) => sparkle(ctx, x, y, 8, ink, 0.55));
}

function paperBase(ctx, width, height, seed, side) {
  const rng = mulberry32(seed);
  const base = ctx.createLinearGradient(0, 0, width, height);
  base.addColorStop(0, '#fcf4e3');
  base.addColorStop(0.5, '#f4e6cc');
  base.addColorStop(1, '#ead6b5');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  // soft light pooling from the upper-outer corner
  const light = ctx.createRadialGradient(
    side === 'right' ? width * 0.78 : width * 0.22,
    height * 0.12,
    10,
    side === 'right' ? width * 0.78 : width * 0.22,
    height * 0.12,
    width * 0.85
  );
  light.addColorStop(0, 'rgba(255,255,255,0.36)');
  light.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, height);

  // paper fibres
  for (let i = 0; i < 700; i += 1) {
    const x = rng() * width;
    const y = rng() * height;
    const r = 0.5 + rng() * 1.5;
    ctx.fillStyle = rng() > 0.5 ? `rgba(104,70,38,${0.012 + rng() * 0.035})` : `rgba(255,255,255,${0.05 + rng() * 0.08})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  // darker gutter near the spine
  const gx0 = side === 'right' ? 0 : width;
  const gx1 = side === 'right' ? 110 : width - 110;
  const gutter = ctx.createLinearGradient(gx0, 0, gx1, 0);
  gutter.addColorStop(0, 'rgba(82,52,28,0.22)');
  gutter.addColorStop(0.28, 'rgba(82,52,28,0.08)');
  gutter.addColorStop(1, 'rgba(82,52,28,0)');
  ctx.fillStyle = gutter;
  ctx.fillRect(0, 0, width, height);

  // aged corners
  const vignette = ctx.createRadialGradient(width / 2, height / 2, height * 0.32, width / 2, height / 2, height * 0.78);
  vignette.addColorStop(0, 'rgba(90,55,25,0)');
  vignette.addColorStop(1, 'rgba(90,55,25,0.16)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
}

/* -------------------------------------------------------------------------- */
/* Canvas artwork                                                             */
/* -------------------------------------------------------------------------- */

function createCoverTexture(THREE) {
  const width = 800;
  const height = 1024;
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const rng = mulberry32(0xc0e7);
  const cx = width / 2;

  const base = ctx.createLinearGradient(0, 0, width, height);
  base.addColorStop(0, '#22060f');
  base.addColorStop(0.42, '#561024');
  base.addColorStop(0.76, '#400c1b');
  base.addColorStop(1, '#21050d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  const sheen = ctx.createRadialGradient(590, 160, 10, 590, 160, 560);
  sheen.addColorStop(0, 'rgba(255,187,130,0.25)');
  sheen.addColorStop(0.5, 'rgba(255,150,100,0.07)');
  sheen.addColorStop(1, 'rgba(255,150,100,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, width, height);

  // leather grain
  for (let i = 0; i < 1300; i += 1) {
    const x = rng() * width;
    const y = rng() * height;
    ctx.fillStyle = rng() > 0.5 ? `rgba(255,210,160,${0.015 + rng() * 0.035})` : `rgba(0,0,0,${0.03 + rng() * 0.06})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.5 + rng() * 1.6, 0, TAU);
    ctx.fill();
  }

  // gold tooling: double frame, dotted inner borders, arabesque corners
  const gold = 'rgba(236,198,138,0.86)';
  ctx.save();
  ctx.strokeStyle = gold;
  ctx.lineWidth = 4;
  ctx.strokeRect(36, 36, width - 72, height - 72);
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(52, 52, width - 104, height - 104);
  ctx.globalAlpha = 0.32;
  ctx.lineWidth = 1;
  ctx.strokeRect(62, 62, width - 124, height - 124);
  ctx.restore();

  // small gold beads along the inner frame
  for (let i = 0; i < 46; i += 1) {
    const t = (i + 0.5) / 46;
    const x = 76 + t * (width - 152);
    [76, height - 76].forEach((y) => {
      ctx.fillStyle = 'rgba(236,198,138,0.4)';
      ctx.beginPath();
      ctx.arc(x, y, 1.4, 0, TAU);
      ctx.fill();
    });
  }
  for (let i = 0; i < 58; i += 1) {
    const t = (i + 0.5) / 58;
    const y = 76 + t * (height - 152);
    [76, width - 76].forEach((x) => {
      ctx.fillStyle = 'rgba(236,198,138,0.4)';
      ctx.beginPath();
      ctx.arc(x, y, 1.4, 0, TAU);
      ctx.fill();
    });
  }

  // arabesque corner pieces
  const cornerGold = 'rgba(240,203,146,0.82)';
  drawArabesqueCorner(ctx, 78, 78, 1, 1, 148, cornerGold);
  drawArabesqueCorner(ctx, width - 78, 78, -1, 1, 148, cornerGold);
  drawArabesqueCorner(ctx, 78, height - 78, 1, -1, 148, cornerGold);
  drawArabesqueCorner(ctx, width - 78, height - 78, -1, -1, 148, cornerGold);

  // side medallions on the vertical axis
  const sideY = height * 0.5;
  [80, width - 80].forEach((mx) => {
    sparkle(ctx, mx, sideY, 11, 'rgba(240,203,146,0.86)', 0.9);
    ctx.strokeStyle = 'rgba(240,203,146,0.44)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(mx, sideY - 54);
    ctx.lineTo(mx, sideY - 22);
    ctx.moveTo(mx, sideY + 22);
    ctx.lineTo(mx, sideY + 54);
    ctx.stroke();
  });

  // top line
  text(ctx, 'یلدای ۱۴۰۵', cx, 126, { size: 25, weight: 500, color: 'rgba(242,213,168,0.82)' });

  // central illuminated medallion
  drawShamsa(ctx, cx, 340, 128, 'rgba(236,198,138,0.82)', '#f7ddb0');

  // title — «دیوان حافظ» in a gold calligraphic treatment, auto-fitted to the frame
  const titleFill = ctx.createLinearGradient(0, 550, 0, 730);
  titleFill.addColorStop(0, '#fff3df');
  titleFill.addColorStop(0.5, '#f3d29c');
  titleFill.addColorStop(1, '#d8a468');
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  let titleSize = 132;
  do {
    ctx.font = `700 ${titleSize}px "Vazirmatn", "Tahoma", sans-serif`;
    if (ctx.measureText('دیوان حافظ').width <= 556) break;
    titleSize -= 4;
  } while (titleSize > 64);
  ctx.fillStyle = titleFill;
  ctx.shadowColor = 'rgba(255,170,100,0.3)';
  ctx.shadowBlur = 24;
  ctx.fillText('دیوان حافظ', cx, 638);
  ctx.restore();

  // calligraphic swash under the title
  ctx.save();
  ctx.strokeStyle = 'rgba(240,203,146,0.72)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - 186, 716);
  ctx.bezierCurveTo(cx - 94, 736, cx + 94, 736, cx + 186, 716);
  ctx.stroke();
  ctx.restore();

  text(ctx, 'حافظ شیرازی', cx, 774, { size: 30, weight: 500, color: 'rgba(242,213,168,0.82)' });

  divider(ctx, cx, 834, 160, 'rgba(236,198,138,0.62)');

  text(ctx, 'از دانه تا سپیده', cx, 890, { size: 28, weight: 500, color: 'rgba(242,213,168,0.78)' });
  trackedText(ctx, 'FROM SEED TO DAWN', cx, 938, { size: 20, weight: 500, color: 'rgba(242,213,168,0.62)', tracking: 7 });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

function drawPomegranateMotif(ctx, cx, cy) {
  ctx.save();
  ctx.translate(cx, cy);

  // dotted orbit
  ctx.save();
  ctx.setLineDash([2, 11]);
  ctx.strokeStyle = 'rgba(160,108,58,0.5)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.ellipse(0, 0, 188, 198, -0.05, 0, TAU);
  ctx.stroke();
  ctx.restore();

  // body silhouette
  ctx.strokeStyle = 'rgba(108,58,36,0.72)';
  ctx.lineWidth = 2.6;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-64, -76);
  ctx.bezierCurveTo(-144, -48, -144, 64, -58, 112);
  ctx.bezierCurveTo(-24, 136, 24, 136, 58, 112);
  ctx.bezierCurveTo(144, 64, 144, -48, 64, -76);
  ctx.bezierCurveTo(34, -100, -34, -100, -64, -76);
  ctx.closePath();
  ctx.stroke();

  // crown
  ctx.beginPath();
  ctx.moveTo(-58, -80);
  ctx.lineTo(-52, -106);
  ctx.lineTo(-34, -123);
  ctx.lineTo(-22, -102);
  ctx.lineTo(0, -140);
  ctx.lineTo(22, -102);
  ctx.lineTo(34, -123);
  ctx.lineTo(52, -106);
  ctx.lineTo(58, -80);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-34, -123);
  ctx.lineTo(-27, -93);
  ctx.moveTo(34, -123);
  ctx.lineTo(27, -93);
  ctx.stroke();

  // inner membranes, drawn very lightly
  ctx.strokeStyle = 'rgba(150,97,56,0.32)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-100, -30);
  ctx.bezierCurveTo(-60, -58, -10, -56, 28, -62);
  ctx.moveTo(-102, 22);
  ctx.bezierCurveTo(-60, 4, -18, 10, 16, -4);
  ctx.moveTo(-66, 78);
  ctx.bezierCurveTo(-34, 58, -8, 62, 22, 48);
  ctx.moveTo(64, -34);
  ctx.bezierCurveTo(96, -10, 96, 34, 68, 72);
  ctx.stroke();

  // seeds as small stars
  const seeds = [
    [-52, -26, 15, 0],
    [-12, -46, 11, 1],
    [36, -34, 16, 0],
    [64, 4, 10, 1],
    [-76, 18, 11, 1],
    [-30, 10, 18, 0],
    [14, 24, 13, 1],
    [42, 64, 11, 0],
    [-24, 72, 14, 0],
    [-56, 82, 9, 1],
    [80, 76, 7, 1],
    [-96, 56, 6, 1],
  ];
  seeds.forEach(([x, y, r, kind]) => {
    sparkle(ctx, x, y, r, kind === 0 ? '#a36f3a' : '#8d3940', 0.9);
  });
  // tiny berry dots
  const dots = [
    [-38, -8, 3.2],
    [4, -10, 2.6],
    [26, 2, 3],
    [-8, 44, 3.4],
    [20, 82, 2.8],
    [-70, 48, 2.6],
    [60, 40, 2.4],
  ];
  ctx.fillStyle = 'rgba(118,54,42,0.55)';
  dots.forEach(([x, y, r]) => {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  });

  // a few celestial sparkles around the fruit
  sparkle(ctx, -128, -152, 12, '#a8783f', 0.82);
  sparkle(ctx, 142, -120, 9, '#a8783f', 0.72);
  sparkle(ctx, 152, 136, 12, '#a8783f', 0.78);
  sparkle(ctx, -128, 148, 7, '#a8783f', 0.65);

  ctx.restore();
}

function createPageTexture(THREE, side) {
  const width = 800;
  const height = 1024;
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  const cx = width / 2;

  paperBase(ctx, width, height, side === 'right' ? 0x51de1 : 0x51de2, side);
  drawPageFrame(ctx, 'rgba(144,96,50,0.34)');

  const inkMain = '#46201f';
  const inkSoft = 'rgba(92,56,40,0.82)';
  const inkGold = '#946434';

  if (side === 'right') {
    text(ctx, 'یلدای ۱۴۰۵', cx, 108, { size: 25, weight: 500, color: 'rgba(148,100,52,0.92)' });
    divider(ctx, cx, 146, 148, 'rgba(148,100,52,0.62)');

    text(ctx, 'دیوان حافظ', cx, 244, { size: 64, weight: 700, color: '#6d2f25' });
    text(ctx, 'حافظ شیرازی', cx, 308, { size: 26, weight: 500, color: inkSoft });
    text(ctx, 'فالِ شب یلدا', cx, 366, { size: 25, weight: 400, color: inkSoft });

    ctx.save();
    ctx.strokeStyle = 'rgba(148,100,52,0.4)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - 150, 414);
    ctx.lineTo(cx + 150, 414);
    ctx.stroke();
    ctx.restore();

    text(ctx, 'و بعضی قصه‌ها،', cx, 496, { size: 39, weight: 500, color: inkMain });
    text(ctx, 'در بلندترین شب سال،', cx, 568, { size: 39, weight: 500, color: inkMain });
    text(ctx, 'دوباره زنده می‌شوند.', cx, 640, { size: 39, weight: 500, color: inkMain });

    sparkle(ctx, cx, 726, 15, inkGold, 0.86);
    sparkle(ctx, cx - 30, 726, 5, inkGold, 0.56);
    sparkle(ctx, cx + 30, 726, 5, inkGold, 0.56);

    text(ctx, 'برای گرفتن فال،', cx, 862, { size: 25, weight: 500, color: inkSoft });
    text(ctx, '«گرفتن فال» را بزنید.', cx, 900, { size: 25, weight: 500, color: inkSoft });
  } else {
    text(ctx, 'شب یلدا', cx, 150, { size: 52, weight: 700, color: inkMain });
    text(ctx, 'فال حافظ', cx, 208, { size: 26, weight: 500, color: inkSoft });

    drawPomegranateMotif(ctx, cx, 500);

    text(ctx, 'قصه‌ها را ورق بزن؛', cx, 790, { size: 31, weight: 500, color: inkMain });
    text(ctx, 'شاید ستاره‌ای از دل این شب،', cx, 838, { size: 30, weight: 500, color: inkMain });
    text(ctx, 'سهم تو باشد.', cx, 886, { size: 30, weight: 500, color: '#6d2f25' });

    divider(ctx, cx, 944, 108, 'rgba(148,100,52,0.5)');
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  return texture;
}

/** Plain paper leaf used by the page-turn animation. */
function createBlankPageTexture(THREE) {
  const width = 800;
  const height = 1024;
  const canvas = makeCanvas(width, height);
  const ctx = canvas.getContext('2d');
  paperBase(ctx, width, height, 0x51de3, 'right');
  drawPageFrame(ctx, 'rgba(144,96,50,0.34)');
  ctx.save();
  ctx.strokeStyle = 'rgba(148,100,52,0.34)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(150, 512);
  ctx.lineTo(340, 512);
  ctx.moveTo(460, 512);
  ctx.lineTo(650, 512);
  ctx.stroke();
  ctx.restore();
  sparkle(ctx, 400, 512, 18, 'rgba(148,100,52,0.68)', 0.9);
  sparkle(ctx, 400, 512, 7, 'rgba(148,100,52,0.56)', 0.7);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 8;
  return texture;
}

/** Break Persian text into lines that fit maxWidth (splits on spaces). */
function wrapLines(ctx, text, maxWidth) {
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

/** Draw a fortune onto a 800×1024 book page canvas. */
function drawFortunePage(ctx, fortune, compact = false) {
  const width = 800;
  const height = 1024;
  const cx = width / 2;

  paperBase(ctx, width, height, 0x51de1, 'right');
  drawPageFrame(ctx, 'rgba(144,96,50,0.34)');

  const inkMain = '#46201f';
  const inkSoft = 'rgba(92,56,40,0.82)';
  const inkGold = 'rgba(148,100,52,0.86)';

  text(ctx, fortune.title || 'فال حافظ', cx, compact ? 96 : 130, { size: compact ? 42 : 44, weight: 700, color: inkMain });
  divider(ctx, cx, compact ? 140 : 190, compact ? 164 : 164, inkGold);

  // Poem text: RTL, comfortable size, auto-fitted so no line is ever cut off.
  // The compact page uses larger type and wider margins because the whole
  // open book is shown at once on a phone, making each page smaller on screen.
  const poemTop = compact ? 170 : 244;
  const poemBottom = compact ? 620 : 808;
  const maxWidth = compact ? 672 : 608;
  const rightX = compact ? 736 : 706;
  let poemSize = compact ? 54 : 42;
  const poemMin = compact ? 34 : 24;
  const poemLeading = compact ? 1.58 : 1.78;
  let poemLines = [];
  let poemLineHeight = 0;
  do {
    ctx.save();
    ctx.font = `500 ${poemSize}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
    poemLines = wrapLines(ctx, fortune.text || '', maxWidth);
    ctx.restore();
    poemLineHeight = Math.round(poemSize * poemLeading);
    if (poemLines.length * poemLineHeight <= poemBottom - poemTop) break;
    poemSize -= 2;
  } while (poemSize > poemMin);

  ctx.save();
  ctx.font = `500 ${poemSize}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
  ctx.fillStyle = inkMain;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const blockHeight = poemLines.length * poemLineHeight;
  const leadIn = Math.min(compact ? 18 : 40, Math.max(0, (poemBottom - poemTop - blockHeight) * (compact ? 0.1 : 0.18)));
  let y = poemTop + leadIn + poemLineHeight * 0.5;
  for (const line of poemLines) {
    ctx.fillText(line, rightX, y);
    y += poemLineHeight;
  }
  ctx.restore();

  // Interpretation under the poem, auto-fitted too.
  const meaning = (fortune.interpretation || '').trim();
  const meaningTop = Math.max(y + (compact ? 16 : 24), compact ? 566 : 616);
  const meaningBottom = compact ? 904 : 922;
  const meaningMaxWidth = compact ? 636 : 556;
  if (meaning) {
    let size = compact ? 50 : 30;
    const meaningMin = compact ? 28 : 20;
    let mLines = [];
    let mLine = 0;
    do {
      ctx.save();
      ctx.font = `${compact ? 500 : 400} ${size}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
      mLines = wrapLines(ctx, meaning, meaningMaxWidth);
      ctx.restore();
      mLine = Math.round(size * (compact ? 1.56 : 1.85));
      if (mLines.length * mLine <= meaningBottom - meaningTop) break;
      size -= 2;
    } while (size > meaningMin);

    ctx.save();
    ctx.font = `${compact ? 500 : 400} ${size}px "Vazirmatn", "Tahoma", "Segoe UI", sans-serif`;
    ctx.fillStyle = compact ? '#543026' : inkSoft;
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    let my = meaningTop + mLine * 0.5;
    // thin accent rule beside the interpretation
    const ruleX = compact ? 750 : 722;
    ctx.strokeStyle = 'rgba(170,110,58,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ruleX, my - mLine * 0.38);
    ctx.lineTo(ruleX, Math.min(meaningBottom + 8, my + (mLines.length - 1) * mLine + mLine * 0.38));
    ctx.stroke();
    for (const line of mLines) {
      if (my > meaningBottom + 2) break;
      ctx.fillText(line, rightX, my);
      my += mLine;
    }
    ctx.restore();
  }

  sparkle(ctx, cx, compact ? 958 : 956, 12, inkGold, 0.8);
  sparkle(ctx, cx - 30, compact ? 958 : 956, 5, inkGold, 0.5);
  sparkle(ctx, cx + 30, compact ? 958 : 956, 5, inkGold, 0.5);
}

function createGlowTexture(THREE) {
  const size = 256;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,232,190,0.95)');
  g.addColorStop(0.18, 'rgba(255,196,130,0.62)');
  g.addColorStop(0.46, 'rgba(244,132,96,0.22)');
  g.addColorStop(0.75, 'rgba(160,60,70,0.06)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/* -------------------------------------------------------------------------- */
/* Book                                                                       */
/* -------------------------------------------------------------------------- */

export class CosmicBook {
  constructor(THREE, quality) {
    this.THREE = THREE;
    this.quality = quality;
    this.reducedMotion = quality.reducedMotion;
    this.W = 1.25;
    this.H = 1.6;
    this.T = 0.11;
    this.displayScale = 1;
    this.compact = false;
    this.fortune = null;
    this.pendingFortune = null;
    this.turning = false;
    this.turnPending = false;
    this.turnT = 0;
    this.turnApplied = false;
    this.openProgress = 0;
    this._lastTime = 0;

    this.group = new THREE.Group();
    this.group.visible = false;

    this._build();
  }

  _build() {
    const { THREE, W, H, T } = this;

    const coverTexture = createCoverTexture(THREE);
    const pageTextureLeft = createPageTexture(THREE, 'left');
    const pageTextureRight = createPageTexture(THREE, 'right');
    const blankPageTexture = createBlankPageTexture(THREE);
    this.defaultRightTexture = pageTextureRight;
    this.textures = [coverTexture, pageTextureLeft, pageTextureRight, blankPageTexture];

    // Reusable canvas/texture for rendering a chosen fortune onto the page.
    this.fortuneCanvas = makeCanvas(800, 1024);
    this.fortuneTexture = new THREE.CanvasTexture(this.fortuneCanvas);
    this.fortuneTexture.colorSpace = THREE.SRGBColorSpace;
    this.fortuneTexture.generateMipmaps = false;
    this.fortuneTexture.minFilter = THREE.LinearFilter;
    this.fortuneTexture.magFilter = THREE.LinearFilter;
    this.fortuneTexture.anisotropy = 8;

    const paper = new THREE.MeshStandardMaterial({
      color: 0xe0cdaf,
      roughness: 0.9,
      metalness: 0,
      emissive: 0x321306,
      emissiveIntensity: 0.12,
    });
    const paperEdge = new THREE.MeshStandardMaterial({
      color: 0xc2a983,
      roughness: 0.92,
      metalness: 0,
      emissive: 0x2a1005,
      emissiveIntensity: 0.1,
    });
    const cover = new THREE.MeshStandardMaterial({
      color: 0x4a0e1e,
      roughness: 0.58,
      metalness: 0.16,
      emissive: 0x16030a,
      emissiveIntensity: 0.4,
    });
    const coverFront = new THREE.MeshStandardMaterial({
      map: coverTexture,
      color: 0xffffff,
      roughness: 0.56,
      metalness: 0.14,
      emissive: 0xffffff,
      emissiveMap: coverTexture,
      emissiveIntensity: 0.1,
    });
    const coverInside = new THREE.MeshStandardMaterial({
      color: 0x3a0b18,
      roughness: 0.7,
      metalness: 0.1,
      emissive: 0x100207,
      emissiveIntensity: 0.3,
      side: THREE.DoubleSide,
    });

    this.materials = { paper, paperEdge, cover, coverFront, coverInside };

    const pageMaterials = [paperEdge, paperEdge, paperEdge, paperEdge, paper, paper];
    const coverMaterials = [cover, cover, cover, cover, coverFront, coverInside];

    // Static right-hand stack + back cover
    const rightPages = new THREE.Mesh(new THREE.BoxGeometry(W, H, T * 0.9), pageMaterials);
    rightPages.position.set(W / 2, 0, 0);
    this.group.add(rightPages);

    const backCover = new THREE.Mesh(new THREE.BoxGeometry(W + 0.07, H + 0.08, 0.045), coverInside);
    backCover.position.set(W / 2, 0, -T * 0.62);
    this.group.add(backCover);

    // Rounded spine along the hinge
    const spine = new THREE.Mesh(new THREE.CylinderGeometry(T * 0.66, T * 0.66, H + 0.09, 20, 1, false), cover);
    spine.position.set(0, 0, -T * 0.1);
    this.group.add(spine);

    // Gold spine bands
    const bandMaterial = new THREE.MeshStandardMaterial({
      color: 0xd8b47a,
      roughness: 0.42,
      metalness: 0.6,
      emissive: 0x3a2408,
      emissiveIntensity: 0.25,
    });
    this.bandMaterial = bandMaterial;
    [-0.46, 0, 0.46].forEach((y) => {
      const band = new THREE.Mesh(new THREE.TorusGeometry(T * 0.68, 0.011, 8, 24), bandMaterial);
      band.rotation.x = Math.PI / 2;
      band.position.set(0, y, -T * 0.1);
      band.scale.set(1, 0.9, 1);
      this.group.add(band);
    });

    // Hinged left half: page stack + front cover swing together about the spine
    this.leftHalf = new THREE.Group();
    this.group.add(this.leftHalf);

    const stackZ = T * 0.5;
    const stackD = T * 0.55;
    const leftPages = new THREE.Mesh(new THREE.BoxGeometry(W, H, stackD), pageMaterials);
    leftPages.position.set(W / 2, 0, stackZ);
    this.leftHalf.add(leftPages);

    this.frontCover = new THREE.Mesh(new THREE.BoxGeometry(W + 0.07, H + 0.08, 0.04), coverMaterials);
    this.frontCover.position.set(W / 2, 0, stackZ + stackD / 2 + 0.027);
    this.leftHalf.add(this.frontCover);

    // Engraved page planes shown once the cover has swung aside
    const pageGeo = new THREE.PlaneGeometry(W * 0.94, H * 0.93);
    this.leftPageMat = new THREE.MeshBasicMaterial({
      map: pageTextureLeft,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.rightPageMat = new THREE.MeshBasicMaterial({
      map: pageTextureRight,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    this.leftPage = new THREE.Mesh(pageGeo, this.leftPageMat);
    this.leftPage.position.set(-W * 0.49, 0, 0.092);
    this.leftPage.rotation.y = -0.06;
    this.leftPage.renderOrder = 5;
    this.leftPage.visible = false;
    this.group.add(this.leftPage);

    this.rightPage = new THREE.Mesh(pageGeo, this.rightPageMat);
    this.rightPage.position.set(W * 0.49, 0, 0.092);
    this.rightPage.rotation.y = 0.06;
    this.rightPage.renderOrder = 5;
    this.rightPage.visible = false;
    this.group.add(this.rightPage);

    // Turning page: hinged at the spine, flips right → left to reveal the fortune.
    this.turnPageMat = new THREE.MeshBasicMaterial({
      map: blankPageTexture,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.turnPage = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.94, H * 0.93), this.turnPageMat);
    this.turnPage.position.set(W * 0.49, 0, 0.108);
    this.turnPage.renderOrder = 8;
    this.turnPivot = new THREE.Group();
    this.turnPivot.visible = false;
    this.turnPivot.add(this.turnPage);
    this.group.add(this.turnPivot);

    // Ribbon bookmark
    this.ribbonMat = new THREE.MeshBasicMaterial({
      color: 0x8e1f32,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const ribbon = new THREE.Mesh(new THREE.PlaneGeometry(0.085, 0.56), this.ribbonMat);
    ribbon.position.set(0.11, -H / 2 - 0.21, 0.105);
    ribbon.rotation.z = 0.075;
    ribbon.renderOrder = 6;
    this.ribbon = ribbon;
    this.group.add(ribbon);

    // Soft additive halo behind the spreading pages
    this.glowMat = new THREE.SpriteMaterial({
      map: createGlowTexture(THREE),
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.glow = new THREE.Sprite(this.glowMat);
    this.glow.position.set(0, 0.05, -0.32);
    this.glow.scale.setScalar(3.4);
    this.glow.renderOrder = 0;
    this.group.add(this.glow);

    // Warm light living between the pages
    this.light = new THREE.PointLight(0xffd2a0, 0, 9, 2);
    this.light.position.set(0, 0.3, 1.25);
    this.group.add(this.light);
  }

  setPixelRatio() {
    // Kept for a consistent stage interface; the book uses standard materials.
  }

  /** Paint the fortune onto the reusable right-page texture. */
  _applyFortune(fortune, compact = this.compact) {
    this.fortune = fortune || null;
    this._fortuneCompact = compact;
    const ctx = this.fortuneCanvas.getContext('2d');
    ctx.clearRect(0, 0, 800, 1024);
    drawFortunePage(ctx, fortune, Boolean(compact));
    this.fortuneTexture.needsUpdate = true;
    this.rightPageMat.map = this.fortuneTexture;
    this.rightPageMat.needsUpdate = true;
  }

  /**
   * Queue a fortune. The book opens on the first request, then a page leaf
   * turns around the spine; the poem is revealed as the leaf settles.
   */
  setFortune(fortune) {
    if (!fortune) {
      this.fortune = null;
      this._fortuneCompact = undefined;
      this.pendingFortune = null;
      this.turning = false;
      this.turnPending = false;
      this.turnT = 0;
      this.turnApplied = false;
      this.turnPivot.visible = false;
      this.rightPageMat.map = this.defaultRightTexture;
      this.rightPageMat.needsUpdate = true;
      return;
    }
    if (this.reducedMotion) {
      this.pendingFortune = null;
      this.turning = false;
      this.turnPending = false;
      this._applyFortune(fortune);
      return;
    }
    this.pendingFortune = fortune;
    this.turning = false;
    this.turnPending = true;
    this.turnT = 0;
    this.turnApplied = false;
  }

  /**
   * @param {number} p پیشرفت ۰ تا ۱
   * @param {number} time ثانیه
   */
  update(p, time, options = {}) {
    const appear = smoothstep(0.612, 0.68, p);
    const disappear = smootherstep(0.876, 0.932, p);
    const reading = clamp01(options.reading || 0);
    const compact = options.compact !== undefined ? Boolean(options.compact) : this.compact;

    const dt = Math.min(0.05, Math.max(0, time - this._lastTime));
    this._lastTime = time;

    if (p <= 0.61 || p >= 0.935 || appear <= 0.0005) {
      this.group.visible = false;
      this.turnPivot.visible = false;
      this.turning = false;
      this.turnPending = false;
      return;
    }

    // If the layout switched between portrait and landscape after a fortune
    // was drawn, repaint it with the matching type scale.
    if (this.fortune && this._fortuneCompact !== compact) {
      this._applyFortune(this.fortune, compact);
    }

    const { W } = this;
    const t = time * (this.reducedMotion ? 0.25 : 1);
    const appearEase = 1 - Math.pow(1 - appear, 3);

    // The book stays closed until the visitor asks for a fortune. `reading`
    // (driven by the button) opens the cover and brings the book forward.
    this.openProgress += (reading - this.openProgress) * (1 - Math.exp(-dt * 6));
    if (this.turnPending && this.openProgress > 0.82) {
      this.turnPending = false;
      this.turning = true;
      this.turnT = 0;
      this.turnApplied = false;
    }
    if (this.turning) {
      this.turnT = Math.min(1, this.turnT + dt / 0.85);
      if (!this.turnApplied && this.turnT >= 0.52 && this.pendingFortune) {
        this.turnApplied = true;
        const next = this.pendingFortune;
        this.pendingFortune = null;
        this._applyFortune(next);
      }
      if (this.turnT >= 1) this.turning = false;
    }

    const closing = smoothstep(0.83, 0.89, p);
    const openEase = smootherstep(0, 1, clamp01(this.openProgress)) * (1 - closing);

    // Reading view: on wide screens the open book fills the stage; on compact
    // screens the whole spread is fitted to the viewport width (fitScale is
    // derived from the camera maths) and centred, so neither page is cropped.
    const baseScale = (0.6 + 0.4 * appearEase) * (1 - disappear) * this.displayScale;
    const fitTarget = options.fitScale ? options.fitScale * (1 - disappear) : baseScale;
    const scale = compact ? baseScale + (fitTarget - baseScale) * reading : baseScale * (1 + 0.72 * reading);

    this.group.visible = true;
    this.group.scale.setScalar(scale);
    this.group.position.set(
      -W * 0.24 * (1 - openEase),
      0.07 * Math.sin(t * 0.5) * appear * (1 - reading) + 0.24 * disappear,
      -3.0 * disappear
    );
    // Flatten the tilt a little on compact reading for less perspective distortion.
    const tiltX = compact ? -0.13 * (1 - 0.6 * reading) : -0.13;
    this.group.rotation.set(
      tiltX + 0.035 * Math.sin(t * 0.34) - 0.16 * disappear,
      -0.34 * (1 - appearEase) + (compact ? 0.014 : 0.025) * Math.sin(t * 0.4),
      0.018 * Math.sin(t * 0.27)
    );

    // Physical opening: the left half swings up toward the viewer and over to the left
    this.leftHalf.rotation.y = -Math.PI * openEase;

    // The right-hand page reveals itself as soon as the cover swings past
    // upright; the left-hand page artwork waits until that half is nearly flat
    // so it never shows through the cover or doubles up mid-swing.
    const rightPageFade = smoothstep(0.42, 0.92, openEase);
    const leftPageFade = smoothstep(0.82, 0.995, openEase);
    this.leftPageMat.opacity = leftPageFade;
    this.rightPageMat.opacity = rightPageFade;
    this.leftPage.visible = leftPageFade > 0.002;
    this.rightPage.visible = rightPageFade > 0.002;

    // Page-turn animation: a paper leaf swings around the spine.
    this.turnPivot.visible = this.turning;
    if (this.turning) {
      const te = smootherstep(0, 1, clamp01(this.turnT));
      this.turnPivot.rotation.y = -Math.PI * te;
      this.turnPage.position.z = 0.108 + Math.sin(te * Math.PI) * 0.055;
      this.turnPageMat.opacity = Math.min(1, openEase * 1.4);
    } else {
      this.turnPageMat.opacity = 0;
    }

    this.ribbonMat.opacity = rightPageFade * (1 - disappear);
    this.ribbon.position.z = 0.105;

    // Glow and warm light
    const glowPulse = 0.88 + 0.12 * Math.sin(t * 1.15);
    this.glowMat.opacity = appear * (0.2 + 0.42 * openEase) * (1 - disappear) * glowPulse;
    const glowScale = (2.4 + 3.4 * openEase) * (0.72 + 0.28 * appearEase) * (1 - 0.35 * disappear);
    this.glow.scale.setScalar(glowScale);
    this.light.intensity = (5 + 34 * openEase) * appear * (1 - disappear);

    // Faint breathing of the cover metalness glow
    this.materials.coverFront.emissiveIntensity = 0.08 + 0.06 * openEase;
    this.bandMaterial.emissiveIntensity = 0.2 + 0.2 * openEase;
  }

  dispose() {
    this.group.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
    });
    Object.values(this.materials).forEach((material) => material.dispose());
    this.leftPageMat.dispose();
    this.rightPageMat.dispose();
    this.turnPageMat.dispose();
    this.ribbonMat.dispose();
    this.glowMat.dispose();
    this.bandMaterial.dispose();
    this.fortuneTexture.dispose();
    this.textures.forEach((texture) => texture.dispose());
  }
}
