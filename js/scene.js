/**
 * WebGL stage: camera choreography, lights, the particle systems and the book.
 * One render call per animation frame; all motion is a pure function of
 * story progress (so scrolling backward reverses the film exactly).
 */
import * as THREE from '../vendor/three.module.min.js';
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
import { PomegranateNetwork, Starfield, clamp01, smoothstep } from './particles.js';
import { CosmicBook } from './book.js';

const TAU = Math.PI * 2;

export class YaldaScene {
  constructor(canvas, config, quality) {
    this.canvas = canvas;
    this.config = config;
    this.quality = quality;
    this.disposed = false;
    this.width = 1;
    this.height = 1;
    this.compact = false;
    this.pixelRatio = 1;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: Boolean(quality.antialias),
      alpha: true,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 280);
    this.camera.position.set(0, 0, 13);

    // Soft midnight ambience for the book; the particles carry their own light.
    this.hemi = new THREE.HemisphereLight(0xaebcff, 0x2a0a14, 0.82);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xffe0bd, 1.45);
    this.keyLight.position.set(3.6, 4.4, 7.5);
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0xff6f8b, 0.55);
    this.rimLight.position.set(-5, -1.5, -3.5);
    this.scene.add(this.rimLight);

    this.stars = new Starfield(THREE, quality);
    this.network = new PomegranateNetwork(THREE, quality);
    this.book = new CosmicBook(THREE, quality);

    this.scene.add(this.stars.group);
    this.scene.add(this.network.group);
    this.scene.add(this.book.group);

    this.pointer = { x: 0, y: 0, tx: 0, ty: 0 };
    this.reading = 0;
    this.readingTarget = 0;
    this.fortune = null;
    this._lastTime = 0;
    this._bindPointer();
    this.setViewport(window.innerWidth, window.innerHeight);
  }

  /** Show a fortune directly on the book page and bring the book forward. */
  setFortune(fortune) {
    this.fortune = fortune || null;
    this.readingTarget = fortune ? 1 : 0;
    this.book.setFortune(fortune || null);
  }

  clearFortune() {
    this.fortune = null;
    this.readingTarget = 0;
    this.book.setFortune(null);
  }

  /** Scroll the internal reading area of one fortune page. delta is in CSS pixels. */
  scrollFortune(deltaCss, side) {
    if (!this.fortune) return false;
    const factor = Math.max(0.05, this.book.cssPerCanvas || 0.4);
    return this.book.scrollFortune(deltaCss / factor, side);
  }

  _bindPointer() {
    if (this.quality.coarse || this.quality.reducedMotion) return;

    this._onPointerMove = (event) => {
      if (event.pointerType === 'touch') return;
      const nx = (event.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      const ny = (event.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
      this.pointer.tx = Math.max(-1, Math.min(1, nx));
      this.pointer.ty = Math.max(-1, Math.min(1, -ny));
    };
    this._onPointerLeave = () => {
      this.pointer.tx = 0;
      this.pointer.ty = 0;
    };

    window.addEventListener('pointermove', this._onPointerMove, { passive: true });
    document.addEventListener('mouseleave', this._onPointerLeave, { passive: true });
    window.addEventListener('blur', this._onPointerLeave, { passive: true });
  }

  /** Called on boot, resize and orientation change. */
  setViewport(width, height) {
    if (this.disposed) return;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.compact = isCompactLayout(this.width, this.height);
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, this.quality.dprMax);

    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height, false);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();

    this.stars.setPixelRatio(this.pixelRatio);
    this.network.setPixelRatio(this.pixelRatio);
    this.book.setPixelRatio(this.pixelRatio);
    this.book.compact = this.compact;

    // The open book sits on the right-hand stage: give it a little more
    // presence on wide screens, and extra size on short landscape phones.
    const aspect = this.width / this.height;
    this.book.displayScale = this.compact ? 1 : aspect > 2.0 ? 1.42 : aspect >= 1.5 ? 1.14 : 1;
  }

  /**
   * @param {number} time elapsed seconds (raw clock; reduced motion handled inside)
   * @param {number} progress smoothed story progress, 0..1
   */
  render(time, progress) {
    if (this.disposed) return;
    const p = clamp01(progress);
    const slow = this.quality.reducedMotion ? 0.25 : 1;

    // Smooth the book reading zoom regardless of frame rate.
    const dt = Math.min(0.05, Math.max(0, time - this._lastTime));
    this._lastTime = time;
    const readFollow = 1 - Math.exp(-dt * 5.5);
    this.reading += (this.readingTarget - this.reading) * readFollow;
    const reading = this.reading;

    // --- World systems
    this.stars.update(time, p);

    // Scroll-linked placement for the first pomegranate (appearance preserved).
    const offset = sampleOffset(this.compact ? POM_COMPACT : POM_WIDE, p);
    this.network.group.position.set(offset[0], offset[1], offset[2]);
    this.network.group.scale.setScalar(offset[3]);
    this.network.update(p, time, { compact: this.compact });

    // --- Camera choreography
    const zBase = sampleKeys(this.compact ? Z_COMPACT : Z_WIDE, p);
    // Bring the camera a little closer while the book is in reading view.
    const z = zBase * (1 - (this.compact ? 0.1 : 0.24) * reading);
    const aspect = Math.max(this.camera.aspect, 0.3);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5));

    // Framing for the open book in reading view. On compact (portrait) screens
    // the whole spread — both pages and outer edges — is fitted to the
    // viewport width, so it is centred instead of zooming into one page.
    const visibleWidth = 2 * z * tanHalfFov * aspect;
    const fitScale = (visibleWidth * 0.9) / (2 * this.book.W);
    const pixelsPerWorld = this.height / Math.max(0.001, 2 * z * tanHalfFov);
    this.book.update(p, time, { reading, compact: this.compact, fitScale, pixelsPerWorld });

    // --- Pointer smoothing (frame-rate independent enough for gentle parallax)
    const follow = 1 - Math.pow(0.0015, 1 / 60);
    this.pointer.x += (this.pointer.tx - this.pointer.x) * follow;
    this.pointer.y += (this.pointer.ty - this.pointer.y) * follow;

    // The action always lives at the world origin. Composition comes from
    // where the camera looks: to place the object right/up on screen, the
    // camera looks to the left/below it. Camera translation (orbit + pointer)
    // then adds gentle parallax without changing that framing.
    const calm = 1 - 0.8 * reading;
    const orbitX =
      (Math.sin(p * TAU * 1.25 + 0.4) * (this.compact ? 0.12 : 0.36) * slow + this.pointer.x * 0.42) * calm;
    const orbitY =
      (Math.sin(p * TAU * 1.05 + 1.1) * (this.compact ? 0.05 : 0.2) * slow + this.pointer.y * 0.24) * calm;

    let lookX;
    let lookY;

    if (this.compact) {
      // Keep the action in the upper-middle of the screen; copy lives below it.
      // While reading, centre the book on screen instead.
      lookX = 0;
      lookY = -zBase * tanHalfFov * 0.33 * (1 - 0.9 * reading);
    } else {
      // Keep the action in the right-hand stage; copy sits in the left column.
      // While reading, move the look target to centre the book.
      lookX = -zBase * tanHalfFov * aspect * wideShiftFraction(aspect) * (1 - 0.94 * reading);
      lookY = 0;
    }

    // Scene 3 "fly-through": a gentle lateral sweep while passing the particles
    const travel = smoothstep(0.4, 0.46, p) * (1 - smoothstep(0.5, 0.57, p));
    lookX -= (this.compact ? 0.11 : 0.35) * travel * slow;
    lookY -= 0.06 * travel * slow;

    const zBob = Math.sin(time * 0.23) * 0.06 * slow;
    this.camera.position.set(orbitX, orbitY + (this.compact ? 0 : 0.03), z + zBob);
    this.camera.lookAt(lookX, lookY, 0);
    this.camera.updateMatrixWorld();

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;

    if (this._onPointerMove) window.removeEventListener('pointermove', this._onPointerMove);
    if (this._onPointerLeave) {
      document.removeEventListener('mouseleave', this._onPointerLeave);
      window.removeEventListener('blur', this._onPointerLeave);
    }

    this.book.dispose();
    this.scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
    this.renderer.dispose();
  }
}
