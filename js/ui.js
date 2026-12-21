/**
 * Interface controller: dawn progress, final branding, fortune selection,
 * sound toggle and replay wiring.
 *
 * The experience is a single continuous scroll narrative. The opening is part
 * of the story itself; there is no entry curtain or start button.
 *
 * The fortune is never selected on load. It is only chosen after an explicit
 * press on «گرفتن فال», and it is rendered on the 3D/2D book by the stage.
 */
import { FORTUNES, pickFortune } from './fortunes.js';
import { clamp01, smootherstep } from './particles.js';

export class YaldaUI {
  constructor(config, quality, audio, callbacks = {}, fortunes = FORTUNES) {
    this.config = config;
    this.quality = quality;
    this.audio = audio;
    this.callbacks = callbacks;
    this.reduced = Boolean(quality.reducedMotion);

    this.fortunes = Array.isArray(fortunes) ? fortunes : FORTUNES;
    this.byId = new Map(this.fortunes.map((item) => [item.id, item]));

    this.ready = false;
    this.replaying = false;

    // Genuinely unselected on load: no fortune, no visible text.
    this.selectedId = null;
    this.fortune = null;
    this.isOpen = false;

    this.lastDawn = -1;
    this.lastRise = -1;
    this.cueVisible = false;
    this.soundHintVisible = false;
    this._openChimed = false;
    this._audioRetryAt = 0;
    this.drawLocked = false;
    this._drawLockTimer = 0;
    this.ctaReady = false;
    this.inScene4 = false;
    this.audioStarted = false;
    this.progress = 0;
    this.cornerVisible = false;
    this.cueState = { pomegranate: false, transition: false, cosmic: false, sunrise: false };
    this.fortuneCount = 0;
    this._pageSoundTimer = 0;
    this._touch = null;
    this._momentum = null;
    this._lastTick = 0;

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

      scrollCue: $('#scroll-cue'),
      scrollNext: $('#scroll-next'),
      soundHint: $('#sound-hint'),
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

      // Logo + name form one coherent clickable target when a URL exists.
      const link = document.createElement(assoc.url ? 'a' : 'div');
      link.className = 'brand__link';
      if (assoc.url) {
        link.href = assoc.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.dataset.association = assoc.key;
      }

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
        link.appendChild(img);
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

      link.appendChild(text);
      item.appendChild(link);
      list.appendChild(item);
    });
  }

  _bindEvents() {
    this._onSoundClick = () => this._handleSound();
    this._onReplayClick = () => this._requestReplay();
    this._onCtaClick = () => this.drawFortune();
    this._onAnotherClick = () => this.drawFortune();
    this._onBackClick = () => this.closeFortune();
    this._onScrollNextClick = () => this._scrollToNext();
    this._onWheel = (event) => this._handlePageWheel(event);
    this._onTouchStart = (event) => this._handlePageTouchStart(event);
    this._onTouchMove = (event) => this._handlePageTouchMove(event);
    this._onTouchEnd = () => this._handlePageTouchEnd();
    this._onKeyDown = (event) => {
      if (event.key === 'Escape' && this.isOpen) {
        event.preventDefault();
        this.closeFortune();
      }
    };
    this._onFirstGesture = (event) => {
      if (event && event.target && event.target.closest && event.target.closest('#sound-toggle')) return;
      this._startAudioOnce(event ? event.type : '');
      this._updateSoundHint();
    };

    this.dom.soundToggle.addEventListener('click', this._onSoundClick);
    this.dom.replayBtn.addEventListener('click', this._onReplayClick);
    this.dom.finalReplay.addEventListener('click', this._onReplayClick);
    this.dom.cta.addEventListener('click', this._onCtaClick);
    this.dom.anotherFortune.addEventListener('click', this._onAnotherClick);
    this.dom.fortuneBack.addEventListener('click', this._onBackClick);
    if (this.dom.scrollNext) this.dom.scrollNext.addEventListener('click', this._onScrollNextClick);
    document.addEventListener('keydown', this._onKeyDown);

    // Internal page reading scroll while a fortune is open (does not move the book).
    window.addEventListener('wheel', this._onWheel, { passive: false });
    window.addEventListener('touchstart', this._onTouchStart, { passive: true });
    window.addEventListener('touchmove', this._onTouchMove, { passive: false });
    window.addEventListener('touchend', this._onTouchEnd, { passive: true });
    window.addEventListener('touchcancel', this._onTouchEnd, { passive: true });

    // Audio tries to play on load; if the browser blocks it, the first
    // activation gesture (tap, click or key) unlocks it with sound on.
    // wheel/scroll/touchmove are added too: some browsers allow them to
    // resume audio, and if not they still retry until a real gesture lands.
    this._firstGestureTypes = [
      'pointerdown',
      'mousedown',
      'mouseup',
      'pointerup',
      'touchstart',
      'touchmove',
      'touchend',
      'click',
      'keydown',
      'wheel',
      'scroll',
    ];
    this._firstGestureTypes.forEach((type) => {
      window.addEventListener(type, this._onFirstGesture, { passive: true });
    });
  }

  _audioRunning() {
    return Boolean(this.audio && this.audio.started && this.audio.ctx && this.audio.ctx.state === 'running');
  }

  _startAudioOnce(type = '') {
    if (!this.audio || !this.audio.supported) return Promise.resolve();
    if (!this.audio.enabled) return Promise.resolve();
    // Retry on later gestures until the context is actually running.
    if (this._audioRunning()) return Promise.resolve();
    // Non-activation events (wheel, scroll, touchmove) can fire in bursts;
    // throttle those retries, but never throttle a real tap or click.
    const passive = type === 'wheel' || type === 'scroll' || type === 'touchmove';
    const now = performance.now();
    if (passive && now - this._audioRetryAt < 160) return Promise.resolve();
    this._audioRetryAt = now;
    this.audioStarted = true;
    // Do not burst past sound cues when audio unlocks mid-story.
    this._syncCueStateForProgress();
    return this.audio
      .start()
      .then(() => {
        this.syncSound();
        this._updateSoundHint();
        // A single soft opening accent for visitors who unlock at the start.
        if (!this._openChimed && this.progress < 0.06 && this._audioRunning()) {
          this._openChimed = true;
          this.audio.chime('open');
        }
      })
      .catch(() => {});
  }

  /** Show a Persian hint on the first screen while sound is still blocked. */
  _updateSoundHint() {
    const hint = this.dom.soundHint;
    if (!hint) return;
    const blocked = Boolean(this.audio && this.audio.supported && this.audio.enabled && !this._audioRunning());
    const visible = blocked && this.ready && !this.isOpen;
    if (visible === this.soundHintVisible) return;
    this.soundHintVisible = visible;
    hint.classList.toggle('is-visible', visible);
  }

  /** Mark already-passed scene cues as fired so they do not replay on unlock. */
  _syncCueStateForProgress() {
    const p = this.progress || 0;
    this.cueState.pomegranate = p >= 0.13;
    this.cueState.transition = p >= 0.4;
    this.cueState.cosmic = p >= 0.56;
    this.cueState.sunrise = p >= 0.845;
  }

  /* ---------------------------------------------------------------------- */
  /* Scroll guidance (persistent corner hint)                               */
  /* ---------------------------------------------------------------------- */

  _scrollToNext() {
    if (!this.ready || this.isOpen) return;
    const p = clamp01(this.progress || 0);
    const waypoints = [0.14, 0.28, 0.48, 0.69, 0.94];
    let target = waypoints.find((point) => point > p + 0.015);
    if (target === undefined) target = 1;
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const top = target >= 1 ? maxScroll : Math.round(maxScroll * target);
    if (Math.abs(window.scrollY - top) < 2) return;
    window.scrollTo({ top, behavior: this.reduced ? 'auto' : 'smooth' });
  }

  /* ---------------------------------------------------------------------- */
  /* Internal page scrolling (fortune reading area)                         */
  /* ---------------------------------------------------------------------- */

  _pageSideAt(clientX) {
    return clientX < window.innerWidth / 2 ? 'left' : 'right';
  }

  _scrollFortunePage(deltaCss, side) {
    if (typeof this.callbacks.onFortuneScroll !== 'function') return false;
    return Boolean(this.callbacks.onFortuneScroll(deltaCss, side));
  }

  _handlePageWheel(event) {
    if (!this.isOpen || event.ctrlKey) return;
    if (event.target && event.target.closest && event.target.closest('.fortune-controls, .topbar, a, button')) return;
    let delta = event.deltaY;
    if (event.deltaMode === 1) delta *= 16;
    else if (event.deltaMode === 2) delta *= window.innerHeight;
    if (!delta) return;
    this._momentum = null;
    const side = this._pageSideAt(event.clientX);
    if (this._scrollFortunePage(delta, side)) event.preventDefault();
  }

  _handlePageTouchStart(event) {
    if (!this.isOpen || !event.touches || event.touches.length !== 1) return;
    const target = event.target;
    if (target && target.closest && target.closest('.fortune-controls, .topbar, a, button')) return;
    const touch = event.touches[0];
    this._momentum = null;
    this._touch = {
      x: touch.clientX,
      y: touch.clientY,
      lastY: touch.clientY,
      lastTime: performance.now(),
      vy: 0,
      side: this._pageSideAt(touch.clientX),
      axis: null,
    };
  }

  _handlePageTouchMove(event) {
    if (!this.isOpen || !this._touch || !event.touches || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - this._touch.x;
    const dy = touch.clientY - this._touch.y;
    if (this._touch.axis === null) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      this._touch.axis = Math.abs(dy) >= Math.abs(dx) ? 'y' : 'x';
    }
    if (this._touch.axis !== 'y') return;
    const step = this._touch.lastY - touch.clientY;
    if (!step) return;

    const now = performance.now();
    const dt = Math.max(1, now - this._touch.lastTime);
    const instantVelocity = (step / dt) * 1000;
    this._touch.vy = this._touch.vy * 0.65 + instantVelocity * 0.35;
    this._touch.lastY = touch.clientY;
    this._touch.lastTime = now;

    // Exact 1:1 finger-to-text movement. No distance multiplier.
    if (this._scrollFortunePage(step, this._touch.side)) {
      event.preventDefault();
    } else {
      // At the page edge: let the normal story scroll continue.
      this._touch = null;
      this._momentum = null;
    }
  }

  _handlePageTouchEnd() {
    if (this.isOpen && this._touch && this._touch.axis === 'y' && !this.reduced) {
      const idle = performance.now() - this._touch.lastTime;
      const velocity = Math.max(-2800, Math.min(2800, this._touch.vy));
      if (idle < 90 && Math.abs(velocity) > 110) {
        this._momentum = { side: this._touch.side, vy: velocity };
      }
    }
    this._touch = null;
  }

  /** Lightweight inertia after a finger lift, flushed by the shared rAF tick. */
  _updateMomentum(dt) {
    if (!this._momentum || !this.isOpen || this.reduced || dt <= 0) return;
    const momentum = this._momentum;
    const step = momentum.vy * dt;
    if (Math.abs(step) > 0.05 && !this._scrollFortunePage(step, momentum.side)) {
      this._momentum = null;
      return;
    }
    momentum.vy *= Math.exp(-dt / 0.32);
    if (Math.abs(momentum.vy) < 24) this._momentum = null;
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
    // Sound is on by default: try to play right away. If the browser's
    // autoplay policy blocks it, the first tap, click, key or scroll unlocks
    // it with sound on, and a Persian hint stays on the first screen.
    if (this.audio && this.audio.enabled) {
      this._startAudioOnce();
    }
    this._updateSoundHint();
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
    this._updateSoundHint();
  }

  _handleSound() {
    if (!this.audio || !this.audio.supported) return;
    const enable = !this.audio.enabled;
    const wasRunning = Boolean(this.audio.started && this.audio.ctx && this.audio.ctx.state === 'running');
    this.audio.setEnabled(enable);
    this.syncSound();
    if (!enable) return;
    // Unmuted: start or resume the sound inside this click gesture.
    if (wasRunning) this.audio.chime('ui');
    this._startAudioOnce();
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

    this.lastDawn = -1;
    this.lastRise = -1;
    this.cueVisible = false;
    window.clearTimeout(this._drawLockTimer);
    this._drawLockTimer = 0;
    window.clearTimeout(this._pageSoundTimer);
    this._pageSoundTimer = 0;
    this.drawLocked = false;
    this._touch = null;
    this._momentum = null;
    this.dom.scrollCue.classList.remove('is-visible');
    this.cornerVisible = false;
    if (this.dom.scrollNext) this.dom.scrollNext.classList.remove('is-visible');
    this.cueState = { pomegranate: false, transition: false, cosmic: false, sunrise: false };
    this.fortuneCount = 0;
    if (this.audio) this.audio.resetEvents();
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
    // Ignore repeated taps while the current opening / page-turn runs, so two
    // fortune animations can never overlap.
    if (this.drawLocked) return;

    const next = pickFortune(this.selectedId, Math.random, this.fortunes);
    if (!next) return;

    const wasOpen = this.isOpen;
    this.selectedId = next.id;
    this.fortune = next;
    this._touch = null;
    this._momentum = null;

    this.drawLocked = true;
    window.clearTimeout(this._drawLockTimer);
    this._drawLockTimer = window.setTimeout(() => {
      this.drawLocked = false;
      this._drawLockTimer = 0;
    }, this.reduced ? 400 : 1450);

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
    if (this.audio) {
      this.fortuneCount += 1;
      if (!wasOpen) this.audio.chime('book');
      // The first reveal and later draws use related but distinct cues.
      this.audio.chime(this.fortuneCount > 1 ? 'fortune2' : 'fortune');
      // Paper page-turn sound synced with the leaf animation in the book:
      // the cover takes ~0.28s to swing open, then the leaf starts turning;
      // on later draws the leaf starts almost at once.
      window.clearTimeout(this._pageSoundTimer);
      this._pageSoundTimer = window.setTimeout(() => {
        this._pageSoundTimer = 0;
        if (this.isOpen && this.audio) this.audio.chime('page');
      }, this.reduced ? 40 : wasOpen ? 90 : 290);
    }
  }

  /** Leave the reading view; the book returns to its closed/overview state. */
  closeFortune() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this._touch = null;
    this._momentum = null;

    document.body.classList.remove('fortune-open');
    this.dom.copy4.classList.remove('is-covered');
    this._setControlsVisible(false);
    this._notifyFortuneClear();

    if (this.audio) this.audio.chime('close');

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

  tick(progress, time) {
    const p = clamp01(progress);
    this.progress = p;
    const { bookReady, scene4End } = this.config.story;

    const now = Number.isFinite(time) ? time : performance.now() / 1000;
    const dt = this._lastTick ? Math.min(0.05, Math.max(0, now - this._lastTick)) : 0;
    this._lastTick = now;
    this._updateMomentum(dt);

    // Dawn layer fades in through Scene 5; the sun lifts from behind the
    // horizon as --rise. Both settle slightly before the very end so the
    // final frame is fully composed.
    const dawn = smootherstep(0.836, 0.966, p);
    if (Math.abs(dawn - this.lastDawn) > 0.0015) {
      this.lastDawn = dawn;
      this.dom.dawn.style.opacity = dawn.toFixed(3);
    }
    const rise = smootherstep(0.848, 0.955, p);
    if (Math.abs(rise - this.lastRise) > 0.0015) {
      this.lastRise = rise;
      this.dom.dawn.style.setProperty('--rise', rise.toFixed(3));
    }

    // Scroll cue only at the very beginning of the journey
    const cueShouldShow = this.ready && p < 0.026 && !this.isOpen;
    if (cueShouldShow !== this.cueVisible) {
      this.cueVisible = cueShouldShow;
      this.dom.scrollCue.classList.toggle('is-visible', cueShouldShow);
    }

    // First-screen hint: touch/scroll to start blocked audio.
    this._updateSoundHint();

    // Persistent corner scroll guidance (hidden in reading view and at the end)
    const cornerShouldShow = this.ready && !this.isOpen && p < 0.965;
    if (cornerShouldShow !== this.cornerVisible) {
      this.cornerVisible = cornerShouldShow;
      if (this.dom.scrollNext) this.dom.scrollNext.classList.toggle('is-visible', cornerShouldShow);
    }

    // Smooth musical arrangement follows the story without moving playback.
    if (this.audio && this.audio.setMood) this.audio.setMood(p);

    // Event-driven scene sound cues with hysteresis (no retrigger on small scrolls)
    this._updateSceneCues(p);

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

  _updateSceneCues(p) {
    const cues = [
      { key: 'pomegranate', at: 0.13, back: 0.09, kind: 'pomegranate' },
      { key: 'transition', at: 0.4, back: 0.36, kind: 'transition' },
      { key: 'cosmic', at: 0.56, back: 0.52, kind: 'cosmic' },
      { key: 'sunrise', at: 0.845, back: 0.81, kind: 'sunrise' },
    ];
    for (const cue of cues) {
      if (p < cue.back) {
        if (this.cueState[cue.key] && this.audio && (cue.kind === 'cosmic' || cue.kind === 'sunrise')) {
          this.audio.fadeLayer(cue.kind, 1.4);
        }
        this.cueState[cue.key] = false;
      } else if (p >= cue.at && !this.cueState[cue.key]) {
        this.cueState[cue.key] = true;
        if (this.audio) this.audio.chime(cue.kind);
      }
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
    if (this.dom.scrollNext) this.dom.scrollNext.removeEventListener('click', this._onScrollNextClick);
    window.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('touchstart', this._onTouchStart);
    window.removeEventListener('touchmove', this._onTouchMove);
    window.removeEventListener('touchend', this._onTouchEnd);
    window.removeEventListener('touchcancel', this._onTouchEnd);
    window.clearTimeout(this._drawLockTimer);
    window.clearTimeout(this._pageSoundTimer);
    (this._firstGestureTypes || []).forEach((type) => {
      window.removeEventListener(type, this._onFirstGesture);
    });
  }
}
