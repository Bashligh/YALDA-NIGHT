/**
 * Interface controller: intro curtain, progress rail, final branding,
 * fortune panel, session persistence, sound toggle and replay wiring.
 *
 * All per-frame updates go through tick(), which only touches the DOM when a
 * value actually changes. Fortune content lives in fortunes.js.
 */
import { FORTUNES, pickFortune } from './fortunes.js';
import { clamp01, smootherstep } from './particles.js';

const PERSIAN_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
const CHAPTERS = ['آغاز شب', 'دانه‌های نور', 'از دانه تا ستاره', 'قصه‌های شب بلند', 'روشنایی فردا'];

function toPersianNumber(value) {
  return String(value).replace(/\d/g, (digit) => PERSIAN_DIGITS[Number(digit)]);
}

export class YaldaUI {
  constructor(config, quality, audio, callbacks = {}) {
    this.config = config;
    this.quality = quality;
    this.audio = audio;
    this.callbacks = callbacks;
    this.reduced = Boolean(quality.reducedMotion);
    this.gsap = window.gsap;
    if (!this.gsap) throw new Error('GSAP must be loaded before the interface starts.');

    this.fortunes = FORTUNES;
    this.byId = new Map(FORTUNES.map((item) => [item.id, item]));

    this.ready = false;
    this.starting = false;
    this.replaying = false;
    this.introVisible = true;
    this.mode = 'first';

    this.selectedId = null;
    this.fortune = null;
    this.pendingRestore = false;
    this.autoOpened = false;
    this.isOpen = false;
    this.isAnimating = false;

    this.timers = [];
    this.introTimeline = null;
    this.introExitTimeline = null;
    this.panelTimeline = null;
    this.panelExitTimeline = null;

    this.lastP = -1;
    this.lastDawn = -1;
    this.lastPercent = -1;
    this.lastScene = -1;
    this.cueVisible = false;
    this.ctaReady = false;
    this.inScene4 = false;

    this._cacheDom();
    this._restoreFromSession();
    this._renderBrands();
    this._bindEvents();
    this._setPanelButtons(false);
    this.gsap.set(this.dom.panel, { autoAlpha: 0, x: -38, y: 18 });
    this.dom.panel.inert = true;
    this.dom.panel.setAttribute('aria-hidden', 'true');
    this.syncSound();
  }

  _cacheDom() {
    const $ = (selector) => document.querySelector(selector);
    const $$ = (selector) => Array.from(document.querySelectorAll(selector));

    this.dom = {
      html: document.documentElement,
      intro: $('#intro'),
      introContent: $('.intro__content'),
      introCredit: $('.intro__credit'),
      introLines: $$('[data-intro-line]'),
      introFades: $$('.intro [data-intro]'),
      startBtn: $('#start-btn'),
      startLabel: $('#start-label'),

      soundToggle: $('#sound-toggle'),
      replayBtn: $('#replay-btn'),
      finalReplay: $('#final-replay'),

      currentScene: $('#scene-current'),
      sceneLabel: $('#scene-label'),
      progressTrack: $('#progress-track'),
      progressFill: $('#progress-fill'),
      scrollCue: $('#scroll-cue'),
      dawn: $('#dawn'),

      copy4: $('[data-copy="scene-4"]'),
      cta: $('#fortune-cta'),

      panel: $('#fortune-panel'),
      fortuneClose: $('#fortune-close'),
      fortuneParts: $$('[data-fortune-part]'),
      fortuneTitle: $('#fortune-title'),
      fortuneId: $('#fortune-id'),
      fortuneText: $('#fortune-text'),
      fortuneMeaning: $('#fortune-meaning'),
      anotherFortune: $('#another-fortune'),
      fortuneBack: $('#fortune-back'),

      brands: $('#brands'),
      brandsList: $('#brands-list'),
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Setup helpers                                                          */
  /* ---------------------------------------------------------------------- */

  _restoreFromSession() {
    let stored = null;
    try {
      stored = window.sessionStorage.getItem(this.config.storageKey);
    } catch (_) {
      stored = null;
    }
    if (stored && this.byId.has(stored)) {
      this.selectedId = stored;
      this.fortune = this.byId.get(stored);
      this.pendingRestore = true;
    }
  }

  _persistSelection() {
    if (!this.selectedId) return;
    try {
      window.sessionStorage.setItem(this.config.storageKey, this.selectedId);
    } catch (_) {
      /* private mode or disabled storage — the visit still works in memory */
    }
  }

  _clearPersistedSelection() {
    try {
      window.sessionStorage.removeItem(this.config.storageKey);
    } catch (_) {
      /* ignore */
    }
  }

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
        img.addEventListener(
          'load',
          () => {
            img.hidden = false;
            item.classList.add('has-logo');
          },
          { once: true }
        );
        img.addEventListener(
          'error',
          () => {
            img.remove();
            item.classList.remove('has-logo');
          },
          { once: true }
        );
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
    this._onStartClick = () => this._handleStart();
    this._onSoundClick = () => this._handleSound();
    this._onReplayClick = () => this._requestReplay();
    this._onCtaClick = () => this.drawFortune();
    this._onAnotherClick = () => this.drawFortune();
    this._onCloseClick = () => this.closeFortune({ auto: false });
    this._onKeyDown = (event) => {
      if (event.key === 'Escape' && this.isOpen) {
        event.preventDefault();
        this.closeFortune({ auto: false });
      }
    };

    this.dom.startBtn.addEventListener('click', this._onStartClick);
    this.dom.soundToggle.addEventListener('click', this._onSoundClick);
    this.dom.replayBtn.addEventListener('click', this._onReplayClick);
    this.dom.finalReplay.addEventListener('click', this._onReplayClick);
    this.dom.cta.addEventListener('click', this._onCtaClick);
    this.dom.anotherFortune.addEventListener('click', this._onAnotherClick);
    this.dom.fortuneClose.addEventListener('click', this._onCloseClick);
    this.dom.fortuneBack.addEventListener('click', this._onCloseClick);
    document.addEventListener('keydown', this._onKeyDown);
  }

  _clearTimers() {
    this.timers.forEach((id) => window.clearTimeout(id));
    this.timers = [];
  }

  _later(callback, delay) {
    const id = window.setTimeout(() => {
      this.timers = this.timers.filter((timer) => timer !== id);
      callback();
    }, delay);
    this.timers.push(id);
    return id;
  }

  _setPanelButtons(enabled) {
    const value = Boolean(enabled);
    this.dom.anotherFortune.disabled = !value;
    this.dom.fortuneBack.disabled = !value;
    this.dom.fortuneClose.disabled = !value;
  }

  /* ---------------------------------------------------------------------- */
  /* Intro curtain                                                          */
  /* ---------------------------------------------------------------------- */

  _playIntroEntrance() {
    const gsap = this.gsap;
    const d = this.reduced ? 0.3 : 1;

    if (this.introTimeline) this.introTimeline.kill();

    gsap.set(this.dom.intro, { display: 'grid', autoAlpha: 1 });
    gsap.set(this.dom.introContent, { autoAlpha: 1, y: 0 });
    gsap.set(this.dom.introFades, { autoAlpha: 0, y: 16 });
    gsap.set(this.dom.introLines, { yPercent: 112 });

    const timeline = gsap.timeline({ defaults: { ease: 'power3.out' } });
    timeline
      .to(this.dom.introFades[0], { autoAlpha: 1, y: 0, duration: 0.8 * d }, 0.2 * d)
      .to(
        this.dom.introLines,
        { yPercent: 0, duration: 1.25 * d, stagger: 0.12 * d, ease: 'power4.out' },
        0.38 * d
      )
      .to(this.dom.introFades[1], { autoAlpha: 1, y: 0, duration: 0.85 * d }, 0.78 * d)
      .to(this.dom.introFades[2], { autoAlpha: 1, y: 0, duration: 0.9 * d }, 0.93 * d)
      .to(this.dom.introFades[3], { autoAlpha: 1, y: 0, duration: 0.85 * d }, 1.08 * d)
      .to(this.dom.introFades[4], { autoAlpha: 1, y: 0, duration: 0.8 * d }, 1.22 * d)
      .to(this.dom.introCredit, { autoAlpha: 1, y: 0, duration: 0.9 * d }, 1.3 * d);

    timeline.eventCallback('onComplete', () => {
      if (this.ready && this.introVisible) {
        try {
          this.dom.startBtn.focus({ preventScroll: true });
        } catch (_) {
          /* focus is a progressive enhancement */
        }
      }
    });

    this.introTimeline = timeline;
  }

  /** Called by main once stage, fonts and timeline are ready. */
  onReady(label = 'آغاز شب') {
    this.ready = true;
    this.mode = label === 'آغاز دوباره' ? 'replay' : 'first';
    this.dom.introLines.forEach((line) => line.parentElement && line.parentElement.classList.add('is-ready'));
    this.dom.startLabel.textContent = label;
    this.dom.startBtn.disabled = false;
    this.dom.html.classList.remove('is-loading');
    this.dom.html.classList.add('is-locked');
    this._playIntroEntrance();
  }

  /** Fade out the intro curtain; resolves when it is fully hidden. */
  dismissIntro() {
    return new Promise((resolve) => {
      const gsap = this.gsap;
      const d = this.reduced ? 0.25 : 1;
      if (this.introTimeline) this.introTimeline.kill();
      if (this.introExitTimeline) this.introExitTimeline.kill();

      this.introVisible = false;
      this.dom.startBtn.disabled = true;
      document.body.classList.add('is-started');

      const timeline = gsap.timeline({
        onComplete: () => {
          if (!this.introVisible) gsap.set(this.dom.intro, { autoAlpha: 0, display: 'none' });
          resolve();
        },
      });
      timeline
        .to(this.dom.introContent, { autoAlpha: 0, y: -18, duration: 0.55 * d, ease: 'power2.in' }, 0)
        .to(this.dom.introCredit, { autoAlpha: 0, duration: 0.35 * d, ease: 'power1.out' }, 0)
        .to(this.dom.intro, { autoAlpha: 0, duration: 0.95 * d, ease: 'power2.inOut' }, 0.14 * d);
      this.introExitTimeline = timeline;
    });
  }

  /** Bring the curtain back for a replay without reloading the page. */
  showIntroForReplay() {
    const gsap = this.gsap;
    if (this.introTimeline) this.introTimeline.kill();
    if (this.introExitTimeline) this.introExitTimeline.kill();

    document.body.classList.remove('is-started');
    this.introVisible = true;
    this.ready = true;
    this.starting = false;
    this.replaying = false;
    this.mode = 'replay';
    this.dom.startLabel.textContent = 'آغاز دوباره';
    this.dom.startBtn.disabled = false;
    gsap.set(this.dom.intro, { display: 'grid', autoAlpha: 1 });
    gsap.set(this.dom.introContent, { autoAlpha: 1, y: 0 });
    this._playIntroEntrance();
  }

  async _handleStart() {
    if (!this.ready || this.starting || !this.introVisible) return;
    this.starting = true;
    this.dom.startBtn.disabled = true;
    try {
      if (typeof this.callbacks.onStart === 'function') {
        await this.callbacks.onStart({ mode: this.mode });
      }
    } catch (error) {
      console.error('Could not start the experience:', error);
      this.dom.startBtn.disabled = false;
      this.dom.startLabel.textContent = 'تلاش دوباره';
    } finally {
      this.starting = false;
    }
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
    this.audio.toggle();
    this.syncSound();
  }

  /* ---------------------------------------------------------------------- */
  /* Replay                                                                 */
  /* ---------------------------------------------------------------------- */

  _requestReplay() {
    if (!this.ready || this.starting || this.replaying || this.introVisible) return;
    this.replaying = true;
    try {
      if (typeof this.callbacks.onReplay === 'function') this.callbacks.onReplay();
    } finally {
      this.replaying = false;
    }
  }

  /** Reset all fortune state and hide the panel immediately (for replay). */
  resetForReplay() {
    this._clearTimers();
    if (this.panelTimeline) this.panelTimeline.kill();
    if (this.panelExitTimeline) this.panelExitTimeline.kill();

    // Move focus out before hiding the panel from assistive tech
    const active = document.activeElement;
    if (active && this.dom.panel.contains(active) && typeof active.blur === 'function') active.blur();

    this.selectedId = null;
    this.fortune = null;
    this.pendingRestore = false;
    this.autoOpened = false;
    this.isOpen = false;
    this.isAnimating = false;
    this.ctaReady = false;
    this.inScene4 = false;

    document.body.classList.remove('fortune-open');
    this.dom.copy4.classList.remove('is-covered');
    this.dom.cta.disabled = true;
    this.dom.cta.dataset.ready = 'false';
    this._setPanelButtons(false);

    this.dom.panel.inert = true;
    this.dom.panel.setAttribute('aria-hidden', 'true');
    this.gsap.set(this.dom.panel, { autoAlpha: 0, x: -38, y: 18 });

    this._clearPersistedSelection();

    this.lastP = -1;
    this.lastScene = -1;
    this.lastPercent = -1;
    this.cueVisible = false;
    this.dom.scrollCue.classList.remove('is-visible');
  }

  /* ---------------------------------------------------------------------- */
  /* Fortune panel                                                          */
  /* ---------------------------------------------------------------------- */

  _fillFortune(fortune) {
    this.dom.fortuneTitle.textContent = fortune.title || '';
    this.dom.fortuneId.textContent = fortune.id || '';
    this.dom.fortuneText.textContent = fortune.text || '';
    const meaning = (fortune.interpretation || '').trim();
    if (meaning) {
      this.dom.fortuneMeaning.textContent = meaning;
      this.dom.fortuneMeaning.hidden = false;
    } else {
      this.dom.fortuneMeaning.textContent = '';
      this.dom.fortuneMeaning.hidden = true;
    }
  }

  openFortune({ restored = false, silent = false } = {}) {
    if (this.isOpen) return;
    const fortune = this.fortune || this.byId.get(this.selectedId);
    if (!fortune) return;

    const gsap = this.gsap;
    const d = this.reduced ? 0.25 : 1;
    this._clearTimers();
    if (this.panelTimeline) this.panelTimeline.kill();
    if (this.panelExitTimeline) this.panelExitTimeline.kill();

    this.fortune = fortune;
    this.selectedId = fortune.id;
    this.isOpen = true;
    this.isAnimating = true;
    this.pendingRestore = false;
    this.autoOpened = true;
    this._fillFortune(fortune);

    this.dom.panel.inert = false;
    this.dom.panel.setAttribute('aria-hidden', 'false');
    document.body.classList.add('fortune-open');
    this.dom.copy4.classList.add('is-covered');
    this._setPanelButtons(true);

    gsap.set(this.dom.panel, { autoAlpha: 0, x: -42, y: 22 });
    gsap.set(this.dom.fortuneParts, { autoAlpha: 0, y: 14 });

    const timeline = gsap.timeline({
      onComplete: () => {
        this.isAnimating = false;
        if (this.isOpen) {
          try {
            this.dom.panel.focus({ preventScroll: true });
          } catch (_) {
            /* focus is a progressive enhancement */
          }
        }
      },
    });
    timeline
      .to(this.dom.panel, { autoAlpha: 1, x: 0, y: 0, duration: 0.8 * d, ease: 'power3.out' }, 0)
      .to(
        this.dom.fortuneParts,
        { autoAlpha: 1, y: 0, duration: 0.55 * d, ease: 'power2.out', stagger: this.reduced ? 0 : 0.055 },
        0.3 * d
      );
    this.panelTimeline = timeline;

    if (!restored && !silent) this.audio.chime('fortune');
  }

  /**
   * First press on «گرفتن فال» opens the panel with a random fortune.
   * Presses on «فال دیگری» pick a different fortune whenever possible and
   * swap the page content with a short fade.
   */
  drawFortune() {
    if (this.isAnimating || this.starting) return;

    const next = pickFortune(this.selectedId, Math.random, this.fortunes);
    if (!next) return;

    const wasOpen = this.isOpen;
    const previousId = this.selectedId;
    this.selectedId = next.id;
    this.fortune = next;
    this.pendingRestore = false;
    this._persistSelection();

    if (!wasOpen) {
      this.openFortune({ restored: false, silent: false });
      return;
    }

    if (next.id === previousId) return; // only possible if a single fortune exists

    const gsap = this.gsap;
    const d = this.reduced ? 0.2 : 1;
    this._clearTimers();
    if (this.panelTimeline) this.panelTimeline.kill();
    if (this.panelExitTimeline) this.panelExitTimeline.kill();

    this.isAnimating = true;
    this._setPanelButtons(false);
    this.audio.chime('fortune');

    const timeline = gsap.timeline({
      onComplete: () => {
        this.isAnimating = false;
        if (this.isOpen) this._setPanelButtons(true);
      },
    });

    timeline
      .to(this.dom.fortuneParts, {
        autoAlpha: 0,
        y: -8,
        duration: 0.2 * d,
        ease: 'power1.in',
        stagger: this.reduced ? 0 : 0.022,
      })
      .add(() => {
        this._fillFortune(next);
        gsap.set(this.dom.fortuneParts, { autoAlpha: 0, y: 12 });
      })
      .to(
        this.dom.fortuneParts,
        {
          autoAlpha: 1,
          y: 0,
          duration: 0.55 * d,
          ease: 'power2.out',
          stagger: this.reduced ? 0 : 0.05,
        },
        '+=0.02'
      );

    this.panelTimeline = timeline;
  }

  closeFortune({ auto = false, silent = false } = {}) {
    if (!this.isOpen && !this.isAnimating) return;

    const gsap = this.gsap;
    const d = this.reduced ? 0.2 : 1;
    const panel = this.dom.panel;
    const focusWasInside = Boolean(document.activeElement && panel.contains(document.activeElement));

    this._clearTimers();
    if (this.panelTimeline) this.panelTimeline.kill();
    if (this.panelExitTimeline) this.panelExitTimeline.kill();

    this.isOpen = false;
    this.isAnimating = false;
    this._setPanelButtons(false);

    if (focusWasInside && document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }

    panel.inert = true;
    panel.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('fortune-open');
    this.dom.copy4.classList.remove('is-covered');

    if (!auto && !silent) this.audio.chime('ui');

    const timeline = gsap.timeline({
      onComplete: () => {
        if (!this.isOpen) gsap.set(panel, { autoAlpha: 0, x: -38, y: 18 });
        if (!auto && this.inScene4 && this.ctaReady && !this.dom.cta.disabled) {
          try {
            this.dom.cta.focus({ preventScroll: true });
          } catch (_) {
            /* ignore */
          }
        }
      },
    });
    timeline.to(panel, {
      autoAlpha: 0,
      x: this.reduced ? 0 : -30,
      y: this.reduced ? 0 : 14,
      duration: 0.34 * d,
      ease: 'power2.in',
    });
    this.panelExitTimeline = timeline;
  }

  /* ---------------------------------------------------------------------- */
  /* Per-frame (single rAF from main)                                       */
  /* ---------------------------------------------------------------------- */

  tick(progress) {
    const p = clamp01(progress);
    const { thresholds, bookReady, scene4End } = this.config.story;

    // Dawn glow rises through Scene 5
    const dawn = smootherstep(0.85, 1, p);
    if (Math.abs(dawn - this.lastDawn) > 0.0015) {
      this.lastDawn = dawn;
      this.dom.dawn.style.opacity = dawn.toFixed(3);
    }

    // Scene index + chapter name
    let sceneIndex = 0;
    for (let i = thresholds.length - 1; i >= 0; i -= 1) {
      if (p >= thresholds[i]) {
        sceneIndex = i;
        break;
      }
    }
    if (sceneIndex !== this.lastScene) {
      this.lastScene = sceneIndex;
      this.dom.currentScene.textContent = toPersianNumber(String(sceneIndex + 1).padStart(2, '0'));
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

    // Scroll cue only at the very beginning of an active journey
    const cueShouldShow =
      document.body.classList.contains('is-started') && !this.introVisible && p < 0.022 && !this.isOpen;
    if (cueShouldShow !== this.cueVisible) {
      this.cueVisible = cueShouldShow;
      this.dom.scrollCue.classList.toggle('is-visible', cueShouldShow);
    }

    // While the curtain is up, nothing behind it should grab focus or auto-open
    if (this.introVisible) {
      if (this.ctaReady) {
        this.ctaReady = false;
        this.dom.cta.disabled = true;
        this.dom.cta.dataset.ready = 'false';
      }
      return;
    }

    // CTA availability and scene-4 focus window
    const ready = p >= bookReady && p < scene4End;
    if (ready !== this.ctaReady) {
      this.ctaReady = ready;
      this.dom.cta.disabled = !ready;
      this.dom.cta.dataset.ready = String(ready);
    }
    this.inScene4 = p >= 0.6 && p <= scene4End + 0.012;

    // Close the fortune automatically if the story moves on (or backward)
    if (this.isOpen && (p >= scene4End || p < 0.61)) {
      this.closeFortune({ auto: true, silent: true });
    }

    // Restore a fortune drawn earlier in this browser session once the book
    // is open again (e.g. after a refresh). The ID never changes on reload.
    if (this.pendingRestore && !this.isOpen && ready) {
      const fortune = this.byId.get(this.selectedId);
      this.pendingRestore = false;
      if (fortune) {
        this.fortune = fortune;
        this.autoOpened = true;
        this.openFortune({ restored: true, silent: true });
      }
    }
  }

  destroy() {
    this._clearTimers();
    this.dom.startBtn.removeEventListener('click', this._onStartClick);
    this.dom.soundToggle.removeEventListener('click', this._onSoundClick);
    this.dom.replayBtn.removeEventListener('click', this._onReplayClick);
    this.dom.finalReplay.removeEventListener('click', this._onReplayClick);
    this.dom.cta.removeEventListener('click', this._onCtaClick);
    this.dom.anotherFortune.removeEventListener('click', this._onAnotherClick);
    this.dom.fortuneClose.removeEventListener('click', this._onCloseClick);
    this.dom.fortuneBack.removeEventListener('click', this._onCloseClick);
    document.removeEventListener('keydown', this._onKeyDown);
  }
}
