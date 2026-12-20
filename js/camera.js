/**
 * Camera distance choreography shared by the WebGL stage and the Canvas 2D
 * fallback. Keys are [story progress, camera distance] and are interpolated
 * with a smooth cubic Hermite curve so velocity stays continuous.
 */
export const Z_WIDE = [
  [0.0, 13.2],
  [0.1, 11.3],
  [0.19, 9.0],
  [0.28, 7.7],
  [0.385, 6.8],
  [0.43, 6.5],
  [0.47, 5.9],
  [0.5, 4.8],
  [0.525, 6.4],
  [0.565, 10.8],
  [0.62, 15.2],
  [0.655, 13.1],
  [0.7, 10.4],
  [0.76, 9.0],
  [0.82, 8.45],
  [0.855, 8.7],
  [0.9, 10.4],
  [0.95, 13.5],
  [1.0, 17.0],
];

/** Compact portrait layout: further back so the fruit, constellation and book fit. */
export const Z_COMPACT = [
  [0.0, 15.5],
  [0.1, 13.2],
  [0.19, 11.8],
  [0.28, 11.0],
  [0.385, 10.2],
  [0.43, 9.5],
  [0.47, 8.4],
  [0.5, 6.3],
  [0.525, 8.0],
  [0.565, 11.6],
  [0.62, 15.5],
  [0.655, 14.2],
  [0.7, 12.4],
  [0.76, 11.3],
  [0.82, 10.7],
  [0.855, 10.9],
  [0.9, 12.8],
  [0.95, 15.5],
  [1.0, 18.5],
];

export function sampleKeys(keys, p) {
  const n = keys.length;
  if (n === 0) return 0;
  if (p <= keys[0][0]) return keys[0][1];
  if (p >= keys[n - 1][0]) return keys[n - 1][1];

  let i = 0;
  while (i < n - 2 && p > keys[i + 1][0]) i += 1;

  const [t0, v0] = keys[i];
  const [t1, v1] = keys[i + 1];
  const h = t1 - t0;
  const s = (p - t0) / h;

  const prev = keys[Math.max(i - 1, 0)];
  const next = keys[Math.min(i + 2, n - 1)];
  const m0 = i === 0 ? (v1 - v0) / h : (v1 - prev[1]) / (t1 - prev[0]);
  const m1 = i === n - 2 ? (v1 - v0) / h : (next[1] - v0) / (next[0] - t0);

  const s2 = s * s;
  const s3 = s2 * s;
  return (
    (2 * s3 - 3 * s2 + 1) * v0 +
    (s3 - 2 * s2 + s) * h * m0 +
    (-2 * s3 + 3 * s2) * v1 +
    (s3 - s2) * h * m1
  );
}

/** Horizontal camera shift (as a fraction of screen half-width) for side-copy layout. */
export function wideShiftFraction(aspect) {
  return aspect < 1.55 ? 0.24 : 0.205;
}

/**
 * Scroll-linked placement of the first pomegranate: [progress, x, y, z, scale].
 * It enters further back and off-axis, settles as the centrepiece, then makes
 * small lateral/depth moves that support the story before dissolving.
 */
export const POM_WIDE = [
  [0.0, 0.5, -0.35, -1.8, 0.86],
  [0.07, 0.28, -0.16, -0.8, 0.94],
  [0.145, 0.0, 0.0, 0.0, 1.0],
  [0.24, -0.2, 0.1, 0.18, 1.03],
  [0.34, 0.13, -0.06, 0.02, 1.0],
  [0.46, 0.0, 0.0, 0.0, 1.0],
  [1.0, 0.0, 0.0, 0.0, 1.0],
];

export const POM_COMPACT = [
  [0.0, 0.12, -0.22, -1.1, 0.9],
  [0.07, 0.08, -0.1, -0.5, 0.95],
  [0.145, 0.0, 0.0, 0.0, 1.0],
  [0.24, -0.08, 0.06, 0.08, 1.02],
  [0.34, 0.05, -0.04, 0.0, 1.0],
  [0.46, 0.0, 0.0, 0.0, 1.0],
  [1.0, 0.0, 0.0, 0.0, 1.0],
];

/** Smoothly interpolate the pomegranate transform keys [p, x, y, z, scale]. */
export function sampleOffset(keys, p) {
  const n = keys.length;
  if (n === 0) return [0, 0, 0, 1];
  if (p <= keys[0][0]) return keys[0].slice(1);
  if (p >= keys[n - 1][0]) return keys[n - 1].slice(1);

  let i = 0;
  while (i < n - 2 && p > keys[i + 1][0]) i += 1;
  const a = keys[i];
  const b = keys[i + 1];
  const span = b[0] - a[0] || 1;
  const t = Math.min(1, Math.max(0, (p - a[0]) / span));
  const s = t * t * (3 - 2 * t);
  return [
    a[1] + (b[1] - a[1]) * s,
    a[2] + (b[2] - a[2]) * s,
    a[3] + (b[3] - a[3]) * s,
    a[4] + (b[4] - a[4]) * s,
  ];
}
