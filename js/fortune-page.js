/**
 * Two-page fortune renderer.
 *
 * Draws the selected Hafez fortune onto two 800×1024 book page canvases:
 *   right page → the poem (unchanged verse text, RTL, centred)
 *   left page  → its interpretation (RTL, right-aligned prose)
 *
 * Desktop auto-fits its typography to the page content area. Compact (portrait)
 * pages keep a fixed, readable type scale and become independently scrollable
 * inside their own paper bounds when a poem or interpretation is longer than
 * the page. The book itself never changes size.
 */

const PAGE_W = 800;
const PAGE_H = 1024;
const TAU = Math.PI * 2;

const CONTENT = { left: 80, right: 720, top: 196, bottom: 932 };
const CONTENT_W = CONTENT.right - CONTENT.left;
const CONTENT_H = CONTENT.bottom - CONTENT.top;

const FONT_FAMILY = '"Vazirmatn", "Tahoma", "Segoe UI", sans-serif';
const INK_POEM = '#3a1c1c';
const INK_MEANING = '#4d2a24';
const INK_GOLD = 'rgba(148,100,52,0.86)';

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
  sparkle(ctx, cx, y, 8, color, 0.95);
  ctx.restore();
}

function paperBase(ctx, width, height, seed, side) {
  const rng = mulberry32(seed);
  const base = ctx.createLinearGradient(0, 0, width, height);
  base.addColorStop(0, '#fcf4e3');
  base.addColorStop(0.5, '#f4e6cc');
  base.addColorStop(1, '#ead6b5');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, width, height);

  const lightX = side === 'right' ? width * 0.78 : width * 0.22;
  const light = ctx.createRadialGradient(lightX, height * 0.12, 10, lightX, height * 0.12, width * 0.85);
  light.addColorStop(0, 'rgba(255,255,255,0.36)');
  light.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, height);

  for (let i = 0; i < 700; i += 1) {
    const x = rng() * width;
    const y = rng() * height;
    const r = 0.5 + rng() * 1.5;
    ctx.fillStyle = rng() > 0.5 ? `rgba(104,70,38,${0.012 + rng() * 0.035})` : `rgba(255,255,255,${0.05 + rng() * 0.08})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  const gx0 = side === 'right' ? 0 : width;
  const gx1 = side === 'right' ? 110 : width - 110;
  const gutter = ctx.createLinearGradient(gx0, 0, gx1, 0);
  gutter.addColorStop(0, 'rgba(82,52,28,0.22)');
  gutter.addColorStop(0.28, 'rgba(82,52,28,0.08)');
  gutter.addColorStop(1, 'rgba(82,52,28,0)');
  ctx.fillStyle = gutter;
  ctx.fillRect(0, 0, width, height);

  const vignette = ctx.createRadialGradient(width / 2, height / 2, height * 0.32, width / 2, height / 2, height * 0.78);
  vignette.addColorStop(0, 'rgba(90,55,25,0)');
  vignette.addColorStop(1, 'rgba(90,55,25,0.16)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, width, height);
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

  [
    [58, 58],
    [742, 58],
    [58, 966],
    [742, 966],
  ].forEach(([x, y]) => sparkle(ctx, x, y, 8, ink, 0.55));
}

function createBase(side) {
  const canvas = makeCanvas(PAGE_W, PAGE_H);
  const ctx = canvas.getContext('2d');
  const cx = PAGE_W / 2;

  paperBase(ctx, PAGE_W, PAGE_H, side === 'right' ? 0x51de1 : 0x51de2, side);
  drawPageFrame(ctx, 'rgba(144,96,50,0.34)');

  divider(ctx, cx, 152, 136, 'rgba(148,100,52,0.62)');

  // Small closing ornament at the foot of the page (kept clear of the text area).
  sparkle(ctx, cx, 962, 8, INK_GOLD, 0.66);
  sparkle(ctx, cx - 24, 962, 3.5, INK_GOLD, 0.45);
  sparkle(ctx, cx + 24, 962, 3.5, INK_GOLD, 0.45);

  return canvas;
}

/** Page label, drawn at a readable size for the active layout. */
function drawPageLabel(ctx, side, compact) {
  ctx.save();
  ctx.font = `600 ${compact ? 58 : 36}px ${FONT_FAMILY}`;
  ctx.fillStyle = '#6d2f25';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.direction = 'rtl';
  ctx.fillText(side === 'right' ? 'فال حافظ' : 'تعبیر فال', PAGE_W / 2, 108);
  ctx.restore();
}

/** Break one source line into wrapped lines without changing its words. */
function wrapLine(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(test).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export class FortunePagePainter {
  constructor() {
    this.leftCanvas = makeCanvas(PAGE_W, PAGE_H);
    this.rightCanvas = makeCanvas(PAGE_W, PAGE_H);
    this.leftCtx = this.leftCanvas.getContext('2d');
    this.rightCtx = this.rightCanvas.getContext('2d');
    this.measureCtx = makeCanvas(8, 8).getContext('2d');
    // Small reusable buffer for paper-textured edge fades while scrolling.
    this.fadeCanvas = makeCanvas(CONTENT_W, 64);
    this.fadeCtx = this.fadeCanvas.getContext('2d');
    this.leftBase = createBase('left');
    this.rightBase = createBase('right');
    this.fortune = null;
    this.compact = false;
    this.layouts = { left: null, right: null };
    this.scrolls = { left: 0, right: 0 };
  }

  /** Choose the largest font size that fits; if none fits, use the minimum and enable scrolling. */
  _measure(ctx, raw, size, leading, gapFactor, isPoem) {
    const lineH = size * leading;
    const gapH = lineH * gapFactor;
    const font = `${isPoem ? 500 : 400} ${size}px ${FONT_FAMILY}`;
    const items = [];
    let total = 0;

    ctx.save();
    ctx.font = font;
    const sourceLines = String(raw || '').replace(/\r\n?/g, '\n').split('\n');
    for (const source of sourceLines) {
      if (!source.trim()) {
        if (items.length > 0) {
          items.push({ blank: true, h: gapH });
          total += gapH;
        }
        continue;
      }
      const wrapped = wrapLine(ctx, source, CONTENT_W);
      for (const line of wrapped) {
        items.push({ text: line, h: lineH });
        total += lineH;
      }
    }
    ctx.restore();

    // Do not keep trailing empty space at the very end.
    while (items.length > 0 && items[items.length - 1].blank) {
      total -= items[items.length - 1].h;
      items.pop();
    }

    const scrollable = total > CONTENT_H;
    const maxScroll = scrollable ? total - CONTENT_H + 26 : 0;
    const topPad = scrollable ? 0 : Math.max(0, (CONTENT_H - total) * (isPoem ? 0.34 : 0.24));
    return { size, lineH, gapH, font, items, total, maxScroll, topPad };
  }

  _layoutSide(side) {
    const isPoem = side === 'right';
    const fortune = this.fortune;
    if (!fortune) return null;
    const raw = isPoem ? fortune.text || '' : fortune.interpretation || '';
    const compact = this.compact;
    const leading = isPoem ? 1.6 : 1.85;
    const gapFactor = isPoem ? 0.45 : 0.7;

    // Compact pages use a fixed, comfortable type scale. Long content scrolls
    // instead of shrinking the type below a readable size.
    if (compact) {
      return this._measure(this.measureCtx, raw, isPoem ? 66 : 56, leading, gapFactor, isPoem);
    }

    const range = isPoem ? { max: 38, min: 23 } : { max: 30, min: 21 };
    let chosen = null;
    for (let size = range.max; size >= range.min; size -= 1) {
      chosen = this._measure(this.measureCtx, raw, size, leading, gapFactor, isPoem);
      if (chosen.total <= CONTENT_H) break;
    }
    return chosen;
  }

  _paintSide(side) {
    const ctx = side === 'right' ? this.rightCtx : this.leftCtx;
    const base = side === 'right' ? this.rightBase : this.leftBase;
    const layout = this.layouts[side];
    const isPoem = side === 'right';

    ctx.clearRect(0, 0, PAGE_W, PAGE_H);
    ctx.drawImage(base, 0, 0);
    if (!layout) return;
    drawPageLabel(ctx, side, this.compact);

    const scrollY = this.scrolls[side];

    // Text is strictly clipped to the inner content area of the paper.
    ctx.save();
    ctx.beginPath();
    ctx.rect(CONTENT.left, CONTENT.top, CONTENT_W, CONTENT_H);
    ctx.clip();
    ctx.font = layout.font;
    ctx.fillStyle = isPoem ? INK_POEM : INK_MEANING;
    ctx.direction = 'rtl';
    ctx.textBaseline = 'middle';
    ctx.textAlign = isPoem ? 'center' : 'right';
    const x = isPoem ? PAGE_W / 2 : CONTENT.right;

    let y = CONTENT.top + layout.topPad - scrollY + layout.lineH * 0.5;
    for (const item of layout.items) {
      if (!item.blank) {
        if (y > CONTENT.top - layout.lineH && y < CONTENT.bottom + layout.lineH) {
          ctx.fillText(item.text, x, y);
        }
      }
      y += item.h;
    }
    ctx.restore();

    if (layout.maxScroll > 0) {
      this._drawScrollHints(ctx, base, scrollY, layout.maxScroll);
    }
  }

  /** Re-apply the paper texture over one content edge so text fades into paper itself. */
  _fadeEdge(ctx, base, y, height, fromAlpha, toAlpha) {
    const temp = this.fadeCtx;
    temp.clearRect(0, 0, CONTENT_W, 64);
    temp.globalCompositeOperation = 'source-over';
    temp.drawImage(base, CONTENT.left, y, CONTENT_W, height, 0, 0, CONTENT_W, height);
    temp.globalCompositeOperation = 'destination-in';
    const g = temp.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, `rgba(0,0,0,${fromAlpha})`);
    g.addColorStop(1, `rgba(0,0,0,${toAlpha})`);
    temp.fillStyle = g;
    temp.fillRect(0, 0, CONTENT_W, height);
    temp.globalCompositeOperation = 'source-over';
    ctx.drawImage(this.fadeCanvas, 0, 0, CONTENT_W, height, CONTENT.left, y, CONTENT_W, height);
  }

  _drawScrollHints(ctx, base, scrollY, maxScroll) {
    const fadeHeight = this.compact ? 50 : 34;
    const chevronScale = this.compact ? 2.2 : 1;
    const indicatorX = PAGE_W - 59;

    if (scrollY > 0.5) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(CONTENT.left, CONTENT.top, CONTENT_W, fadeHeight);
      ctx.clip();
      this._fadeEdge(ctx, base, CONTENT.top, fadeHeight, 0.98, 0);
      ctx.restore();
      this._chevron(ctx, indicatorX, CONTENT.top + 18 * chevronScale, -1, chevronScale);
    }

    if (scrollY < maxScroll - 0.5) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(CONTENT.left, CONTENT.bottom - fadeHeight, CONTENT_W, fadeHeight);
      ctx.clip();
      this._fadeEdge(ctx, base, CONTENT.bottom - fadeHeight, fadeHeight, 0, 0.98);
      ctx.restore();
      this._chevron(ctx, indicatorX, CONTENT.bottom - 18 * chevronScale, 1, chevronScale);
    }
  }

  _chevron(ctx, x, y, direction, scale = 1) {
    ctx.save();
    ctx.strokeStyle = 'rgba(112,68,36,0.88)';
    ctx.lineWidth = 2.6 * scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 8 * scale, y - direction * 4 * scale);
    ctx.lineTo(x, y + direction * 4 * scale);
    ctx.lineTo(x + 8 * scale, y - direction * 4 * scale);
    ctx.stroke();
    ctx.restore();
  }

  setCompact(compact) {
    const next = Boolean(compact);
    if (next === this.compact) return false;
    this.compact = next;
    if (this.fortune) {
      this._relayout();
      return true;
    }
    return false;
  }

  setFortune(fortune, compact = this.compact) {
    this.compact = Boolean(compact);
    this.fortune = fortune || null;
    this.scrolls.left = 0;
    this.scrolls.right = 0;
    if (!this.fortune) {
      this.layouts.left = null;
      this.layouts.right = null;
      this._paintSide('left');
      this._paintSide('right');
      return;
    }
    this._relayout();
  }

  _relayout() {
    this.layouts.left = this._layoutSide('left');
    this.layouts.right = this._layoutSide('right');
    this.scrolls.left = Math.min(this.scrolls.left, this.layouts.left.maxScroll);
    this.scrolls.right = Math.min(this.scrolls.right, this.layouts.right.maxScroll);
    this._paintSide('left');
    this._paintSide('right');
  }

  /**
   * Scroll one page's internal reading area by deltaCanvasPx.
   * Returns true when the page consumed the scroll; false at its edges so the
   * normal page scroll can continue.
   */
  scrollBy(side, deltaCanvasPx) {
    const key = side === 'left' ? 'left' : 'right';
    const layout = this.layouts[key];
    if (!layout || layout.maxScroll <= 0 || !Number.isFinite(deltaCanvasPx)) return false;
    const current = this.scrolls[key];
    if (deltaCanvasPx > 0 && current >= layout.maxScroll - 0.5) return false;
    if (deltaCanvasPx < 0 && current <= 0.5) return false;
    const next = Math.min(layout.maxScroll, Math.max(0, current + deltaCanvasPx));
    if (Math.abs(next - current) < 0.01) return false;
    this.scrolls[key] = next;
    this._paintSide(key);
    return true;
  }

  hasOverflow(side) {
    const layout = this.layouts[side === 'left' ? 'left' : 'right'];
    return Boolean(layout && layout.maxScroll > 0);
  }
}
