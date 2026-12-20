/**
 * Particle systems for «از دانه‌ای تا ستاره‌ای».
 *
 * Everything here is procedural: no models, textures or images are loaded.
 *  - PomegranateNetwork: ruby node network + crown + interior seeds + constellation
 *  - Starfield: distant stars and faint cosmic dust
 *
 * Custom shaders work with display-space (sRGB) colour values so glow colours
 * stay predictable without post-processing.
 */
export const clamp01 = (value) => Math.min(1, Math.max(0, value));
export const lerp = (a, b, t) => a + (b - a) * t;

export function smoothstep(edge0, edge1, value) {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0, edge1, value) {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Deterministic PRNG so the pomegranate is identical on every visit. */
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

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = 2.399963229728653;

/* -------------------------------------------------------------------------- */
/* Shaders                                                                    */
/* -------------------------------------------------------------------------- */

const GLOW_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uSize;
  uniform float uTwinkle;
  uniform float uAttenuation;
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aPhase;
  varying vec3 vColor;
  varying float vPulse;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float pulse = 0.82 + 0.18 * sin(uTime * 1.55 + aPhase);
    float attenuation = mix(1.0, 9.0 / max(1.0, -mvPosition.z), uAttenuation);
    gl_PointSize = clamp(
      aSize * uSize * uPixelRatio * pulse * attenuation * (0.9 + 0.1 * uTwinkle),
      1.0,
      92.0 * uPixelRatio
    );
    vColor = aColor;
    vPulse = 0.86 + 0.14 * sin(uTime * 1.1 + aPhase * 1.7);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const GLOW_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vPulse;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;
    float d = sqrt(d2);
    float core = smoothstep(0.36, 0.02, d);
    float halo = pow(max(0.0, 1.0 - d), 2.5);
    float alpha = (core * 0.9 + halo * 0.5) * uOpacity * vPulse;
    vec3 color = vColor * (0.74 + core * 0.68);
    gl_FragColor = vec4(color, alpha);
  }
`;

const STAR_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor;
  varying float vPulse;

  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;
    float d = sqrt(d2);
    float core = smoothstep(0.56, 0.02, d);
    float halo = pow(max(0.0, 1.0 - d), 2.1);
    float alpha = (core * 0.86 + halo * 0.34) * uOpacity * vPulse;
    vec3 color = vColor * (0.8 + core * 0.5);
    gl_FragColor = vec4(color, alpha);
  }
`;

function createGlowMaterial(THREE, { opacity = 1, size = 1, twinkle = 1, attenuation = 1 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uSize: { value: size },
      uTwinkle: { value: twinkle },
      uOpacity: { value: opacity },
      uAttenuation: { value: attenuation },
    },
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

function createStarMaterial(THREE, { opacity = 1, size = 1, twinkle = 1 } = {}) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uPixelRatio: { value: 1 },
      uSize: { value: size },
      uTwinkle: { value: twinkle },
      uOpacity: { value: opacity },
      uAttenuation: { value: 0 },
    },
    vertexShader: GLOW_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

/** Display-space colour helpers for the raw shaders (see file header). */
function displayColor(THREE, hex) {
  return new THREE.Color(hex).convertLinearToSRGB();
}
function displayHsl(THREE, h, s, l) {
  return new THREE.Color().setHSL(h, s, l, THREE.SRGBColorSpace).convertLinearToSRGB();
}

const STAR_PALETTE = ['#fff3dd', '#ffd28d', '#a9c6ff', '#ffe7c5', '#ffb7a0', '#ead9ff'];

/** Base constellation in desktop units: a pomegranate silhouette with crown and inner seeds. */
export const CONSTELLATION_POINTS = [
  // 0–4: crown
  [-0.52, 2.38, 0.15],
  [-0.26, 2.82, 0.42],
  [0.02, 2.5, 0.1],
  [0.3, 2.86, 0.36],
  [0.54, 2.38, 0.12],
  // 5–16: body outline, clockwise
  [-0.72, 2.02, 0.05],
  [-1.56, 1.36, 0.28],
  [-2.12, 0.38, 0.15],
  [-2.06, -0.74, 0.36],
  [-1.42, -1.76, 0.15],
  [-0.5, -2.28, 0.3],
  [0.5, -2.28, 0.18],
  [1.42, -1.76, 0.32],
  [2.06, -0.74, 0.12],
  [2.12, 0.38, 0.28],
  [1.56, 1.36, 0.1],
  [0.72, 2.02, 0.24],
  // 17–21: inner seeds
  [-0.55, 0.32, 0.52],
  [0.58, -0.05, 0.44],
  [0.02, -0.98, 0.48],
  [-0.92, -0.78, 0.2],
  [0.94, 0.78, 0.26],
];

export const CONSTELLATION_EDGES = [
  // crown zig-zag
  [0, 1], [1, 2], [2, 3], [3, 4],
  // crown to shoulders
  [0, 5], [4, 16],
  // body loop
  [5, 6], [6, 7], [7, 8], [8, 9], [9, 10], [10, 11],
  [11, 12], [12, 13], [13, 14], [14, 15], [15, 16], [16, 5],
  // inner seeds
  [17, 18], [18, 19], [19, 20], [17, 20], [18, 21],
  // spokes
  [17, 6], [18, 15], [20, 8], [19, 10], [21, 14],
];

/* -------------------------------------------------------------------------- */
/* Pomegranate network                                                        */
/* -------------------------------------------------------------------------- */

export class PomegranateNetwork {
  constructor(THREE, quality) {
    this.THREE = THREE;
    this.quality = quality;
    this.rng = mulberry32(0x1405c0de);
    this.reducedMotion = quality.reducedMotion;

    this.group = new THREE.Group();
    this.bodyGroup = new THREE.Group();
    this.group.add(this.bodyGroup);

    this._buildBodyNodes();
    this._buildBodyMeshes();
    this._buildAura();
    this._buildSeeds();
  }

  /** Soft crimson halo that gives the particle fruit volume and warmth. */
  _buildAura() {
    const { THREE } = this;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    gradient.addColorStop(0, 'rgba(255,255,255,0.88)');
    gradient.addColorStop(0.2, 'rgba(255,255,255,0.48)');
    gradient.addColorStop(0.48, 'rgba(255,255,255,0.16)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);

    this.auraTexture = new THREE.CanvasTexture(canvas);
    this.auraTexture.colorSpace = THREE.SRGBColorSpace;
    this.auraMaterial = new THREE.SpriteMaterial({
      map: this.auraTexture,
      color: 0xff2650,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.aura = new THREE.Sprite(this.auraMaterial);
    this.aura.position.set(0, -0.12, -0.65);
    this.aura.scale.setScalar(5.2);
    this.aura.renderOrder = 0;
    this.group.add(this.aura);
  }

  _buildBodyNodes() {
    const { THREE, quality, rng } = this;
    const bodyCount = quality.bodyNodes;
    const crownCount = 6 * 4; // 3 rings + 6 pointed sepals
    const count = bodyCount + crownCount;

    this.bodyCount = bodyCount;
    this.crownStart = bodyCount;
    this.nodeCount = count;

    this.bodyBase = new Float32Array(count * 3);
    this.bodyDir = new Float32Array(count * 3);
    this.bodyAssemble = new Float32Array(count * 3);
    this.bodyScatterDir = new Float32Array(count * 3);
    this.bodyScatterDist = new Float32Array(count);
    this.bodyCrown = new Uint8Array(count);

    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    const BODY_Y = -0.14;
    const color = new THREE.Color();

    // Organic pomegranate body sampled with a Fibonacci sphere and warped by
    // a custom silhouette: rounded shoulders, fuller upper half, slightly
    // irregular lobes, softly flattened base.
    for (let i = 0; i < bodyCount; i += 1) {
      const y = 1 - (2 * (i + 0.5)) / bodyCount;
      const ring = Math.sqrt(Math.max(0, 1 - y * y));
      const phi = i * GOLDEN_ANGLE + 0.35;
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

      this.bodyBase[i * 3] = bx;
      this.bodyBase[i * 3 + 1] = by;
      this.bodyBase[i * 3 + 2] = bz;

      // Outward direction used for opening and dissolving
      const len = Math.hypot(bx, by - BODY_Y, bz) || 1;
      this.bodyDir[i * 3] = bx / len;
      this.bodyDir[i * 3 + 1] = (by - BODY_Y) / len;
      this.bodyDir[i * 3 + 2] = bz / len;

      // Each node starts in a small crimson cloud in the middle
      const a = rng() * TAU;
      const u = rng() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const rr = 0.12 + Math.pow(rng(), 0.7) * 0.58;
      this.bodyAssemble[i * 3] = Math.cos(a) * s * rr;
      this.bodyAssemble[i * 3 + 1] = BODY_Y + u * rr * 0.8;
      this.bodyAssemble[i * 3 + 2] = Math.sin(a) * s * rr;

      const sa = rng() * TAU;
      const su = rng() * 2 - 1;
      const ss = Math.sqrt(Math.max(0, 1 - su * su));
      this.bodyScatterDir[i * 3] = Math.cos(sa) * ss;
      this.bodyScatterDir[i * 3 + 1] = su;
      this.bodyScatterDir[i * 3 + 2] = Math.sin(sa) * ss;
      this.bodyScatterDist[i] = 0.7 + rng() * 2.0;

      // Ruby / crimson variation with a few brighter nodes
      const bright = rng() > 0.88;
      color.copy(
        displayHsl(
          THREE,
          0.955 + rng() * 0.032,
          0.72 + rng() * 0.22,
          bright ? 0.64 + rng() * 0.06 : 0.38 + rng() * 0.17
        )
      );
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      sizes[i] = 3.25 + rng() * 2.15 + (bright ? 1.15 : 0);
      phases[i] = rng() * TAU;
    }

    // Crown-like calyx: a ring attached to the shoulder, a narrow neck, a
    // flared rim and six pointed sepals. This is what makes the silhouette
    // read unmistakably as a pomegranate.
    const ringY = [1.35, 1.54, 1.73];
    const ringR = [0.36, 0.25, 0.31];
    const tipY = 1.93;
    const tipR = 0.43;

    const setCrownNode = (index, x, y, z, sizeBase, lightness) => {
      this.bodyBase[index * 3] = x;
      this.bodyBase[index * 3 + 1] = y + BODY_Y;
      this.bodyBase[index * 3 + 2] = z;
      this.bodyCrown[index] = 1;

      const len = Math.hypot(x, y, z) || 1;
      this.bodyDir[index * 3] = x / len;
      this.bodyDir[index * 3 + 1] = y / len;
      this.bodyDir[index * 3 + 2] = z / len;

      const a = rng() * TAU;
      const u = rng() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const rr = 0.06 + rng() * 0.28;
      this.bodyAssemble[index * 3] = Math.cos(a) * s * rr;
      this.bodyAssemble[index * 3 + 1] = BODY_Y + 1.15 + u * rr;
      this.bodyAssemble[index * 3 + 2] = Math.sin(a) * s * rr;

      const sa = rng() * TAU;
      const su = rng() * 2 - 1;
      const ss = Math.sqrt(Math.max(0, 1 - su * su));
      this.bodyScatterDir[index * 3] = Math.cos(sa) * ss;
      this.bodyScatterDir[index * 3 + 1] = su * 0.6 + 0.35;
      this.bodyScatterDir[index * 3 + 2] = Math.sin(sa) * ss;
      this.bodyScatterDist[index] = 0.85 + rng() * 1.65;

      color.copy(displayHsl(THREE, 0.962 + rng() * 0.022, 0.82 + rng() * 0.1, lightness));
      colors[index * 3] = color.r;
      colors[index * 3 + 1] = color.g;
      colors[index * 3 + 2] = color.b;
      sizes[index] = sizeBase + rng() * 1.1;
      phases[index] = rng() * TAU;
    };

    for (let ring = 0; ring < 3; ring += 1) {
      for (let k = 0; k < 6; k += 1) {
        const angle = (k / 6) * TAU + ring * (Math.PI / 6) + 0.2;
        const idx = this.crownStart + ring * 6 + k;
        const wobble = 1 + 0.05 * Math.sin(k * 2.4 + ring);
        setCrownNode(
          idx,
          Math.cos(angle) * ringR[ring] * wobble,
          ringY[ring] + 0.015 * Math.sin(k * 1.7 + ring),
          Math.sin(angle) * ringR[ring] * wobble,
          4.15 + ring * 0.2,
          0.54 + ring * 0.035 + rng() * 0.05
        );
      }
    }

    for (let k = 0; k < 6; k += 1) {
      const angle = (k / 6) * TAU + 0.2;
      const idx = this.crownStart + 18 + k;
      const r = tipR + 0.025 * Math.sin(k * 2.1);
      const y = tipY + (k % 2 === 0 ? 0.055 : -0.025);
      setCrownNode(idx, Math.cos(angle) * r, y, Math.sin(angle) * r, 4.35, 0.61 + rng() * 0.05);
    }

    // Spatial proximity graph for the body, and explicit structural links for the crown.
    const edges = [];
    const seen = new Set();
    const maxDist2 = 0.6 * 0.6;

    for (let i = 0; i < bodyCount; i += 1) {
      const ix = this.bodyBase[i * 3];
      const iy = this.bodyBase[i * 3 + 1];
      const iz = this.bodyBase[i * 3 + 2];
      const nearest = [];

      for (let j = 0; j < bodyCount; j += 1) {
        if (j === i) continue;
        const dx = ix - this.bodyBase[j * 3];
        const dy = iy - this.bodyBase[j * 3 + 1];
        const dz = iz - this.bodyBase[j * 3 + 2];
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > 0.11 * 0.11 && d2 < maxDist2) nearest.push([d2, j]);
      }

      nearest.sort((a, b) => a[0] - b[0]);
      const take = Math.min(2, nearest.length);
      for (let n = 0; n < take; n += 1) {
        const j = nearest[n][1];
        const key = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push([i, j]);
      }
    }

    const C = this.crownStart;
    for (let k = 0; k < 6; k += 1) {
      const next = (k + 1) % 6;
      // ring links
      edges.push([C + k, C + next]);
      edges.push([C + 6 + k, C + 6 + next]);
      edges.push([C + 12 + k, C + 12 + next]);
      // vertical links from shoulder to neck, neck to rim, rim to sepal tips
      edges.push([C + k, C + 6 + k]);
      edges.push([C + 6 + k, C + 12 + k]);
      edges.push([C + 12 + k, C + 18 + k]);
    }

    this.edges = edges;
    this.nodeColors = colors;
    this.nodeSizes = sizes;
    this.nodePhases = phases;
  }

  _buildBodyMeshes() {
    const { THREE, nodeCount, nodeColors, nodeSizes, nodePhases, rng } = this;

    const positions = new Float32Array(nodeCount * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(nodeColors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(nodeSizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(nodePhases, 1));

    this.nodePositions = positions;
    this.bodyMaterial = createGlowMaterial(THREE, {
      opacity: 0,
      size: 1,
      twinkle: this.reducedMotion ? 0.22 : 1,
      attenuation: 1,
    });
    this.bodyPoints = new THREE.Points(geometry, this.bodyMaterial);
    this.bodyPoints.frustumCulled = false;
    this.bodyPoints.renderOrder = 2;
    this.bodyGroup.add(this.bodyPoints);

    // Lines duplicate the node positions of each edge
    const linePositions = new Float32Array(this.edges.length * 2 * 3);
    const lineColors = new Float32Array(this.edges.length * 2 * 3);
    for (let e = 0; e < this.edges.length; e += 1) {
      const [a, b] = this.edges[e];
      for (let end = 0; end < 2; end += 1) {
        const node = end === 0 ? a : b;
        const offset = (e * 2 + end) * 3;
        const shade = 0.62 + rng() * 0.22;
        lineColors[offset] = nodeColors[node * 3] * shade;
        lineColors[offset + 1] = nodeColors[node * 3 + 1] * shade;
        lineColors[offset + 2] = nodeColors[node * 3 + 2] * shade;
      }
    }

    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(linePositions, 3).setUsage(THREE.DynamicDrawUsage));
    lineGeometry.setAttribute('color', new THREE.BufferAttribute(lineColors, 3));

    this.linePositions = linePositions;
    this.lineMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.bodyLines = new THREE.LineSegments(lineGeometry, this.lineMaterial);
    this.bodyLines.frustumCulled = false;
    this.bodyLines.renderOrder = 1;
    this.bodyGroup.add(this.bodyLines);
  }

  _buildSeeds() {
    const { THREE, quality, rng } = this;
    const count = quality.seedCount;
    const orbitCount = Math.min(quality.orbitCount, count - 4);
    const constellationCount = Math.min(quality.constellationCount, CONSTELLATION_POINTS.length, orbitCount);

    this.seedCount = count;
    this.orbitCount = orbitCount;
    this.constellationCount = constellationCount;

    this.seedInterior = new Float32Array(count * 3);
    this.seedOrbit = new Float32Array(count * 4); // radius, angle, y, speed
    this.seedBaseColor = new Float32Array(count * 3);
    this.seedColor = new Float32Array(count * 3);
    this.seedCurrentPos = new Float32Array(count * 3);
    this.seedSize = new Float32Array(count);
    this.seedPhase = new Float32Array(count);
    this.seedStarBase = new Float32Array(count * 3);
    this.seedStarColor = new Float32Array(count * 3);
    this.seedStarSize = new Float32Array(count);
    this.seedStarDrift = new Float32Array(count * 3);
    this.seedIsConstellation = new Uint8Array(count);

    const baseColor = new THREE.Color();
    const palette = STAR_PALETTE.map((hex) => displayColor(THREE, hex));

    // Rotate the constellation slightly in-plane so it feels drawn in the sky
    const tilt = -0.13;
    const cosT = Math.cos(tilt);
    const sinT = Math.sin(tilt);

    for (let i = 0; i < count; i += 1) {
      // Interior starting point inside the (slightly flattened) fruit volume
      const a = rng() * TAU;
      const u = rng() * 2 - 1;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const rr = 0.25 + Math.pow(rng(), 0.55) * 0.78;
      this.seedInterior[i * 3] = Math.cos(a) * s * rr * 1.32;
      this.seedInterior[i * 3 + 1] = -0.14 + u * rr * 1.2;
      this.seedInterior[i * 3 + 2] = Math.sin(a) * s * rr * 1.32;

      // Seed colour: hot ruby, some warming toward coral / pale gold
      const warm = rng();
      const hue = warm > 0.86 ? 0.035 + rng() * 0.025 : 0.968 + rng() * 0.02;
      baseColor.copy(displayHsl(THREE, hue, 0.86 + rng() * 0.1, warm > 0.86 ? 0.66 : 0.55 + rng() * 0.1));
      this.seedBaseColor[i * 3] = baseColor.r;
      this.seedBaseColor[i * 3 + 1] = baseColor.g;
      this.seedBaseColor[i * 3 + 2] = baseColor.b;
      this.seedSize[i] = 8.2 + rng() * 2.6;
      this.seedPhase[i] = rng() * TAU;

      if (i < orbitCount) {
        // Orbit targets: a loose halo around the fruit
        const dirA = (i / orbitCount) * TAU + rng() * 0.44;
        const radius = 2.35 + rng() * 1.25;
        this.seedOrbit[i * 4] = radius;
        this.seedOrbit[i * 4 + 1] = dirA;
        this.seedOrbit[i * 4 + 2] = -1.25 + rng() * 2.5;
        this.seedOrbit[i * 4 + 3] = (0.16 + rng() * 0.2) * (rng() > 0.5 ? 1 : -1);
      }

      // Star targets — in desktop-scale base coordinates with the sky plane at z ≈ -6
      let sx;
      let sy;
      let sz;
      let drift;
      let starSize;

      if (i < constellationCount) {
        const p = CONSTELLATION_POINTS[i];
        const rx = p[0] * cosT - p[1] * sinT;
        const ry = p[0] * sinT + p[1] * cosT;
        sx = rx + (rng() - 0.5) * 0.045;
        sy = ry + 0.18 + (rng() - 0.5) * 0.045;
        sz = -6 + p[2] + (rng() - 0.5) * 0.12;
        drift = 0.06 + rng() * 0.1;

        let colorIndex;
        if (i < 5) colorIndex = i % 3 === 1 ? 0 : 1; // gold crown
        else if (i < 17) colorIndex = [0, 2, 0, 3, 1, 2, 0, 3, 0, 2, 1, 0][i - 5];
        else colorIndex = i % 2 === 0 ? 0 : 3;
        const starColor = palette[colorIndex];
        this.seedStarColor[i * 3] = starColor.r;
        this.seedStarColor[i * 3 + 1] = starColor.g;
        this.seedStarColor[i * 3 + 2] = starColor.b;
        starSize = 13.5 + rng() * 6.4 + (i < 5 ? 1.2 : 0);
        this.seedIsConstellation[i] = 1;
      } else if (i < orbitCount) {
        // Loose stars drifting near the constellation
        sx = (rng() * 2 - 1) * 6.2;
        sy = (rng() * 2 - 1) * 3.9 + 0.5;
        sz = -9.5 + rng() * 6.2;
        drift = 0.45 + rng() * 0.55;
        const starColor = palette[Math.floor(rng() * palette.length)];
        this.seedStarColor[i * 3] = starColor.r;
        this.seedStarColor[i * 3 + 1] = starColor.g;
        this.seedStarColor[i * 3 + 2] = starColor.b;
        starSize = 10.2 + rng() * 5.0;
      } else {
        // Seeds that stay inside become the deep background of the new sky
        sx = (rng() * 2 - 1) * 10.5;
        sy = (rng() * 2 - 1) * 6.1 + 0.4;
        sz = -14.5 + rng() * 11.2;
        drift = 0.65 + rng() * 0.75;
        const starColor = palette[Math.floor(rng() * palette.length)];
        this.seedStarColor[i * 3] = starColor.r;
        this.seedStarColor[i * 3 + 1] = starColor.g;
        this.seedStarColor[i * 3 + 2] = starColor.b;
        starSize = 7.8 + rng() * 4.8;
      }

      this.seedStarBase[i * 3] = sx;
      this.seedStarBase[i * 3 + 1] = sy;
      this.seedStarBase[i * 3 + 2] = sz;
      this.seedStarSize[i] = starSize;

      // Drift direction for the final "stars spread" moment
      const da = rng() * TAU;
      const du = rng() * 2 - 1;
      const ds = Math.sqrt(Math.max(0, 1 - du * du));
      this.seedStarDrift[i * 3] = Math.cos(da) * ds * drift;
      this.seedStarDrift[i * 3 + 1] = (du * 0.7 + 0.25) * drift;
      this.seedStarDrift[i * 3 + 2] = Math.sin(da) * ds * drift * 0.4;
    }

    // Points geometry for seeds / stars
    const geometry = new THREE.BufferGeometry();
    this.seedPositionAttr = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.seedColorAttr = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.seedSizeAttr = new THREE.BufferAttribute(new Float32Array(count), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.seedPositionAttr);
    geometry.setAttribute('aColor', this.seedColorAttr);
    geometry.setAttribute('aSize', this.seedSizeAttr);
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(this.seedPhase, 1));

    this.seedMaterial = createGlowMaterial(THREE, {
      opacity: 0,
      size: 1,
      twinkle: this.reducedMotion ? 0.3 : 1,
      attenuation: 1,
    });
    this.seedPoints = new THREE.Points(geometry, this.seedMaterial);
    this.seedPoints.frustumCulled = false;
    this.seedPoints.renderOrder = 3;
    this.group.add(this.seedPoints);

    // Constellation lines follow the first N seed stars
    this.constellationEdges = CONSTELLATION_EDGES;
    const linePositions = new Float32Array(CONSTELLATION_EDGES.length * 2 * 3);
    const lineColors = new Float32Array(CONSTELLATION_EDGES.length * 2 * 3);
    for (let e = 0; e < CONSTELLATION_EDGES.length; e += 1) {
      const [a, b] = CONSTELLATION_EDGES[e];
      for (let end = 0; end < 2; end += 1) {
        const node = end === 0 ? a : b;
        const offset = (e * 2 + end) * 3;
        const dim = end === 0 ? 0.8 : 0.62;
        lineColors[offset] = this.seedStarColor[node * 3] * dim;
        lineColors[offset + 1] = this.seedStarColor[node * 3 + 1] * dim;
        lineColors[offset + 2] = this.seedStarColor[node * 3 + 2] * dim;
      }
    }
    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute('position', new THREE.BufferAttribute(linePositions, 3).setUsage(THREE.DynamicDrawUsage));
    lineGeometry.setAttribute('color', new THREE.BufferAttribute(lineColors, 3));

    this.constellationPositions = linePositions;
    this.constellationMaterial = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    this.constellationLines = new THREE.LineSegments(lineGeometry, this.constellationMaterial);
    this.constellationLines.frustumCulled = false;
    this.constellationLines.renderOrder = 1;
    this.group.add(this.constellationLines);
  }

  /** Map a desktop-scale star target into the current layout. */
  _target(i, compact) {
    const f = compact ? 0.66 : 1.12;
    const zCenter = compact ? -4.3 : -6;
    const bx = this.seedStarBase[i * 3];
    const by = this.seedStarBase[i * 3 + 1];
    const bz = this.seedStarBase[i * 3 + 2];
    return [bx * f, by * f, zCenter + (bz + 6) * f];
  }

  setPixelRatio(pixelRatio) {
    this.bodyMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.seedMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }

  /**
   * @param {number} p پیشرفت ۰ تا ۱
   * @param {number} time زمان بر حسب ثانیه
   * @param {{compact:boolean}} layout
   */
  update(p, time, layout) {
    const compact = Boolean(layout && layout.compact);
    const { bodyCount, crownStart, nodeCount, bodyBase, bodyDir, bodyAssemble, bodyScatterDir, bodyScatterDist, bodyCrown, nodePositions } = this;
    const reduced = this.reducedMotion;
    const slowTime = time * (reduced ? 0.25 : 1);

    const assemble = smoothstep(0.008, 0.125, p);
    const open = smoothstep(0.205, 0.35, p);
    const dissolve = smoothstep(0.385, 0.535, p);

    this.bodyGroup.rotation.y = 0.26 + p * 0.95 + slowTime * 0.038;
    this.bodyGroup.rotation.x = 0.035 * Math.sin(p * 5.2 + slowTime * 0.1);
    this.bodyGroup.rotation.z = 0.025 * Math.sin(p * 3.4 + 0.8);

    // --- Body/crown morph: cloud → pomegranate → opened network → dissolving dust
    for (let i = 0; i < nodeCount; i += 1) {
      const i3 = i * 3;
      const dx = bodyScatterDir[i3];
      const dy = bodyScatterDir[i3 + 1];
      const dz = bodyScatterDir[i3 + 2];
      const dist = bodyScatterDist[i];
      const isCrown = bodyCrown[i] === 1;

      let tx = bodyBase[i3] + dx * 0.3 * open + dx * dist * dissolve;
      let ty = bodyBase[i3 + 1] + dy * 0.24 * open + (isCrown ? 0.06 * open : 0) + dy * dist * dissolve;
      let tz = bodyBase[i3 + 2] + dz * 0.3 * open + dz * dist * dissolve;

      tx = bodyAssemble[i3] + (tx - bodyAssemble[i3]) * assemble;
      ty = bodyAssemble[i3 + 1] + (ty - bodyAssemble[i3 + 1]) * assemble;
      tz = bodyAssemble[i3 + 2] + (tz - bodyAssemble[i3 + 2]) * assemble;

      nodePositions[i3] = tx;
      nodePositions[i3 + 1] = ty;
      nodePositions[i3 + 2] = tz;
    }

    // Line endpoints copy the morphed positions
    const linePositions = this.linePositions;
    for (let e = 0; e < this.edges.length; e += 1) {
      const [a, b] = this.edges[e];
      const a3 = a * 3;
      const b3 = b * 3;
      const o = e * 6;
      linePositions[o] = nodePositions[a3];
      linePositions[o + 1] = nodePositions[a3 + 1];
      linePositions[o + 2] = nodePositions[a3 + 2];
      linePositions[o + 3] = nodePositions[b3];
      linePositions[o + 4] = nodePositions[b3 + 1];
      linePositions[o + 5] = nodePositions[b3 + 2];
    }

    const bodyPoints = this.bodyPoints.geometry;
    bodyPoints.attributes.position.needsUpdate = true;
    this.bodyLines.geometry.attributes.position.needsUpdate = true;

    const fadeIn = smoothstep(0.005, 0.095, p);
    const bodyFade = 1 - smoothstep(0.08, 0.78, dissolve);
    const lineFade = 1 - smoothstep(0.0, 0.36, dissolve);
    const bodyOpacity = 0.95 * fadeIn * bodyFade * (1 - 0.12 * open);
    const lineOpacity = 0.33 * fadeIn * lineFade * (1 - 0.3 * open + 0.08 * open * open);

    this.bodyMaterial.uniforms.uTime.value = time;
    this.bodyMaterial.uniforms.uOpacity.value = bodyOpacity;
    this.bodyMaterial.uniforms.uSize.value = 1.5;
    this.bodyPoints.visible = bodyOpacity > 0.002;

    this.lineMaterial.opacity = lineOpacity;
    this.bodyLines.visible = lineOpacity > 0.002;

    // Crimson aura behind the network (fades with the fruit, eases with opening)
    const auraFade = fadeIn * (1 - smoothstep(0.18, 0.86, dissolve));
    this.auraMaterial.opacity = 0.58 * auraFade * (1 - 0.14 * open);
    this.aura.scale.setScalar(5.3 + 0.7 * open + 0.9 * dissolve);
    this.aura.position.set(0, -0.12, -0.65);
    this.aura.visible = this.auraMaterial.opacity > 0.002;

    // --- Seeds → orbiting lights → stars
    const { seedCount, orbitCount, constellationCount, seedInterior, seedOrbit, seedBaseColor, seedStarColor, seedSize, seedStarSize, seedStarDrift, seedPhase, seedCurrentPos } = this;
    const posAttr = this.seedPositionAttr.array;
    const colAttr = this.seedColorAttr.array;
    const sizeAttr = this.seedSizeAttr.array;
    const spread = smootherstep(0.845, 1, p);
    const starFadeIn = smoothstep(0.035, 0.125, p);

    for (let i = 0; i < seedCount; i += 1) {
      const i3 = i * 3;
      const phase = seedPhase[i];
      const isOrbit = i < orbitCount;
      let delay;
      let starT;
      let colorT;
      let px;
      let py;
      let pz;

      if (isOrbit) {
        delay = i / Math.max(orbitCount - 1, 1);
        const detach = smootherstep(0.205 + delay * 0.035, 0.345 + delay * 0.03, p);
        starT = smootherstep(0.392 + delay * 0.032, 0.552 + delay * 0.036, p);
        colorT = smootherstep(0.335 + delay * 0.03, 0.535 + delay * 0.036, p);

        const radius = seedOrbit[i * 4];
        const angle = seedOrbit[i * 4 + 1] + slowTime * seedOrbit[i * 4 + 3];
        const orbitY = seedOrbit[i * 4 + 2];
        const breathe = Math.sin(slowTime * 0.34 + phase) * 0.12;

        const ox = Math.cos(angle) * (radius + breathe);
        const oy = orbitY + Math.sin(slowTime * 0.42 + phase * 1.7) * 0.22;
        const oz = Math.sin(angle) * (radius + breathe) * 0.82 + 0.12;

        px = seedInterior[i3] + (ox - seedInterior[i3]) * detach;
        py = seedInterior[i3 + 1] + (oy - seedInterior[i3 + 1]) * detach + Math.sin(detach * Math.PI) * 0.42;
        pz = seedInterior[i3 + 2] + (oz - seedInterior[i3 + 2]) * detach;

        // gentle spiral while leaving the fruit
        const swirl = Math.sin(detach * Math.PI) * 0.22;
        const cs = Math.cos(swirl);
        const sn = Math.sin(swirl);
        const rx = px * cs - pz * sn;
        const rz = px * sn + pz * cs;
        px = rx;
        pz = rz;
      } else {
        const innerN = Math.max(seedCount - orbitCount, 1);
        delay = (i - orbitCount) / Math.max(innerN - 1, 1);
        starT = smootherstep(0.388 + delay * 0.04, 0.54 + delay * 0.04, p);
        colorT = smootherstep(0.355 + delay * 0.04, 0.525 + delay * 0.04, p);

        px = seedInterior[i3];
        py = seedInterior[i3 + 1];
        pz = seedInterior[i3 + 2];

        const swirl = starT * Math.PI;
        px += Math.sin(swirl) * Math.sin(phase + starT * 3.2) * 0.55;
        py += Math.sin(swirl) * 0.4;
        pz -= Math.sin(swirl) * 0.4;
      }

      // Star target in current layout + final expansion
      const target = this._target(i, compact);
      const tx = target[0] + seedStarDrift[i3] * spread * 2.4;
      const ty = target[1] + seedStarDrift[i3 + 1] * spread * 2.4;
      const tz = target[2] + seedStarDrift[i3 + 2] * spread * 2.4;

      if (starT > 0) {
        const eased = starT;
        const arc = Math.sin(eased * Math.PI);
        px += (tx - px) * eased;
        py += (ty - py) * eased + arc * (isOrbit ? 0.22 : 0.35);
        pz += (tz - pz) * eased;
      }

      posAttr[i3] = px;
      posAttr[i3 + 1] = py;
      posAttr[i3 + 2] = pz;
      seedCurrentPos[i3] = px;
      seedCurrentPos[i3 + 1] = py;
      seedCurrentPos[i3 + 2] = pz;

      // Colour: ruby → warm white / pale gold / blue
      const r = seedBaseColor[i3] + (seedStarColor[i3] - seedBaseColor[i3]) * colorT;
      const g = seedBaseColor[i3 + 1] + (seedStarColor[i3 + 1] - seedBaseColor[i3 + 1]) * colorT;
      const b = seedBaseColor[i3 + 2] + (seedStarColor[i3 + 2] - seedBaseColor[i3 + 2]) * colorT;
      colAttr[i3] = r;
      colAttr[i3 + 1] = g;
      colAttr[i3 + 2] = b;

      sizeAttr[i] = seedSize[i] + (seedStarSize[i] - seedSize[i]) * colorT;
    }

    this.seedPositionAttr.needsUpdate = true;
    this.seedColorAttr.needsUpdate = true;
    this.seedSizeAttr.needsUpdate = true;

    this.seedMaterial.uniforms.uTime.value = time;
    this.seedMaterial.uniforms.uOpacity.value = 0.95 * starFadeIn * (0.9 + 0.1 * smoothstep(0.2, 0.3, p));
    this.seedMaterial.uniforms.uSize.value = 1.2;
    this.seedPoints.visible = starFadeIn > 0.002;

    // Constellation lines
    const edgeCount = this.constellationEdges.length;
    for (let e = 0; e < edgeCount; e += 1) {
      const [a, b] = this.constellationEdges[e];
      const o = e * 6;
      const a3 = a * 3;
      const b3 = b * 3;
      this.constellationPositions[o] = seedCurrentPos[a3];
      this.constellationPositions[o + 1] = seedCurrentPos[a3 + 1];
      this.constellationPositions[o + 2] = seedCurrentPos[a3 + 2];
      this.constellationPositions[o + 3] = seedCurrentPos[b3];
      this.constellationPositions[o + 4] = seedCurrentPos[b3 + 1];
      this.constellationPositions[o + 5] = seedCurrentPos[b3 + 2];
    }
    this.constellationLines.geometry.attributes.position.needsUpdate = true;

    const constellationOpacity =
      0.56 * smoothstep(0.544, 0.612, p) * (1 - 0.48 * spread);
    this.constellationMaterial.opacity = constellationOpacity;
    this.constellationLines.visible = constellationOpacity > 0.002;
  }
}

/* -------------------------------------------------------------------------- */
/* Starfield                                                                  */
/* -------------------------------------------------------------------------- */

export class Starfield {
  constructor(THREE, quality) {
    this.THREE = THREE;
    this.quality = quality;
    this.reducedMotion = quality.reducedMotion;
    this.rng = mulberry32(0x57a4f1e1);
    this.timeScale = quality.reducedMotion ? 0.28 : 1;

    this.group = new THREE.Group();

    this._buildStars();
    this._buildDust();
  }

  _buildStars() {
    const { THREE, quality, rng } = this;
    const count = quality.starCount;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    const palette = [
      { color: displayColor(THREE, '#dfe9ff'), weight: 0.36 },
      { color: displayColor(THREE, '#fff2dc'), weight: 0.3 },
      { color: displayColor(THREE, '#ffd29a'), weight: 0.14 },
      { color: displayColor(THREE, '#a9c7ff'), weight: 0.12 },
      { color: displayColor(THREE, '#ffd0c8'), weight: 0.08 },
    ];

    for (let i = 0; i < count; i += 1) {
      // Uniform direction on a large shell around the stage
      const u = rng() * 2 - 1;
      const a = rng() * TAU;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const radius = 52 + rng() * 78;
      positions[i * 3] = Math.cos(a) * s * radius;
      positions[i * 3 + 1] = u * radius * 0.86;
      positions[i * 3 + 2] = Math.sin(a) * s * radius;

      let pick = rng();
      let chosen = palette[0].color;
      for (let p = 0; p < palette.length; p += 1) {
        if (pick < palette[p].weight) {
          chosen = palette[p].color;
          break;
        }
        pick -= palette[p].weight;
      }
      const shade = 0.62 + rng() * 0.38;
      colors[i * 3] = chosen.r * shade;
      colors[i * 3 + 1] = chosen.g * shade;
      colors[i * 3 + 2] = chosen.b * shade;

      const bright = rng() > 0.92;
      sizes[i] = bright ? 3.8 + rng() * 2.5 : 1.25 + Math.pow(rng(), 1.8) * 2.0;
      phases[i] = rng() * TAU;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.starMaterial = createStarMaterial(THREE, {
      opacity: 0,
      size: 1,
      twinkle: this.reducedMotion ? 0.2 : 1,
    });
    this.stars = new THREE.Points(geometry, this.starMaterial);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = -2;
    this.group.add(this.stars);
  }

  _buildDust() {
    const { THREE, quality, rng } = this;
    const count = quality.dustCount;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);
    const dustPalette = ['#6f7fc4', '#9a4f6d', '#b89060', '#7a66ae', '#476a9c'].map((hex) =>
      displayColor(THREE, hex)
    );

    for (let i = 0; i < count; i += 1) {
      const u = rng() * 2 - 1;
      const a = rng() * TAU;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const radius = 10 + rng() * 30;
      positions[i * 3] = Math.cos(a) * s * radius;
      positions[i * 3 + 1] = u * radius * 0.65;
      positions[i * 3 + 2] = Math.sin(a) * s * radius - 6;

      const chosen = dustPalette[Math.floor(rng() * dustPalette.length)];
      colors[i * 3] = chosen.r;
      colors[i * 3 + 1] = chosen.g;
      colors[i * 3 + 2] = chosen.b;

      sizes[i] = 18 + rng() * 46;
      phases[i] = rng() * TAU;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

    this.dustMaterial = createGlowMaterial(THREE, {
      opacity: 0,
      size: 0.72,
      twinkle: this.reducedMotion ? 0.15 : 1,
      attenuation: 0,
    });
    this.dust = new THREE.Points(geometry, this.dustMaterial);
    this.dust.frustumCulled = false;
    this.dust.renderOrder = -1;
    this.group.add(this.dust);
  }

  setPixelRatio(pixelRatio) {
    this.starMaterial.uniforms.uPixelRatio.value = pixelRatio;
    this.dustMaterial.uniforms.uPixelRatio.value = pixelRatio;
  }

  update(time, p) {
    const t = time * this.timeScale;
    this.starMaterial.uniforms.uTime.value = t;
    this.dustMaterial.uniforms.uTime.value = t;

    // Stars are dim at the very beginning, bloom behind the constellation,
    // recede behind the book and breathe again with the dawn.
    const starLevel =
      0.42 +
      0.2 * smoothstep(0.02, 0.2, p) +
      0.34 * smoothstep(0.34, 0.6, p) -
      0.14 * smoothstep(0.62, 0.72, p) +
      0.1 * smoothstep(0.84, 1, p);
    this.starMaterial.uniforms.uOpacity.value = clamp01(starLevel);
    this.starMaterial.uniforms.uSize.value = 1 + 0.12 * smoothstep(0.4, 0.62, p);
    this.stars.rotation.y = t * 0.004 + p * 0.08;
    this.stars.rotation.z = p * 0.025;

    const dustLevel =
      0.5 +
      0.25 * smoothstep(0.15, 0.4, p) +
      0.2 * smoothstep(0.6, 0.72, p) +
      0.12 * smoothstep(0.84, 1, p);
    this.dustMaterial.uniforms.uOpacity.value = clamp01(dustLevel * 0.3);
    this.dust.rotation.y = t * 0.009 + p * 0.16;
    this.dust.rotation.x = 0.06 * Math.sin(p * 2.2);
  }
}
