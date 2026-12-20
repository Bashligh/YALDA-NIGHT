/**
 * Boot + orchestration for «از دانه‌ای تا ستاره‌ای».
 *
 * - picks the best renderer (WebGL first, Canvas 2D fallback)
 * - builds the GSAP ScrollTrigger story and the UI
 * - owns the single requestAnimationFrame loop
 * - wires intro, sound, replay and resize
 */
import { CONFIG, resolveQuality } from './config.js';
import { YaldaScene } from './scene.js';
import { FallbackScene } from './fallback.js';
import { createStory } from './animations.js';
import { YaldaUI } from './ui.js';
import { AmbientAudio } from './audio.js';

const root = document.documentElement;

function waitForFonts() {
  if (!document.fonts || !document.fonts.ready) return Promise.resolve();
  return Promise.race([
    document.fonts.ready.catch(() => undefined),
    new Promise((resolve) => window.setTimeout(resolve, 1600)),
  ]);
}

function showBootError(error) {
  console.error('Yalda experience failed to start:', error);
  root.classList.remove('is-loading', 'is-locked');
  document.body.classList.remove('is-locked');

  let note = document.querySelector('.fatal-note');
  if (!note) {
    note = document.createElement('div');
    note.className = 'fatal-note';
    note.setAttribute('role', 'alert');
    document.body.appendChild(note);
  }
  note.textContent =
    'اجرای تجربه ممکن نشد. لطفاً صفحه را روی یک سرور محلی یا GitHub Pages باز کنید و جاوااسکریپت مرورگر را فعال نگه دارید.';

  const label = document.getElementById('start-label');
  if (label) label.textContent = 'اجرای تجربه ممکن نشد';
  const hint = document.querySelector('.intro__hint');
  if (hint) {
    hint.style.opacity = '1';
    hint.textContent = 'برای اجرا، صفحه را از طریق یک سرور محلی (مثلاً python3 -m http.server) یا GitHub Pages باز کنید.';
  }
}

async function boot() {
  // #experience needs a real scroll range before ScrollTrigger measures it.
  // The page is locked while loading, so this happens before any scrolling.
  const applyStoryHeight = () => {
    const height = window.innerWidth <= 900 ? CONFIG.story.heightMobile : CONFIG.story.heightDesktop;
    root.style.setProperty('--story-height', height);
  };
  applyStoryHeight();

  await waitForFonts();

  const quality = resolveQuality(CONFIG);
  const audio = new AmbientAudio(CONFIG);

  const webglCanvas = document.getElementById('stage');
  const fallbackCanvas = document.getElementById('fallback-stage');
  if (!webglCanvas || !fallbackCanvas) throw new Error('Stage canvases are missing.');

  /** @type {YaldaScene | FallbackScene} */
  let stage;
  let rendererMode = 'webgl';

  if (quality.forceFallback) {
    rendererMode = 'fallback';
    stage = new FallbackScene(fallbackCanvas, CONFIG, quality);
  } else {
    try {
      stage = new YaldaScene(webglCanvas, CONFIG, quality);
    } catch (error) {
      console.warn('WebGL is unavailable — switching to the Canvas 2D fallback.', error);
      rendererMode = 'fallback';
      stage = new FallbackScene(fallbackCanvas, CONFIG, quality);
    }
  }

  if (rendererMode === 'fallback') {
    root.classList.add('is-fallback');
    fallbackCanvas.hidden = false;
    webglCanvas.hidden = true;
  } else {
    root.classList.add('is-webgl');
  }

  const story = createStory({ reducedMotion: quality.reducedMotion });
  story.scrollToTop();

  let ui;

  const callbacks = {
    async onStart() {
      // Must begin inside the click gesture so audio is allowed to start.
      await audio.start();
      ui.syncSound();

      root.classList.remove('is-locked');
      story.refresh();
      await ui.dismissIntro();
      audio.chime('open');
    },
    onReplay() {
      // Restart the film without reloading the page.
      story.scrollToTop();
      root.classList.add('is-locked');
      ui.resetForReplay();
      story.refresh();
      ui.showIntroForReplay();
    },
  };

  ui = new YaldaUI(CONFIG, quality, audio, callbacks);

  /* ---------- Single animation loop ---------- */
  const startTime = performance.now();
  let rafId = 0;

  const frame = (now) => {
    const time = Math.max(0, (now - startTime) / 1000);
    const progress = story.getProgress();
    stage.render(time, progress);
    ui.tick(progress);
    rafId = window.requestAnimationFrame(frame);
  };
  rafId = window.requestAnimationFrame(frame);

  /* ---------- Resize / orientation ---------- */
  let lastWidth = window.innerWidth;
  let resizeRaf = 0;

  const applyResize = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    stage.setViewport(width, height);
    if (width !== lastWidth) {
      lastWidth = width;
      applyStoryHeight();
      story.refresh();
    }
  };

  const onResize = () => {
    window.cancelAnimationFrame(resizeRaf);
    resizeRaf = window.requestAnimationFrame(applyResize);
  };

  window.addEventListener('resize', onResize, { passive: true });
  window.addEventListener('orientationchange', onResize, { passive: true });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => story.refresh()).catch(() => {});
  }

  // Cleanup for bfcache / navigation
  window.addEventListener(
    'pagehide',
    () => {
      window.cancelAnimationFrame(rafId);
      window.cancelAnimationFrame(resizeRaf);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      story.destroy();
      ui.destroy();
      audio.dispose();
      if (typeof stage.dispose === 'function') stage.dispose();
    },
    { once: true }
  );

  // Ready: reveal the intro timeline and focus the start button.
  ui.onReady('آغاز شب');
}

boot().catch(showBootError);
