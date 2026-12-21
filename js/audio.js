/**
 * Yalda Night sound design — one authoritative Web Audio graph.
 *
 * Everything audible goes through one master gain and a gentle limiter so the
 * sound toggle mutes the whole experience. Sound is on by default: start() is
 * attempted at load, and if the browser's autoplay policy keeps the context
 * suspended it is resumed on the first click, tap or key press.
 *
 * Music: an original 32-bar score rendered as three synchronized, seamlessly
 * looping stems (bed / pluck / lift). Playback runs on the audio clock and is
 * never tied to scroll position. Scene progress only crossfades stem gains.
 *
 * Effects: original rendered assets (book, page, fortune, sunrise, ...) play
 * through their own bus with a shared convolution reverb. A small procedural
 * fallback keeps working if any file cannot be fetched or decoded.
 *
 * Public surface (unchanged): start(), setEnabled(), toggle(), chime(kind),
 * fadeLayer(name, fade), resetEvents(), dispose(). New: setMood(progress).
 */
const AUDIO_BASE = new URL('../assets/audio/', import.meta.url);
const AUDIO_VERSION = '2';

const STEMS = ['bed', 'pluck', 'lift'];
const STEM_GAINS = { bed: 1.0, pluck: 0.95, lift: 1.0 };
const MUSIC_BUS = 0.85;
const SFX_BUS = 0.9;

// Per-effect mix: [dry gain, reverb send gain, cooldown ms]
const SFX_MIX = {
  open: [0.38, 0.2, 400],
  book: [0.55, 0.2, 350],
  page: [0.42, 0.06, 140],
  fortune: [0.58, 0.3, 450],
  fortune2: [0.54, 0.28, 450],
  pomegranate: [0.48, 0.28, 400],
  transition: [0.52, 0.34, 500],
  sunrise: [0.55, 0.36, 600],
  cosmos: [0.38, 0.4, 500],
  close: [0.4, 0.16, 300],
  ui: [0.28, 0.08, 120],
};

const SFX_KINDS = Object.keys(SFX_MIX);

// Which asset each chime kind uses. 'ui' stays procedural (no file).
const SFX_FILE = {
  open: 'open',
  book: 'book',
  page: 'page',
  fortune: 'fortune',
  fortune2: 'fortune2',
  pomegranate: 'pomegranate',
  transition: 'transition',
  sunrise: 'sunrise',
  cosmos: 'cosmos',
  close: 'close',
  ui: 'ui',
};

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (a, b, p) => {
  const t = clamp01((p - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Musical arrangement targets for the three stems at a story progress. */
function stemLevels(p) {
  const x = clamp01(p);
  return {
    bed: 0.72 + 0.16 * smooth(0.16, 0.5, x) - 0.1 * smooth(0.85, 0.98, x),
    pluck:
      0.3 +
      0.62 * smooth(0.12, 0.27, x) -
      0.28 * smooth(0.37, 0.5, x) +
      0.32 * smooth(0.55, 0.66, x) -
      0.26 * smooth(0.83, 0.92, x),
    lift: 0.9 * smooth(0.38, 0.52, x) - 0.43 * smooth(0.58, 0.7, x) + 0.32 * smooth(0.8, 0.92, x),
  };
}

export class AmbientAudio {
  constructor(config) {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.config = config;
    this.supported = Boolean(AudioCtx);
    this.AudioCtx = AudioCtx || null;
    this.volume = Number(config.sound && config.sound.masterVolume) || 0.72;
    this.enabled = Boolean(config.sound && config.sound.enabledByDefault !== false);
    this.ctx = null;
    this.master = null;
    this.limiter = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.ambienceBus = null;
    this.reverbInput = null;
    this.droneBus = null;
    this.noise = null;
    this.sources = [];
    this.layers = {};
    this.started = false;
    this.starting = false;
    this.disposed = false;
    this.pendingChimes = [];
    this._muteTimer = 0;

    this.mood = 0;
    this.moodSent = -1;
    this.score = {
      loading: false,
      loaded: false,
      failed: false,
      buffers: {},
      sources: {},
      gains: {},
      targets: {},
      startTime: 0,
    };
    this.sfxBuffers = {};
    this.sfxLoading = false;
    this._lastCue = {};
    this._playing = {};
    this._oneShots = new Set();
    this._hiddenSuspended = false;
    this._onVisibility = null;
  }

  /* ------------------------------------------------------------------ */
  /* Lifecycle                                                          */
  /* ------------------------------------------------------------------ */

  /** Must be called from a user gesture. Idempotent. */
  async start() {
    if (!this.supported || this.disposed) return false;

    if (this.started && this.ctx) {
      if (this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch (_) {
          /* silent experience still works */
        }
      }
      this._applyGain(0.4);
      return true;
    }

    if (this.starting) return false;
    this.starting = true;
    try {
      const ctx = new this.AudioCtx();
      this.ctx = ctx;

      // Resume as early as possible, inside the gesture handler.
      const resume = ctx.state === 'suspended' ? ctx.resume().catch(() => {}) : Promise.resolve();

      this._buildGraph(ctx);
      this._bindVisibility();

      this.started = true;
      this.starting = false;
      // Click-free fade-in. If the browser keeps the context suspended (for
      // example after a wheel gesture), sound starts once resume() succeeds.
      this._applyGain(0.55);
      this.setMood(this.mood);

      // Load the score + effects lazily, after the gesture.
      this._loadAssets();

      const pending = this.pendingChimes.splice(0);
      if (pending.length) {
        window.setTimeout(() => {
          if (!this.enabled || this.disposed) return;
          pending.forEach((kind) => this._playChime(kind));
        }, 80);
      }

      await resume;
      if (this.disposed) return false;
      this._applyGain(0.55);
      return true;
    } catch (_) {
      this.supported = false;
      this.ctx = null;
      this.starting = false;
      this.pendingChimes.length = 0;
      return false;
    }
  }

  _buildGraph(ctx) {
    // Master → gentle limiter → speakers
    const master = ctx.createGain();
    master.gain.value = 0.0001;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.knee.value = 14;
    limiter.ratio.value = 3;
    limiter.attack.value = 0.008;
    limiter.release.value = 0.35;

    master.connect(limiter);
    limiter.connect(ctx.destination);
    this.master = master;
    this.limiter = limiter;

    // Buses — every source is routed through one of these.
    const musicBus = ctx.createGain();
    musicBus.gain.value = MUSIC_BUS;
    musicBus.connect(master);
    this.musicBus = musicBus;

    const sfxBus = ctx.createGain();
    sfxBus.gain.value = SFX_BUS;
    sfxBus.connect(master);
    this.sfxBus = sfxBus;

    const ambienceBus = ctx.createGain();
    ambienceBus.gain.value = 0.9;
    ambienceBus.connect(master);
    this.ambienceBus = ambienceBus;

    // Shared soft convolution reverb for the effects.
    const convolver = ctx.createConvolver();
    convolver.buffer = this._impulseBuffer(ctx, 2.4, 3.1);
    const reverbGain = ctx.createGain();
    reverbGain.gain.value = 0.75;
    convolver.connect(reverbGain);
    reverbGain.connect(master);
    this.reverbInput = convolver;

    // Procedural night bed (also the fallback if the score files fail).
    this._buildAmbience(ctx);
  }

  _buildAmbience(ctx) {
    const bus = this.ambienceBus;

    // --- Low midnight drone (open fifth + quiet octave)
    const droneBus = ctx.createGain();
    droneBus.gain.value = 0.2;
    droneBus.connect(bus);
    this.droneBus = droneBus;

    const voices = [
      { freq: 55.0, type: 'sine', gain: 0.13, detune: 0 },
      { freq: 82.41, type: 'sine', gain: 0.06, detune: 3 },
      { freq: 110.0, type: 'triangle', gain: 0.034, detune: -4 },
      { freq: 164.81, type: 'sine', gain: 0.014, detune: 2 },
    ];
    voices.forEach((voice) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = voice.type;
      osc.frequency.value = voice.freq;
      osc.detune.value = voice.detune;
      gain.gain.value = voice.gain;
      osc.connect(gain);
      gain.connect(droneBus);
      osc.start();
      this.sources.push(osc);
    });

    // Very slow breathing of the drone
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.055;
    lfoGain.gain.value = 0.045;
    lfo.connect(lfoGain);
    lfoGain.connect(droneBus.gain);
    lfo.start();
    this.sources.push(lfo);

    const noiseBuffer = this._noiseBuffer(ctx);

    // --- Air: looping brown noise through a soft low-pass
    const air = ctx.createBufferSource();
    air.buffer = noiseBuffer;
    air.loop = true;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'lowpass';
    airFilter.frequency.value = 520;
    airFilter.Q.value = 0.35;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.024;
    air.connect(airFilter);
    airFilter.connect(airGain);
    airGain.connect(bus);
    air.start();
    this.sources.push(air);

    // --- Distant shimmer: band-passed noise, barely there
    const shimmer = ctx.createBufferSource();
    shimmer.buffer = noiseBuffer;
    shimmer.loop = true;
    const shimmerFilter = ctx.createBiquadFilter();
    shimmerFilter.type = 'bandpass';
    shimmerFilter.frequency.value = 2300;
    shimmerFilter.Q.value = 0.7;
    const shimmerGain = ctx.createGain();
    shimmerGain.gain.value = 0.0028;
    shimmer.connect(shimmerFilter);
    shimmerFilter.connect(shimmerGain);
    shimmerGain.connect(bus);
    shimmer.start();
    this.sources.push(shimmer);
  }

  _bindVisibility() {
    if (this._onVisibility) return;
    this._onVisibility = () => {
      if (!this.ctx) return;
      if (document.hidden) {
        if (this.ctx.state === 'running') {
          this._hiddenSuspended = true;
          this.ctx.suspend().catch(() => {});
        }
      } else if (this._hiddenSuspended) {
        this._hiddenSuspended = false;
        if (this.enabled) this.ctx.resume().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', this._onVisibility);
  }

  /* ------------------------------------------------------------------ */
  /* Asset loading                                                      */
  /* ------------------------------------------------------------------ */

  _pickFormat() {
    try {
      const probe = document.createElement('audio');
      if (probe.canPlayType && probe.canPlayType('audio/ogg; codecs="vorbis"')) return 'ogg';
    } catch (_) {
      /* fall through to mp3 */
    }
    return 'mp3';
  }

  _loadBuffer(name) {
    if (!this.ctx) return Promise.reject(new Error('no audio context'));
    const ext = this._format || (this._format = this._pickFormat());
    const url = new URL(`${name}.${ext}`, AUDIO_BASE);
    // Bust stale caches when the sound assets change.
    url.searchParams.set('v', AUDIO_VERSION);
    return fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`audio fetch failed: ${name}`);
        return res.arrayBuffer();
      })
      .then(
        (data) =>
          new Promise((resolve, reject) => {
            let settled = false;
            const ok = (buffer) => {
              if (!settled) {
                settled = true;
                resolve(buffer);
              }
            };
            const fail = (error) => {
              if (!settled) {
                settled = true;
                reject(error || new Error('decode failed'));
              }
            };
            try {
              const p = this.ctx.decodeAudioData(data, ok, fail);
              if (p && typeof p.then === 'function') p.then(ok, fail);
            } catch (error) {
              fail(error);
            }
          })
      );
  }

  _loadAssets() {
    if (this._assetsStarted || !this.ctx) return;
    this._assetsStarted = true;
    this._format = this._pickFormat();

    // Score stems first; play once all three are ready so they stay in sync.
    this.score.loading = true;
    Promise.all(STEMS.map((name) => this._loadBuffer(`score-${name}`).then((buffer) => [name, buffer])))
      .then((entries) => {
        if (this.disposed || !this.ctx) return;
        entries.forEach(([name, buffer]) => {
          this.score.buffers[name] = buffer;
        });
        this.score.loading = false;
        this.score.loaded = true;
        this._startScore();
      })
      .catch(() => {
        // Keep the procedural ambience + effects; the site still works.
        this.score.loading = false;
        this.score.failed = true;
      });

    // Effects (small files) load in parallel; missing ones fall back.
    if (!this.sfxLoading) {
      this.sfxLoading = true;
      SFX_KINDS.forEach((kind) => {
        const file = SFX_FILE[kind];
        this._loadBuffer(`sfx-${file}`)
          .then((buffer) => {
            if (!this.disposed) this.sfxBuffers[kind] = buffer;
          })
          .catch(() => {});
      });
    }
  }

  _startScore() {
    if (!this.ctx || !this.musicBus || this.score.sources.bed) return;
    const ctx = this.ctx;
    const when = ctx.currentTime + 0.08;
    const levels = stemLevels(this.mood);

    STEMS.forEach((name) => {
      const buffer = this.score.buffers[name];
      if (!buffer) return;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.loopStart = 0;
      src.loopEnd = buffer.duration;

      const gain = ctx.createGain();
      const target = Math.max(0.0002, levels[name] * STEM_GAINS[name]);
      gain.gain.setValueAtTime(0.0001, when);
      // Long, click-free fade-in of the score under the ambience.
      gain.gain.exponentialRampToValueAtTime(target, when + 3.2);

      src.connect(gain);
      gain.connect(this.musicBus);
      src.start(when);

      this.score.sources[name] = src;
      this.score.gains[name] = gain;
      this.score.targets[name] = levels[name];
    });
    this.score.startTime = when;

    // The score takes over the night bed; keep only a trace of the ambience.
    if (this.ambienceBus) {
      try {
        this.ambienceBus.gain.setTargetAtTime(0.32, ctx.currentTime, 1.6);
      } catch (_) {
        this.ambienceBus.gain.value = 0.32;
      }
    }
  }

  _impulseBuffer(ctx, seconds = 2.4, decay = 3.0) {
    const length = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i += 1) {
        const t = i / length;
        const env = Math.pow(1 - t, decay) * Math.min(1, i / (0.008 * ctx.sampleRate));
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);
        data[i] = lp * env;
      }
    }
    return buffer;
  }

  _noiseBuffer(ctx = this.ctx) {
    if (this.noise && this.noise.sampleRate === ctx.sampleRate) return this.noise;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const channel = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < channel.length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      channel[i] = last * 3.2;
    }
    this.noise = buffer;
    return buffer;
  }

  /* ------------------------------------------------------------------ */
  /* Scene mood (gain automation only — never moves the play position)  */
  /* ------------------------------------------------------------------ */

  /** Smoothly adapt the musical arrangement to story progress (0..1). */
  setMood(progress) {
    const p = clamp01(Number(progress) || 0);
    this.mood = p;
    if (!this.ctx || !this.score.sources.bed) return;
    // Skip tiny frame-to-frame changes to avoid scheduling work every frame.
    if (this.moodSent >= 0 && Math.abs(p - this.moodSent) < 0.0025) return;
    this.moodSent = p;

    const levels = stemLevels(p);
    const now = this.ctx.currentTime;
    STEMS.forEach((name) => {
      const gain = this.score.gains[name];
      if (!gain) return;
      const target = levels[name];
      if (Math.abs(target - (this.score.targets[name] ?? -1)) < 0.008) return;
      this.score.targets[name] = target;
      try {
        gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(Math.max(0.0002, target * STEM_GAINS[name]), now, 0.7);
      } catch (_) {
        gain.gain.value = Math.max(0.0002, target * STEM_GAINS[name]);
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* Master gain / mute                                                 */
  /* ------------------------------------------------------------------ */

  _applyGain(smoothing = 0.35) {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const target = this.enabled ? this.volume : 0.0001;
    const gain = this.master.gain;
    const safeSmoothing = Math.max(0.03, smoothing);
    try {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(target, now, safeSmoothing);
    } catch (_) {
      gain.value = target;
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    window.clearTimeout(this._muteTimer);
    this._muteTimer = 0;

    if (!this.ctx) return this.enabled;

    if (this.enabled) {
      this._hiddenSuspended = false;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this._applyGain(0.35);
    } else {
      // Silence everything quickly, then suspend to save CPU. Position is kept.
      this._applyGain(0.04);
      this._muteTimer = window.setTimeout(() => {
        this._muteTimer = 0;
        if (this.ctx && !this.enabled && this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      }, 180);
    }
    return this.enabled;
  }

  toggle() {
    return this.setEnabled(!this.enabled);
  }

  /** True when a one-shot or layer can safely sound right now. */
  _live() {
    return Boolean(this.ctx && this.enabled && this.ctx.state === 'running' && this.master);
  }

  /* ------------------------------------------------------------------ */
  /* Effects                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * Play an event sound. Routes through the master gain so it respects mute.
   * kind: 'fortune' | 'fortune2' | 'open' | 'ui' | 'pomegranate' | 'transition' |
   *       'cosmic' | 'book' | 'page' | 'sunrise' | 'close'
   */
  chime(kind = 'ui') {
    if (!this._live()) {
      // A cue fired during the first gesture's unlock is queued briefly so it
      // is not lost (for example, the first «گرفتن فال» press).
      if (this.starting && this.enabled && this.pendingChimes.length < 6) {
        this.pendingChimes.push(kind);
      }
      return;
    }
    this._playChime(kind);
  }

  _playChime(kind = 'ui') {
    if (!this._live()) return;

    // Cooldown + duplicate guard for one-shots.
    const mix = SFX_MIX[kind];
    if (mix) {
      const nowMs = performance.now();
      if (this._playing[kind]) return;
      if (nowMs - (this._lastCue[kind] || 0) < mix[2]) return;
      this._lastCue[kind] = nowMs;
    }

    const buffer = this.sfxBuffers[kind];
    if (buffer && mix) {
      this._playBuffer(kind, buffer, mix);
      return;
    }

    // Procedural fallback (also used for 'ui' and before files are loaded).
    switch (kind) {
      case 'fortune':
      case 'fortune2':
        // Elegant completion: three soft rising partials.
        if (kind === 'fortune2') {
          this._notes([659.25, 880.0, 1174.66], 0.085, 0.04, 2.2, 'sine');
        } else {
          this._notes([587.33, 880.0, 1174.66], 0.09, 0.042, 2.4, 'sine');
          this._notes([293.66], 0, 0.018, 2.0, 'triangle');
        }
        break;
      case 'open':
        this._notes([392.0, 587.33], 0.11, 0.03, 2.4, 'sine');
        break;
      case 'book':
        this._noiseGesture({ start: 0, duration: 0.75, peak: 0.03, from: 280, to: 760, q: 0.7, attack: 0.16 });
        this._notes([146.83, 220.0], 0.06, 0.024, 1.6, 'sine');
        break;
      case 'page':
        this._noiseGesture({ start: 0, duration: 0.5, peak: 0.032, from: 1100, to: 2600, q: 0.9, attack: 0.05 });
        this._noiseGesture({ start: 0.08, duration: 0.42, peak: 0.018, from: 1900, to: 900, q: 0.8, attack: 0.06 });
        break;
      case 'pomegranate':
        this._notes([174.61, 261.63], 0.07, 0.026, 1.9, 'sine');
        this._noiseGesture({ start: 0, duration: 1.1, peak: 0.014, from: 520, to: 1400, q: 0.6, attack: 0.3 });
        break;
      case 'transition':
        this._noiseGesture({ start: 0, duration: 1.4, peak: 0.018, from: 900, to: 4200, q: 0.7, attack: 0.35 });
        this._notes([783.99, 1174.66, 1567.98, 2093.0], 0.11, 0.024, 2.8, 'sine');
        break;
      case 'cosmic':
        this._startLayer('cosmic', {
          frequencies: [73.42, 110.0, 146.83, 220.0],
          types: ['sine', 'sine', 'triangle', 'sine'],
          gains: [0.05, 0.036, 0.018, 0.01],
          attack: 4.0,
          level: 1,
          filterFreq: 620,
          detune: 4,
        });
        break;
      case 'sunrise':
        this._startLayer('sunrise', {
          frequencies: [146.83, 185.0, 220.0, 293.66, 369.99],
          types: ['sine', 'triangle', 'sine', 'sine', 'triangle'],
          gains: [0.045, 0.024, 0.03, 0.02, 0.011],
          attack: 5.5,
          level: 1,
          filterFreq: 860,
          detune: 3,
        });
        break;
      case 'close':
        this._notes([293.66, 220.0], 0.08, 0.02, 1.0, 'sine');
        break;
      case 'ui':
      default:
        this._notes([880.0], 0, 0.018, 0.6, 'sine');
        break;
    }
  }

  _playBuffer(kind, buffer, mix) {
    const ctx = this.ctx;
    const now = ctx.currentTime + 0.005;
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const dry = ctx.createGain();
    dry.gain.value = mix[0];
    src.connect(dry);
    dry.connect(this.sfxBus);

    let send = null;
    if (mix[1] > 0 && this.reverbInput) {
      send = ctx.createGain();
      send.gain.value = mix[1];
      src.connect(send);
      send.connect(this.reverbInput);
    }

    this._playing[kind] = true;
    this._oneShots.add(src);
    src.onended = () => {
      src.onended = null;
      this._playing[kind] = false;
      this._oneShots.delete(src);
      try {
        src.disconnect();
        dry.disconnect();
        if (send) send.disconnect();
      } catch (_) {
        /* already disconnected */
      }
    };
    src.start(now);
  }

  /** Soft multi-note chime through the master gain (respects mute). */
  _notes(notes, gap, peak, decay, type = 'sine', startOffset = 0) {
    if (!this._live()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + startOffset;
    notes.forEach((frequency, index) => {
      const start = now + index * gap;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + decay);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(start);
      osc.stop(start + decay + 0.05);
      osc.onended = () => {
        try {
          osc.disconnect();
          gain.disconnect();
        } catch (_) {
          /* already disconnected */
        }
      };
    });
  }

  /** Short filtered-noise gesture (fallback paper, whoosh, air). */
  _noiseGesture({ start = 0, duration = 0.4, peak = 0.03, from = 800, to = 800, q = 0.8, attack = 0.04 }) {
    if (!this._live()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime + start;
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer();
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(60, to), now + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start(now);
    src.stop(now + duration + 0.05);
    src.onended = () => {
      try {
        src.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch (_) {
        /* already disconnected */
      }
    };
  }

  /** Fallback ambient layer (used only if the score files did not load). */
  _startLayer(name, { frequencies, types, gains, attack = 3.0, level = 1, filterFreq = 0, detune = 0 }) {
    if (!this.ctx || !this.master) return;
    const existing = this.layers[name];
    if (existing) {
      if (this.enabled) {
        const now = this.ctx.currentTime;
        existing.target = 0.5;
        try {
          existing.gain.gain.cancelScheduledValues(now);
          existing.gain.gain.setTargetAtTime(0.5, now, 1.2);
        } catch (_) {
          existing.gain.gain.value = 0.5;
        }
      }
      return;
    }

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, now);
    bus.connect(this.master);

    let output = bus;
    if (filterFreq > 0) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = filterFreq;
      filter.Q.value = 0.4;
      filter.connect(bus);
      output = filter;
    }

    const layerSources = [];
    frequencies.forEach((frequency, index) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = (types && types[index]) || 'sine';
      osc.frequency.value = frequency;
      osc.detune.value = detune * (index % 2 === 0 ? 1 : -1);
      g.gain.value = (gains && gains[index]) || 0.02;
      osc.connect(g);
      g.connect(output);
      osc.start(now);
      layerSources.push(osc);
    });

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 0.06;
    lfo.connect(lfoGain);
    lfoGain.connect(bus.gain);
    lfo.start(now);
    layerSources.push(lfo);

    const target = 0.5 * level;
    bus.gain.exponentialRampToValueAtTime(Math.max(0.0002, target), now + attack);

    this.layers[name] = { gain: bus, sources: layerSources, target };
  }

  /** Fade and remove one ambient layer without affecting the others. */
  fadeLayer(name, fade = 1.2) {
    if (!this.ctx) return;
    const layer = this.layers[name];
    if (!layer) return;
    delete this.layers[name];
    const now = this.ctx.currentTime;
    try {
      layer.gain.gain.cancelScheduledValues(now);
      layer.gain.gain.setTargetAtTime(0.0001, now, Math.max(0.1, fade / 4));
    } catch (_) {
      /* ignore */
    }
    window.setTimeout(() => {
      layer.sources.forEach((source) => {
        try {
          source.stop();
          source.disconnect();
        } catch (_) {
          /* already stopped */
        }
      });
      try {
        layer.gain.disconnect();
      } catch (_) {
        /* already disconnected */
      }
    }, fade * 1000 + 120);
  }

  _stopLayers(fade = 1.2) {
    Object.keys(this.layers).forEach((name) => this.fadeLayer(name, fade));
  }

  /** Fade out transient event sounds when the story restarts. */
  resetEvents() {
    this.pendingChimes.length = 0;
    this._lastCue = {};
    this._stopOneShots();
    this._stopLayers(1.0);
    this.moodSent = -1;
    this.setMood(0);
  }

  _stopOneShots() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this._oneShots.forEach((src) => {
      try {
        // Short fade on the source's gain would require holding it; a quick
        // stop is enough for the quiet, short-lived effects.
        src.stop(now + 0.06);
      } catch (_) {
        /* already stopped */
      }
    });
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this._muteTimer);
    this._muteTimer = 0;
    this.starting = false;
    this.pendingChimes.length = 0;
    if (this._onVisibility) {
      document.removeEventListener('visibilitychange', this._onVisibility);
      this._onVisibility = null;
    }
    this._stopLayers(0.25);
    this._oneShots.forEach((src) => {
      try {
        src.stop();
      } catch (_) {
        /* already stopped */
      }
    });
    this._oneShots.clear();
    Object.values(this.score.sources).forEach((src) => {
      try {
        src.stop();
      } catch (_) {
        /* already stopped */
      }
    });
    this.score.sources = {};
    this.score.gains = {};
    this.sources.forEach((source) => {
      try {
        source.stop();
      } catch (_) {
        /* source may already be stopped */
      }
    });
    this.sources = [];
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.master = null;
    this.limiter = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.ambienceBus = null;
    this.reverbInput = null;
    this.noise = null;
    this.layers = {};
    this.score.buffers = {};
    this.sfxBuffers = {};
    this.started = false;
  }
}
