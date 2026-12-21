/**
 * Event-driven procedural sound design built with the Web Audio API.
 * No audio files, no copyrighted music. Nothing is created or played until
 * the visitor makes an explicit gesture, so autoplay policies are respected.
 *
 * Sound events:
 *   start()            opening night atmosphere (drone + air + distant shimmer)
 *   chime('pomegranate')  organic, delicate cue when the pomegranate takes focus
 *   chime('transition')   seed-to-star shimmer
 *   chime('cosmic')       restrained cosmic depth layer
 *   chime('book')         cover opening
 *   chime('page')         paper page turn
 *   chime('fortune')      fortune selection
 *   chime('sunrise')      gradual warm sunrise pad
 *   chime('ui')           small UI tick
 *
 * All sounds route through one master gain so mute is immediate. Layers are
 * created once, reused, and cleaned up on replay/dispose.
 */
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
    this.droneBus = null;
    this.noise = null;
    this.sources = [];
    this.layers = {};
    this.started = false;
    this.starting = false;
    this.pendingChimes = [];
    this._muteTimer = 0;
  }

  /** Must be called from a user gesture. */
  async start() {
    if (!this.supported) return false;

    if (this.started && this.ctx) {
      if (this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch (_) {
          /* ignore — the experience still works silently */
        }
      }
      this._applyGain(0.5);
      return true;
    }

    this.starting = true;
    try {
      const ctx = new this.AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(ctx.destination);
      this.master = master;

      // --- Opening atmosphere: low midnight drone (open fifth + quiet octave)
      const droneBus = ctx.createGain();
      droneBus.gain.value = 0.2;
      droneBus.connect(master);
      this.droneBus = droneBus;

      const voices = [
        { freq: 55.0, type: 'sine', gain: 0.13, detune: 0 },
        { freq: 82.41, type: 'sine', gain: 0.072, detune: 3 },
        { freq: 110.0, type: 'triangle', gain: 0.034, detune: -4 },
        { freq: 164.81, type: 'sine', gain: 0.016, detune: 2 },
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

      // --- Air: looping brown noise through a soft low-pass
      const noiseBuffer = this._noiseBuffer(ctx);

      const air = ctx.createBufferSource();
      air.buffer = noiseBuffer;
      air.loop = true;
      const airFilter = ctx.createBiquadFilter();
      airFilter.type = 'lowpass';
      airFilter.frequency.value = 520;
      airFilter.Q.value = 0.35;
      const airGain = ctx.createGain();
      airGain.gain.value = 0.03;
      air.connect(airFilter);
      airFilter.connect(airGain);
      airGain.connect(master);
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
      shimmerGain.gain.value = 0.0035;
      shimmer.connect(shimmerFilter);
      shimmerFilter.connect(shimmerGain);
      shimmerGain.connect(master);
      shimmer.start();
      this.sources.push(shimmer);

      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch (_) {
          /* stay silent if the browser still blocks audio */
        }
      }

      this.started = true;
      this.starting = false;
      // Quick, click-free fade-in so an opening cue is audible.
      this._applyGain(0.45);
      const pending = this.pendingChimes.splice(0);
      if (pending.length) {
        window.setTimeout(() => {
          if (!this.enabled) return;
          pending.forEach((kind) => this._playChime(kind));
        }, 60);
      }
      return true;
    } catch (error) {
      this.supported = false;
      this.ctx = null;
      this.starting = false;
      this.pendingChimes.length = 0;
      return false;
    }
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
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      this._applyGain(0.35);
    } else {
      // Silence the whole experience immediately, then suspend to save CPU.
      this._applyGain(0.045);
      this._muteTimer = window.setTimeout(() => {
        this._muteTimer = 0;
        if (this.ctx && !this.enabled && this.ctx.state === 'running') {
          this.ctx.suspend().catch(() => {});
        }
      }, 160);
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

  /** Short filtered-noise gesture (paper, whoosh, air). */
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

  /** One shared ambient layer, created at most once and faded in slowly. */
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

    // Slow breathing so the pad never feels static.
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 0.06;
    lfo.connect(lfoGain);
    lfoGain.connect(bus.gain);
    lfo.start(now);
    layerSources.push(lfo);

    // Gradual, warm fade-in (no abrupt crescendo).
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

  /** Fade out event layers when the story restarts. */
  resetEvents() {
    this.pendingChimes.length = 0;
    this._stopLayers(1.0);
  }

  /**
   * Play an event sound. Routes through the master gain so it respects mute.
   * kind: 'fortune' | 'open' | 'ui' | 'pomegranate' | 'transition' |
   *       'cosmic' | 'book' | 'page' | 'sunrise'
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
    switch (kind) {
      case 'fortune':
        // Elegant, satisfying completion: three soft rising partials.
        this._notes([587.33, 880.0, 1174.66], 0.09, 0.042, 2.4, 'sine');
        this._notes([293.66], 0, 0.018, 2.0, 'triangle');
        break;
      case 'open':
        this._notes([392.0, 587.33], 0.11, 0.032, 2.4, 'sine');
        break;
      case 'book':
        // Soft leather cover opening: low breath + faint low tone.
        this._noiseGesture({ start: 0, duration: 0.75, peak: 0.03, from: 280, to: 760, q: 0.7, attack: 0.16 });
        this._notes([146.83, 220.0], 0.06, 0.024, 1.6, 'sine');
        break;
      case 'page':
        // Paper leaf turning: airy band-passed sweep synced with the page turn.
        this._noiseGesture({ start: 0, duration: 0.5, peak: 0.036, from: 1200, to: 2900, q: 0.9, attack: 0.05 });
        this._noiseGesture({ start: 0.08, duration: 0.42, peak: 0.02, from: 1900, to: 900, q: 0.8, attack: 0.06 });
        break;
      case 'pomegranate':
        // Delicate organic bloom: soft low fifth + breath, no pop.
        this._notes([174.61, 261.63], 0.07, 0.028, 1.9, 'sine');
        this._noiseGesture({ start: 0, duration: 1.1, peak: 0.016, from: 520, to: 1400, q: 0.6, attack: 0.3 });
        break;
      case 'transition':
        // Seed-to-star: airy upward shimmer with a gentle rise.
        this._noiseGesture({ start: 0, duration: 1.4, peak: 0.02, from: 900, to: 4200, q: 0.7, attack: 0.35 });
        this._notes([783.99, 1174.66, 1567.98, 2093.0], 0.11, 0.026, 2.8, 'sine');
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
        // Warm, slow chord that supports the closing shot (no loud crescendo).
        this._startLayer('sunrise', {
          frequencies: [146.83, 185.0, 220.0, 293.66, 369.99],
          types: ['sine', 'triangle', 'sine', 'sine', 'triangle'],
          gains: [0.05, 0.026, 0.034, 0.022, 0.012],
          attack: 5.5,
          level: 1,
          filterFreq: 860,
          detune: 3,
        });
        break;
      case 'ui':
      default:
        this._notes([880.0], 0, 0.02, 0.65, 'sine');
        break;
    }
  }

  dispose() {
    window.clearTimeout(this._muteTimer);
    this._muteTimer = 0;
    this.starting = false;
    this.pendingChimes.length = 0;
    this._stopLayers(0.25);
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
    this.noise = null;
    this.layers = {};
    this.started = false;
  }
}
