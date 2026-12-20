/**
 * Interface controller: progress rail, dawn, final branding, fortune
 * selection, sound toggle and replay wiring.
 *
 * The experience is a single continuous scroll narrative. The opening is part
 * of the story itself; there is no entry curtain or start button.
 *
 * The fortune is never selected on load. It is only chosen after an explicit
 * press on «گرفتن فال», and it is rendered on the 3D/2D book by the stage.
 */
import { FORTUNES, pickFortune } from './fortunes.js';
import { clamp01, smootherstep } from './particles.js';

const CHAPTERS = ['آغاز شب', 'دانه‌های نور', 'از دانه تا ستاره', 'قصه‌های شب بلند', 'روشنایی فردا'];

export class YaldaUI {
  constructor(config, quality, audio, callbacks = {}) {
    this.config = config;
    this.quality = quality;
    this.audio = audio;
    this.callbacks = callbacks;
    this.reduced = Boolean(quality.reducedMotion);

    this.fortunes = FORTUNES;
    this.byId = new Map(FORTUNES.map((item) => [item.id, item]));

    this.ready = false;
    this.replaying = false;

    // Genuinely unselected on load: no fortune, no visible text.
    this.selectedId = null;
    this.fortune = null;
    this.isOpen = false;

    this.lastP = -1;
    this.lastDawn = -1;
    this.lastRise = -1;
    this.lastPercent = -1;
    this.lastScene = -1;
    this.cueVisible = false;
    this.ctaReady = false;
    this.inScene4 = false;
    this.audioStarted = false;

    this._cacheDom();
    this._renderBrands();
    this._bindEvents();
    this._setControlsVisible(false);
    this.syncSound();
  }

  _cacheDom() {
    const $ = (selector) => document.querySelector(selector);

    this.dom = {
      html: document.documentElement,
      soundToggle: $('#sound-toggle'),
      replayBtn: $('#replay-btn'),
      finalReplay: $('#final-replay'),

      sceneLabel: $('#scene-label'),
      progressTrack: $('#progress-track'),
      progressFill: $('#progress-fill'),
      scrollCue: $('#scroll-cue'),
      dawn: $('#dawn'),

      copy4: $('[data-copy="scene-4"]'),
      cta: $('#fortune-cta'),

      controls: $('#fortune-controls'),
      anotherFortune: $('#another-fortune'),
      fortuneBack: $('#fortune-back'),

      brands: $('#brands'),
      brandsList: $('#brands-list'),
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Setup helpers                                                          */
  /* ---------------------------------------------------------------------- */

  _renderBrands() {
    const list = this.dom.brandsList;
    list.textContent = '';

    const enabled = Object.entries(this.config.associations || {})
      .filter(([, item]) => item && item.enabled)
      .map(([key, item]) => ({ key, ...item }));

    if (enabled.length === 0) {
      this.dom.brands.hidden = true;
      return;
    }
    this.dom.brands.hidden = false;

    enabled.forEach((assoc) => {
      const item = document.createElement('li');
      item.className = 'brand';
      item.dataset.association = assoc.key;

      if (assoc.logo) {
        const img = document.createElement('img');
        img.className = 'brand__logo';
        img.alt = '';
        img.decoding = 'async';
        img.hidden = true;
        img.addEventListener('load', () => {
          img.hidden = false;
          item.classList.add('has-logo');
        }, { once: true });
        img.addEventListener('error', () => {
          img.remove();
          item.classList.remove('has-logo');
        }, { once: true });
        img.src = assoc.logo;
        item.appendChild(img);
      }

      const text = document.createElement('span');
      text.className = 'brand__text';

      const name = document.createElement('span');
      name.className = 'brand__name';
      name.textContent = assoc.name || '';
      name.dir = assoc.dir === 'ltr' ? 'ltr' : 'rtl';
      text.appendChild(name);

      if (assoc.subtitle) {
        const sub = document.createElement('span');
        sub.className = 'brand__sub';
        sub.textContent = assoc.subtitle;
        sub.dir = assoc.dir === 'ltr' ? 'ltr' : 'rtl';
        text.appendChild(sub);
      }

      item.appendChild(text);
      list.appendChild(item);
    });
  }

  _bindEvents() {
    this._onSoundClick = () => this._handleSound();
    this._onReplayClick = () => this._requestReplay();
    this._onCtaClick = () => this.drawFortune();
    this._onAnotherClick = () => this.drawFortune();
    this._onBackClick = () => this.closeFortune();
    this._onKeyDown = (event) => {
      if (event.key === 'Escape' && this.isOpen) {
        event.preventDefault();
        this.closeFortune();
      }
    };
    this._onFirstGesture = (event) => {
      if (event && event.target && event.target.closest && event.target.closest('#sound-toggle')) return;
      this._startAudioOnce();
    };

    this.dom.soundToggle.addEventListener('click', this._onSoundClick);
    this.dom.replayBtn.addEventListener('click', this._onReplayClick);
    this.dom.finalReplay.addEventListener('click', this._onReplayClick);
    this.dom.cta.addEventListener('click', this._onCtaClick);
    this.dom.anotherFortune.addEventListener('click', this._onAnotherClick);
    this.dom.fortuneBack.addEventListener('click', this._onBackClick);
    document.addEventListener('keydown', this._onKeyDown);

    // Audio begins on the first intentional gesture (scroll, tap or key).
    ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach((type) => {
      window.addEventListener(type, this._onFirstGesture, { passive: true });
    });
  }

  _startAudioOnce() {
    if (this.audioStarted) return;
    this.audioStarted = true;
    if (!this.audio || !this.audio.supported) return;
    this.audio.start().then(() => this.syncSound()).catch(() => {});
  }

  _setControlsVisible(visible) {
    const controls = this.dom.controls;
    controls.classList.toggle('is-open', visible);
    controls.setAttribute('aria-hidden', String(!visible));
    controls.inert = !visible;
    this.dom.anotherFortune.disabled = !visible;
    this.dom.fortuneBack.disabled = !visible;
  }

  /* ---------------------------------------------------------------------- */
  /* Ready                                                                  */
  /* ---------------------------------------------------------------------- */

  /** Called by main once stage, fonts and timeline are ready. */
  onReady() {
    this.ready = true;
    this.dom.html.classList.remove('is-loading', 'is-locked');
    document.body.classList.add('is-started');
  }

  /* ---------------------------------------------------------------------- */
  /* Sound                                                                  */
  /* ---------------------------------------------------------------------- */

  syncSound() {
    const supported = Boolean(this.audio && this.audio.supported);
    const on = supported && Boolean(this.audio.enabled);
    const button = this.dom.soundToggle;

    button.hidden = !supported;
    button.disabled = !supported;
    button.setAttribute('aria-pressed', String(on));
    button.setAttribute('aria-label', on ? 'خاموش کردن صدا' : 'روشن کردن صدا');
    button.title = on ? 'صدا روشن است' : 'صدا خاموش است';
  }

  _handleSound() {
    if (!this.audio || !this.audio.supported) return;
    if (!this.audioStarted) {
      this._startAudioOnce();
      return;
    }
    this.audio.toggle();
    this.syncSound();
  }

  /* ---------------------------------------------------------------------- */
  /* Replay                                                                 */
  /* ---------------------------------------------------------------------- */

  _requestReplay() {
    if (!this.ready || this.replaying) return;
    this.replaying = true;
    try {
      if (typeof this.callbacks.onReplay === 'function') this.callbacks.onReplay();
    } finally {
      this.replaying = false;
    }
  }

  resetForReplay() {
    this.selectedId = null;
    this.fortune = null;
    this.isOpen = false;
    this.ctaReady = false;
    this.inScene4 = false;

    document.body.classList.remove('fortune-open');
    this.dom.copy4.classList.remove('is-covered');
    this.dom.cta.disabled = true;
    this.dom.cta.dataset.ready = 'false';
    this._setControlsVisible(false);

    this.lastP = -1;
    this.lastScene = -1;
    this.lastPercent = -1;
    this.lastDawn = -1;
    this.lastRise = -1;
    this.cueVisible = false;
    this.dom.scrollCue.classList.remove('is-visible');
  }

  /* ---------------------------------------------------------------------- */
  /* Fortune                                                                */
  /* ---------------------------------------------------------------------- */

  _notifyFortune(fortune) {
    if (typeof this.callbacks.onFortuneSelect === 'function') {
      this.callbacks.onFortuneSelect(fortune);
    }
  }

  _notifyFortuneClear() {
    if (typeof this.callbacks.onFortuneClear === 'function') {
      this.callbacks.onFortuneClear();
    }
  }

  /**
   * Draw a random fortune. On the first press the book becomes the reading
   * view and the poem appears directly on its page. Later presses pick a
   * different fortune when possible and update the same page.
   */
  drawFortune() {
    const next = pickFortune(this.selectedId, Math.random, this.fortunes);
    if (!next) return;

    const wasOpen = this.isOpen;
    this.selectedId = next.id;
    this.fortune = next;

    if (!wasOpen) {
      this.isOpen = true;
      document.body.classList.add('fortune-open');
      this.dom.copy4.classList.add('is-covered');
      this._setControlsVisible(true);
    }

    this._notifyFortune(next);
    if (!wasOpen) {
      this._focusControl(this.dom.anotherFortune);
    }
    if (this.audio) this.audio.chime('fortune');
  }

  /** Leave the reading view; the book returns to its closed/overview state. */
  closeFortune() {
    if (!this.isOpen) return;
    this.isOpen = false;

    document.body.classList.remove('fortune-open');
    this.dom.copy4.classList.remove('is-covered');
    this._setControlsVisible(false);
    this._notifyFortuneClear();

    if (this.audio) this.audio.chime('ui');

    if (this.inScene4 && this.ctaReady && !this.dom.cta.disabled) {
      this._focusControl(this.dom.cta);
    }
  }

  _focusControl(element) {
    try {
      if (element && typeof element.focus === 'function') {
        element.focus({ preventScroll: true });
      }
    } catch (_) {
      /* focus is a progressive enhancement */
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Per-frame (single rAF from main)                                       */
  /* ---------------------------------------------------------------------- */

  tick(progress) {
    const p = clamp01(progress);
    const { thresholds, bookReady, scene4End } = this.config.story;

    // Dawn glow rises through Scene 5; the sun lifts with it.
    // Both settle slightly before the very end so the final frame is composed.
    const dawn = smootherstep(0.842, 0.972, p);
    if (Math.abs(dawn - this.lastDawn) > 0.0015) {
      this.lastDawn = dawn;
      this.dom.dawn.style.opacity = dawn.toFixed(3);
    }
    const rise = smootherstep(0.852, 0.962, p);
    if (Math.abs(rise - this.lastRise) > 0.0015) {
      this.lastRise = rise;
      this.dom.dawn.style.setProperty('--rise', rise.toFixed(3));
    }

    // Chapter name (no numeric scene index anymore)
    let sceneIndex = 0;
    for (let i = thresholds.length - 1; i >= 0; i -= 1) {
      if (p >= thresholds[i]) {
        sceneIndex = i;
        break;
      }
    }
    if (sceneIndex !== this.lastScene) {
      this.lastScene = sceneIndex;
      this.dom.sceneLabel.textContent = CHAPTERS[sceneIndex] || CHAPTERS[0];
    }

    // Progress rail
    if (Math.abs(p - this.lastP) > 0.0004) {
      this.lastP = p;
      this.dom.progressFill.style.transform = `scaleY(${p.toFixed(4)})`;
    }
    const percent = Math.round(p * 100);
    if (percent !== this.lastPercent) {
      this.lastPercent = percent;
      this.dom.progressTrack.setAttribute('aria-valuenow', String(percent));
    }

    // Scroll cue only at the very beginning of the journey
    const cueShouldShow = this.ready && p < 0.026 && !this.isOpen;
    if (cueShouldShow !== this.cueVisible) {
      this.cueVisible = cueShouldShow;
      this.dom.scrollCue.classList.toggle('is-visible', cueShouldShow);
    }

    // CTA availability and scene-4 focus window
    const ready = p >= bookReady && p < scene4End;
    if (ready !== this.ctaReady) {
      this.ctaReady = ready;
      this.dom.cta.disabled = !ready;
      this.dom.cta.dataset.ready = String(ready);
    }
    this.inScene4 = p >= 0.6 && p <= scene4End + 0.012;

    // Close the reading view automatically if the story moves on (or back)
    if (this.isOpen && (p >= scene4End || p < 0.61)) {
      this.closeFortune();
    }
  }

  destroy() {
    this.dom.soundToggle.removeEventListener('click', this._onSoundClick);
    this.dom.replayBtn.removeEventListener('click', this._onReplayClick);
    this.dom.finalReplay.removeEventListener('click', this._onReplayClick);
    this.dom.cta.removeEventListener('click', this._onCtaClick);
    this.dom.anotherFortune.removeEventListener('click', this._onAnotherClick);
    this.dom.fortuneBack.removeEventListener('click', this._onBackClick);
    document.removeEventListener('keydown', this._onKeyDown);
    ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach((type) => {
      window.removeEventListener(type, this._onFirstGesture);
    });
  }
}
