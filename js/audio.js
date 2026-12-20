/**
 * Subtle procedural soundscape built with the Web Audio API.
 * No audio files, no copyrighted music. Nothing is created or played until
 * the visitor presses «آغاز شب», so autoplay policies are respected.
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
    this.sources = [];
    this.started = false;
  }

  /** Must be called from a user gesture (the start button). */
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
      this._applyGain(1.0);
      return true;
    }

    try {
      const ctx = new this.AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(ctx.destination);
      this.master = master;

      // --- Low midnight drone: open fifth with a quiet octave and twelfth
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
      const noiseBuffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
      const channel = noiseBuffer.getChannelData(0);
      let last = 0;
      for (let i = 0; i < channel.length; i += 1) {
        const white = Math.random() * 2 - 1;
        last = (last + 0.02 * white) / 1.02;
        channel[i] = last * 3.2;
      }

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
      this._applyGain(1.6);
      return true;
    } catch (error) {
      this.supported = false;
      this.ctx = null;
      return false;
    }
  }

  _applyGain(smoothing = 0.35) {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    const target = this.enabled ? this.volume : 0.0001;
    const gain = this.master.gain;
    const safeSmoothing = Math.max(0.05, smoothing);
    try {
      gain.cancelScheduledValues(now);
      gain.setTargetAtTime(target, now, safeSmoothing);
    } catch (_) {
      gain.value = target;
    }
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (this.ctx && this.enabled && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._applyGain(0.4);
    return this.enabled;
  }

  toggle() {
    return this.setEnabled(!this.enabled);
  }

  /**
   * Soft interaction chime. Routes through the master gain so it respects mute.
   * kind: 'fortune' | 'open' | 'ui'
   */
  chime(kind = 'ui') {
    if (!this.ctx || !this.enabled || this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const recipes = {
      fortune: { notes: [659.25, 987.77, 1318.51], gap: 0.085, peak: 0.05, decay: 2.3 },
      open: { notes: [392.0, 587.33], gap: 0.11, peak: 0.035, decay: 2.6 },
      ui: { notes: [880.0], gap: 0.0, peak: 0.022, decay: 0.7 },
    };
    const recipe = recipes[kind] || recipes.ui;

    recipe.notes.forEach((frequency, index) => {
      const start = now + index * recipe.gap;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(recipe.peak, start + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + recipe.decay);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(start);
      osc.stop(start + recipe.decay + 0.05);
    });
  }

  dispose() {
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
    this.started = false;
  }
}
