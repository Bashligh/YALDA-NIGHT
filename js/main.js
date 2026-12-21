/**
 * Boot + orchestration for «فراتر از بلندترین شب».
 *
 * - picks the best renderer (WebGL first, Canvas 2D fallback)
 * - builds the GSAP ScrollTrigger story and the UI
 * - owns the single requestAnimationFrame loop
 * - wires fortune, sound, replay and resize
 */
import { CONFIG, resolveQuality } from './config.js';
import { YaldaScene } from './scene.js';
import { FallbackScene } from './fallback.js';
import { createStory } from './animations.js';
import { YaldaUI } from './ui.js';
import { AmbientAudio } from './audio.js';
import { loadFortunes } from './fortunes.js';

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
  const fortunes = await loadFortunes();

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
    onFortuneSelect(fortune) {
      if (typeof stage.setFortune === 'function') stage.setFortune(fortune);
    },
    onFortuneClear() {
      if (typeof stage.clearFortune === 'function') stage.clearFortune();
    },
    onFortuneScroll(deltaCss, side) {
      if (typeof stage.scrollFortune === 'function') return stage.scrollFortune(deltaCss, side);
      return false;
    },
    onReplay() {
      // Restart the film without reloading the page.
      story.scrollToTop();
      if (typeof stage.clearFortune === 'function') stage.clearFortune();
      ui.resetForReplay();
      story.refresh();
    },
  };

  ui = new YaldaUI(CONFIG, quality, audio, callbacks, fortunes);

  /* ---------- Single animation loop ---------- */
  const startTime = performance.now();
  let rafId = 0;

  const frame = (now) => {
    const time = Math.max(0, (now - startTime) / 1000);
    const progress = story.getProgress();
    stage.render(time, progress);
    ui.tick(progress, time);
    rafId = window.requestAnimationFrame(frame);
  };
  rafId = window.requestAnimationFrame(frame);

  /* ---------- Resize / orientation ---------- */
  let lastWidth = window.innerWidth;
  let lastHeight = window.innerHeight;
  let resizeRaf = 0;

  const applyResize = () => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const widthChanged = width !== lastWidth;
    const heightDelta = Math.abs(height - lastHeight);
    // Mobile browser toolbars change only the height while scrolling. Keep the
    // stage viewport stable for those small height-only resizes so the whole
    // scene does not jump or rescale; apply real resizes and rotations.
    const touchDevice = quality.coarse || navigator.maxTouchPoints > 0;
    const toolbarShift =
      !widthChanged && heightDelta > 0 && heightDelta <= 180 && quality.isMobile && touchDevice;
    if (!toolbarShift) {
      stage.setViewport(width, height);
      lastHeight = height;
    }
    if (widthChanged) {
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

  // Ready: unlock scrolling and show the minimal interface.
  ui.onReady();
}

boot().catch(showBootError);
