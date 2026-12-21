#!/usr/bin/env python3
"""
Original Yalda Night sound design generator.

Creates all files in assets/audio/ from scratch (no samples, no downloads):

  score-bed / score-pluck / score-lift : three synchronized 32-bar stems at
      72 BPM in Dastgah-e Shur on D (tar/setar, santur, ney, daf, strings,
      night air and crickets). All stems have the same loop length and are
      wrap-folded so every loop point is click-free.
  sfx-* : short effects tied to the site's scenes:
      open (entry), book (book opens), page (paper turn), fortune/fortune2
      (poem reveal), pomegranate (Yalda fruit splits), transition (scene
      change), cosmos (night sky), sunrise (dawn), close (reading view closes),
      ui (soft tap).

Usage:  python3 tools/generate_audio.py [--only score|sfx|all]
Requires numpy, scipy, ffmpeg (libvorbis + libmp3lame).
"""
import argparse
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy import signal

SR = 44100
BPM = 72.0
BEAT = 60.0 / BPM
BAR = 4.0 * BEAT
BARS = 32
LOOP_S = BARS * BAR  # 106.6667 s
N_LOOP = int(round(LOOP_S * SR))

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "audio"
OUT.mkdir(parents=True, exist_ok=True)

rng = np.random.default_rng(1405)


# --------------------------------------------------------------------------
# Small helpers
# --------------------------------------------------------------------------

def mtof(m):
    return 440.0 * 2.0 ** ((m - 69.0) / 12.0)


def n_of(dur):
    return max(1, int(round(dur * SR)))


def bandnoise(n, lo, hi, order=2):
    lo = float(max(20.0, lo))
    hi = float(min(SR * 0.45, max(lo * 1.05, hi)))
    sos = signal.butter(order, [lo, hi], btype="band", fs=SR, output="sos")
    return signal.sosfilt(sos, rng.standard_normal(n))


def lowpass(x, fc, order=2):
    sos = signal.butter(order, fc, btype="low", fs=SR, output="sos")
    return signal.sosfilt(sos, x)


def fade_edges(x, fin=0.004, fout=0.04):
    n = len(x)
    fi = min(n // 2, max(1, int(fin * SR)))
    fo = min(n // 2, max(1, int(fout * SR)))
    y = x.copy()
    y[:fi] *= np.linspace(0.0, 1.0, fi) ** 1.0
    y[n - fo:] *= np.linspace(1.0, 0.0, fo) ** 1.0
    return y


def pan_to_stereo(sig, pan=0.0):
    p = float(np.clip(pan, -1.0, 1.0))
    gl = np.cos((p + 1.0) * np.pi / 4.0)
    gr = np.sin((p + 1.0) * np.pi / 4.0)
    return np.stack([sig * gl, sig * gr])


def make_ir(dur=2.6, decay=4.2, predelay=0.018, lp=4600):
    n = n_of(dur)
    t = np.arange(n) / SR
    sos = signal.butter(2, lp, btype="low", fs=SR, output="sos")
    ir = np.zeros((2, n))
    for ch in range(2):
        nz = signal.sosfilt(sos, rng.standard_normal(n))
        env = np.exp(-t / dur * decay) * (1.0 - np.exp(-t / 0.012))
        # a few quiet early reflections for depth
        for delay, gain in ((0.023, 0.35), (0.041, 0.22), (0.067, 0.15)):
            i = int((delay + ch * 0.004) * SR)
            if i < n:
                env[i] += gain * 8.0
        ir[ch] = nz * env
    pd = n_of(predelay)
    ir = np.concatenate([np.zeros((2, pd)), ir], axis=1)
    ir /= np.sqrt(np.sum(ir ** 2, axis=1, keepdims=True)) + 1e-9
    return ir


def convolve_reverb(stereo, ir, amount):
    if amount <= 0:
        return stereo
    n = stereo.shape[1]
    wet = np.zeros_like(stereo)
    for ch in range(2):
        wet[ch] = signal.fftconvolve(stereo[ch], ir[ch])[:n]
    return stereo + amount * wet


# --------------------------------------------------------------------------
# Instruments (mono signals)
# --------------------------------------------------------------------------

def setar(freq, amp=1.0, dur=None, bright=0.8, metal=0.4, vib=0.0):
    tau0 = 0.8 * (220.0 / freq) ** 0.34
    if dur is None:
        dur = min(6.0, tau0 * 4.6)
    n = n_of(dur)
    t = np.arange(n) / SR
    out = np.zeros(n)
    n_h = max(4, min(14, int(9500 // max(freq, 40))))
    for k in range(1, n_h + 1):
        fk = freq * k * (1.0 + 0.00028 * k * k)
        if fk > SR * 0.45:
            break
        a = 1.0 / (k ** (1.15 + (1.0 - bright) * 0.35))
        if k > 1:
            a *= metal + 0.5
        tau = tau0 / (1.0 + 0.45 * (k - 1))
        env = (1.0 - np.exp(-t / 0.0022)) * np.exp(-t / tau)
        out += a * env * np.sin(2.0 * np.pi * fk * t + rng.uniform(0.0, 0.6))
    # pluck transient (fingernail on metal string)
    nz = bandnoise(n, min(2800, freq * 7), min(10500, freq * 16), order=1)
    out += 0.11 * nz * np.exp(-t / 0.0055)
    # body resonance an octave below
    out += 0.09 * np.sin(2.0 * np.pi * freq * 0.5 * t) * np.exp(-t / (tau0 * 0.8)) * (1.0 - np.exp(-t / 0.004))
    if vib > 0:
        out *= 1.0 + 0.06 * np.sin(2.0 * np.pi * vib * t)
    return fade_edges(out * amp, 0.0008, 0.03)


def santur(freq, amp=1.0, dur=None):
    tau0 = 1.25 * (220.0 / freq) ** 0.3
    if dur is None:
        dur = min(7.0, tau0 * 4.2)
    n = n_of(dur)
    t = np.arange(n) / SR
    out = np.zeros(n)
    # three strings per note (slightly detuned) -> shimmering beating
    for det in (-0.0028, 0.0, 0.0031):
        f = freq * (1.0 + det)
        for k, ka in ((1, 1.0), (2, 0.5), (3, 0.34), (4, 0.2), (5, 0.12), (6, 0.07), (7, 0.04)):
            fk = f * k * (1.0 + 0.00018 * k * k)
            if fk > SR * 0.45:
                continue
            tau = tau0 * 0.8 / (1.0 + 0.35 * (k - 1))
            out += (ka / 3.0) * (1.0 - np.exp(-t / 0.0018)) * np.exp(-t / tau) * np.sin(
                2.0 * np.pi * fk * t + rng.uniform(0.0, 2.0 * np.pi)
            )
    click = bandnoise(n, max(1200, freq * 4), min(12000, freq * 14), order=1)
    out += 0.065 * click * np.exp(-t / 0.005)
    return fade_edges(out * amp, 0.0008, 0.04)


def ney(freq, dur, amp=1.0, vib=4.6, vib_depth=0.006, scoop=0.022, glide_to=None):
    n = n_of(dur)
    t = np.arange(n) / SR
    vib_env = np.clip((t - 0.25) / 0.7, 0.0, 1.0)
    if glide_to is not None:
        k = np.clip(t / max(dur * 0.55, 0.05), 0.0, 1.0)
        k = k * k * (3.0 - 2.0 * k)
        base = freq + (glide_to - freq) * k
    else:
        base = np.full(n, float(freq))
    inst_f = base * (
        1.0
        - scoop * np.exp(-t / 0.07)
        + vib_depth * vib_env * np.sin(2.0 * np.pi * vib * t + rng.uniform(0.0, 6.0))
    )
    phase = 2.0 * np.pi * np.cumsum(inst_f) / SR
    sig = (
        np.sin(phase)
        + 0.42 * np.sin(2.0 * phase)
        + 0.16 * np.sin(3.0 * phase)
        + 0.07 * np.sin(4.0 * phase)
        + 0.03 * np.sin(5.0 * phase)
    )
    nz = bandnoise(n, max(400.0, freq * 2.0), min(9000.0, freq * 7.0), order=1)
    sig = sig + 0.14 * nz
    att = np.clip(t / 0.15, 0.0, 1.0) ** 1.25
    rel = np.clip((dur - t) / 0.32, 0.0, 1.0) ** 1.4
    swell = 0.85 + 0.15 * np.sin(2.0 * np.pi * 0.21 * t + rng.uniform(0.0, 6.0))
    return fade_edges(sig * att * rel * swell * amp, 0.01, 0.02)


def strings(freq, dur, amp=1.0, attack=1.3, release=1.6, cutoff=2000.0, voices=3):
    n = n_of(dur)
    t = np.arange(n) / SR
    out = np.zeros(n)
    for v in range(voices):
        det = (v - (voices - 1) / 2.0) * 0.0048
        f = freq * (1.0 + det)
        ph0 = rng.uniform(0.0, 2.0 * np.pi)
        for k in range(1, 16):
            fk = f * k
            if fk > min(cutoff * 2.4, SR * 0.45):
                break
            ka = (1.0 / k) / (1.0 + (fk / cutoff) ** 2)
            out += (ka / voices) * np.sin(2.0 * np.pi * fk * t + ph0 * k + rng.uniform(-0.2, 0.2))
    att = np.clip(t / attack, 0.0, 1.0)
    att = att * att * (3.0 - 2.0 * att)
    rel = np.clip((dur - t) / release, 0.0, 1.0)
    rel = rel * rel * (3.0 - 2.0 * rel)
    trem = 0.9 + 0.1 * np.sin(2.0 * np.pi * 0.17 * t + rng.uniform(0.0, 6.0))
    return out * att * rel * trem * amp


def daf(amp=1.0, pitch=78.0, jingle=0.7, dur=0.5):
    n = n_of(dur)
    t = np.arange(n) / SR
    f = pitch * (1.0 + 0.8 * np.exp(-t / 0.03))
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    low = np.sin(ph) * np.exp(-t / 0.11) * (1.0 - np.exp(-t / 0.002))
    thump = bandnoise(n, 40.0, 320.0, order=1) * np.exp(-t / 0.05) * 0.5
    jing = bandnoise(n, 4200.0, 11000.0, order=1) * np.exp(-t / 0.075) * 0.35 * jingle
    return fade_edges((low * 0.9 + thump + jing) * amp, 0.0008, 0.03)


def tombak(amp=1.0, pitch=118.0, dur=0.32):
    n = n_of(dur)
    t = np.arange(n) / SR
    f = pitch * (1.0 + 0.55 * np.exp(-t / 0.025))
    ph = 2.0 * np.pi * np.cumsum(f) / SR
    low = np.sin(ph) * np.exp(-t / 0.085) * (1.0 - np.exp(-t / 0.0015))
    slap = bandnoise(n, 1700.0, 5200.0, order=1) * np.exp(-t / 0.012) * 0.22
    return fade_edges((low + slap) * amp, 0.0008, 0.02)


def bowl(freq, dur, amp=1.0, decay=1.0, partials=(1.0, 2.02, 2.76, 4.07, 5.4, 8.9)):
    n = n_of(dur)
    t = np.arange(n) / SR
    out = np.zeros(n)
    gains = (1.0, 0.5, 0.42, 0.22, 0.15, 0.08)
    for i, r in enumerate(partials):
        fk = freq * r
        if fk > SR * 0.45:
            continue
        tau = decay / (1.0 + 0.55 * i)
        out += (gains[i] / (1.0 + 0.4 * i)) * (1.0 - np.exp(-t / 0.004)) * np.exp(-t / tau) * np.sin(
            2.0 * np.pi * fk * t + rng.uniform(0.0, 2.0 * np.pi)
        )
    return fade_edges(out * amp, 0.002, 0.08)


def noise_sweep(dur, f0, f1, amp=1.0, oct_band=0.95, env="bell", peak=0.55):
    n = n_of(dur)
    t = np.arange(n) / SR
    x = rng.standard_normal(n)
    f_lo = max(30.0, min(f0, f1))
    f_hi = max(f_lo * 1.1, max(f0, f1))
    centers = np.geomspace(f_lo, f_hi, 7)
    logf = np.log(f0) + (np.log(f1) - np.log(f0)) * np.clip(t / dur, 0.0, 1.0)
    out = np.zeros(n)
    for c in centers:
        lo = c / (2.0 ** (oct_band / 2.0))
        hi = min(SR * 0.45, c * (2.0 ** (oct_band / 2.0)))
        sos = signal.butter(1, [max(20.0, lo), max(lo * 1.05, hi)], btype="band", fs=SR, output="sos")
        b = signal.sosfilt(sos, x)
        w = np.exp(-0.5 * ((logf - np.log(c)) / (oct_band * 0.62)) ** 2)
        out += b * w
    if env == "bell":
        e = np.clip(t / (dur * 0.4), 0.0, 1.0) ** 1.5 * np.clip((dur - t) / (dur * 0.6), 0.0, 1.0) ** 1.5
    elif env == "swell":
        e = np.clip(t / (dur * 0.7), 0.0, 1.0) ** 2.0 * np.clip((dur - t) / (dur * 0.3), 0.0, 1.0)
    else:
        e = np.ones(n)
    return fade_edges(out * e * amp, 0.012, 0.03)


def cricket(dur, freq=4300.0, amp=0.04, rate=27.0):
    n = n_of(dur)
    t = np.arange(n) / SR
    carrier = np.sin(2.0 * np.pi * freq * t + 0.4 * np.sin(2.0 * np.pi * (freq * 0.02) * t))
    pulses = np.clip(np.sin(2.0 * np.pi * rate * t), 0.0, 1.0) ** 6
    env = np.clip(t / 0.02, 0.0, 1.0) * np.clip((dur - t) / 0.05, 0.0, 1.0)
    return carrier * pulses * env * amp


def bird(amp=0.1, chirps=None, low=2300.0, high=3300.0):
    parts = []
    count = chirps or int(rng.integers(2, 4))
    for _ in range(count):
        d = rng.uniform(0.045, 0.11)
        n = n_of(d)
        t = np.arange(n) / SR
        f0 = rng.uniform(low, high)
        f1 = f0 * rng.uniform(1.25, 1.7)
        ph = 2.0 * np.pi * (f0 * t + (f1 - f0) * t * t / (2.0 * d))
        s = np.sin(ph) * np.sin(np.pi * t / d) ** 1.2
        parts.append(s)
        parts.append(np.zeros(n_of(rng.uniform(0.02, 0.06))))
    return np.concatenate(parts) * amp


# --------------------------------------------------------------------------
# Score composition: 32 bars, Dastgah-e Shur on D
# --------------------------------------------------------------------------

D = 62  # D4 MIDI
CHORD_TONES = {
    "D": [50, 57, 62, 65, 69, 74, 77, 81],           # D3 A3 D4 F4 A4 D5 F5 A5
    "C": [48, 55, 60, 63, 67, 72, 75, 79],           # C3 G3 C4 Eb4 G4 C5 Eb5 G5
    "Bb": [46, 53, 58, 62, 65, 70, 74, 77],          # Bb2 F3 Bb3 D4 F4 Bb4 D5 F5
}
BASS_NOTE = {"D": 38, "C": 36, "Bb": 34}
SHIFT = {"D": 0, "C": -2, "Bb": -4}

CHORDS = ["D"] * 32
for b in (10, 11, 16, 17, 20, 21, 26, 27):
    CHORDS[b] = "C"
for b in (18, 19, 28, 29):
    CHORDS[b] = "Bb"

# intensity per bar for the pluck stem (follows the story sections)
PLUCK_INT = [
    0.15, 0.15, 0.2, 0.25, 0.95, 0.95, 1.0, 1.0,
    0.85, 0.85, 0.8, 0.75, 0.45, 0.4, 0.35, 0.35,
    0.3, 0.3, 0.95, 1.0, 1.0, 0.95, 0.4, 0.35,
    0.35, 0.45, 0.55, 0.55, 0.5, 0.45, 0.4, 0.35,
]
# intensity per bar for the lift stem
LIFT_INT = [
    0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
    0.15, 0.3, 0.55, 0.75, 0.95, 1.0, 1.0, 1.0,
    0.95, 0.85, 0.65, 0.55, 0.5, 0.45, 0.4, 0.35,
    0.35, 0.45, 0.65, 0.8, 0.9, 1.0, 1.0, 0.95,
]

# Melodic phrases: (beat, midi relative to D4, duration in beats, velocity)
PHRASE_A = [
    (0, 7, 1.0, 0.9), (1, 5, 0.5, 0.7), (1.5, 3, 0.5, 0.7), (2, 1, 1.0, 0.8), (3, 0, 1.0, 0.85),
    (4, 3, 0.75, 0.75), (4.75, 5, 0.75, 0.7), (5.5, 7, 1.5, 0.85), (7, 10, 0.5, 0.8), (7.5, 8, 0.5, 0.75),
    (8, 7, 1.0, 0.85), (9, 5, 0.5, 0.7), (9.5, 3, 0.5, 0.7), (10, 1, 0.5, 0.7), (10.5, 0, 1.5, 0.8),
    (12, -2, 0.75, 0.7), (12.75, 0, 0.75, 0.7), (13.5, 1, 0.5, 0.75), (14, 3, 1.75, 0.8),
]
PHRASE_B = [
    (0, 7, 0.5, 0.8), (0.5, 10, 0.5, 0.8), (1, 8, 0.5, 0.75), (1.5, 7, 0.5, 0.75),
    (2, 5, 1.0, 0.8), (3, 7, 0.5, 0.75), (3.5, 8, 0.5, 0.8),
    (4, 10, 1.0, 0.9), (5, 8, 0.5, 0.75), (5.5, 7, 0.5, 0.75), (6, 5, 1.0, 0.8), (7, 3, 1.0, 0.75),
    (8, 5, 0.5, 0.8), (8.5, 7, 0.5, 0.8), (9, 8, 0.75, 0.85), (9.75, 10, 0.75, 0.85), (10.5, 12, 1.5, 0.9),
    (12, 10, 0.5, 0.8), (12.5, 8, 0.5, 0.75), (13, 7, 1.0, 0.85), (14, 5, 1.0, 0.75), (15, 3, 1.0, 0.7),
]
PHRASE_C = [
    (0, 10, 1.0, 0.8), (1, 8, 0.5, 0.7), (1.5, 7, 0.5, 0.7), (2, 5, 1.5, 0.8), (3.5, 3, 0.5, 0.7),
    (4, 1, 1.0, 0.75), (5, 0, 1.0, 0.8), (6, 1, 0.5, 0.7), (6.5, 3, 0.5, 0.7), (7, 5, 1.0, 0.8),
    (8, 7, 1.0, 0.85), (9, 5, 0.75, 0.75), (9.75, 3, 0.75, 0.75), (10.5, 1, 1.0, 0.8), (11.5, 0, 0.5, 0.7),
    (12, 0, 2.0, 0.8), (14, -5, 1.5, 0.65),
]
PHRASE_D = [
    (0, 12, 1.0, 0.85), (1, 10, 0.5, 0.8), (1.5, 8, 0.5, 0.8), (2, 10, 1.0, 0.85), (3, 12, 1.0, 0.9),
    (4, 15, 1.5, 0.95), (5.5, 14, 0.5, 0.85), (6, 12, 1.0, 0.85), (7, 10, 1.0, 0.8),
    (8, 8, 0.75, 0.8), (8.75, 7, 0.75, 0.8), (9.5, 8, 0.5, 0.8), (10, 10, 1.5, 0.9), (11.5, 8, 0.5, 0.8),
    (12, 7, 1.0, 0.85), (13, 5, 0.5, 0.8), (13.5, 7, 0.5, 0.8), (14, 0, 2.0, 0.85),
]


def T(bar, beat=0.0):
    return (bar * 4.0 + beat) * BEAT


def add_event(events, t, sig, amp=1.0, pan=0.0):
    events.append((t, sig, amp, pan))


def build_bed():
    ev = []
    ir = make_ir()

    # --- Drone & pads: root D2/D3 with fifth A2/A3, gently moving chords
    for bar in range(0, BARS, 4):
        dur = 4 * BAR + 1.8
        add_event(ev, bar * BAR - 0.6, strings(mtof(38), dur, 1.0, attack=2.6, release=2.4, cutoff=520, voices=2), 0.11, -0.15)
        add_event(ev, bar * BAR - 0.6, strings(mtof(45), dur, 1.0, attack=2.8, release=2.6, cutoff=620, voices=2), 0.07, 0.2)
        add_event(ev, bar * BAR - 0.4, strings(mtof(50), dur, 1.0, attack=3.0, release=2.6, cutoff=760, voices=2), 0.055, 0.05)

    # chord colour pads, 2 bars each
    for bar in range(0, BARS, 2):
        root = CHORDS[bar]
        notes = CHORD_TONES[root]
        dur = 2 * BAR + 2.2
        for i, m in enumerate((notes[1], notes[2], notes[3])):
            add_event(
                ev,
                bar * BAR - 0.3,
                strings(mtof(m), dur, 1.0, attack=2.0, release=2.2, cutoff=1100 + 200 * i, voices=2),
                0.042,
                (-0.4, 0.35, 0.0)[i],
            )
        add_event(ev, bar * BAR, strings(mtof(BASS_NOTE[root] + 12), 2 * BAR, 1.0, attack=1.8, release=1.8, cutoff=380, voices=1), 0.055, 0.0)

    # --- Ney long tones (breathy, slow)
    ney_phrases = [
        (0, 3, [69, 67, 65, 63]),
        (4, 3, [74, 72, 70, 69]),
        (8, 3, [69, 67, 69, 72]),
        (12, 2, [74, 77, 74]),
        (16, 2, [72, 69, 67]),
        (18, 3, [65, 67, 69, 72]),
        (22, 2, [69, 67, 65]),
        (24, 2, [63, 62]),
        (26, 3, [67, 69, 72, 74]),
        (29, 3, [74, 77, 81, 74]),
    ]
    for start_bar, nb, notes in ney_phrases:
        step = (nb * 4.0) / len(notes)
        for i, m in enumerate(notes):
            add_event(
                ev,
                T(start_bar, i * step),
                ney(mtof(m), step * BEAT * 1.08, 1.0, vib_depth=0.0065),
                0.105 if start_bar < 26 else 0.115,
                0.25 if i % 2 == 0 else -0.2,
            )

    # --- Soft bass plucks on chord roots
    for bar in range(0, BARS):
        root = CHORDS[bar]
        amp = 0.16 + 0.1 * PLUCK_INT[bar]
        add_event(ev, T(bar, 0.0), setar(mtof(BASS_NOTE[root] + 12), 1.0, dur=2.6, bright=0.35, metal=0.15), amp, 0.0)
        if bar % 2 == 1:
            add_event(ev, T(bar, 2.5), setar(mtof(BASS_NOTE[root] + 19), 1.0, dur=2.0, bright=0.3, metal=0.12), amp * 0.55, 0.06)

    # --- Night air: soft band noise with slow breathing
    t = np.arange(N_LOOP) / SR
    air = bandnoise(N_LOOP, 120.0, 900.0, order=1)
    lfo = 0.72 + 0.28 * np.sin(2.0 * np.pi * (3.0 / LOOP_S) * t + 0.6) * np.sin(2.0 * np.pi * (1.0 / LOOP_S) * t)
    air = fade_edges(np.concatenate([air, air]))[:N_LOOP] * lfo * 0.05
    air_st = np.stack([air, np.roll(air, int(0.011 * SR))])
    ev.append(("loop", 0.0, air_st, 1.0))

    # --- Crickets: sparse, distant, panned
    for _ in range(34):
        start = rng.uniform(0.0, LOOP_S - 0.8)
        dur = rng.uniform(0.35, 0.7)
        sig = cricket(dur, freq=rng.uniform(3800, 4700), amp=1.0, rate=rng.uniform(22, 34))
        add_event(ev, start, sig, rng.uniform(0.022, 0.05), rng.uniform(-0.85, 0.85))

    # --- Distant owl-like low calls in the quiet middle night
    for start in (T(22, 1.0), T(24, 2.0)):
        add_event(ev, start, ney(mtof(57), 0.5, 1.0, vib_depth=0.008, scoop=0.05), 0.05, -0.5)
        add_event(ev, start + 0.42, ney(mtof(57), 0.38, 1.0, vib_depth=0.008, scoop=0.05), 0.035, -0.45)

    return render_stem(ev, reverb=0.34, ir=ir, tail=6.0)


def build_pluck():
    ev = []
    ir = make_ir()

    # --- Setar melodies
    phrases = [
        (4, PHRASE_A, -0.18, 0.34),
        (8, PHRASE_B, 0.12, 0.32),
        (12, PHRASE_C, -0.1, 0.24),
        (16, PHRASE_C, 0.14, 0.22),
        (18, PHRASE_A, -0.12, 0.34),
        (22, PHRASE_C, 0.1, 0.22),
        (26, PHRASE_D, -0.1, 0.27),
        (30, PHRASE_A, 0.1, 0.22),
    ]
    for start_bar, phrase, pan, amp in phrases:
        shift = SHIFT[CHORDS[start_bar]]
        for beat, rel, dur_beats, vel in phrase:
            bar = start_bar + int(beat // 4)
            if bar >= BARS:
                continue
            shift_bar = SHIFT[CHORDS[min(bar, BARS - 1)]]
            midi = D + rel + shift_bar
            dur_s = max(0.35, dur_beats * BEAT * 1.7)
            add_event(
                ev,
                T(start_bar, beat),
                setar(mtof(midi), 1.0, dur=dur_s, bright=0.78 + 0.15 * vel),
                amp * vel * (0.75 + 0.35 * PLUCK_INT[min(bar, BARS - 1)]),
                pan + rng.uniform(-0.06, 0.06),
            )
            # Santur doubles the long notes an octave up for sparkle
            if dur_beats >= 1.0 and PLUCK_INT[min(bar, BARS - 1)] > 0.5:
                add_event(
                    ev,
                    T(start_bar, beat) + 0.015,
                    santur(mtof(midi + 12), 1.0, dur=min(4.0, dur_s * 1.8)),
                    amp * vel * 0.24,
                    -pan * 0.8,
                )

    # --- Santur arpeggios (eighth notes), following the chord
    arp_index = [0, 2, 3, 4, 3, 2, 4, 5]
    for bar in range(2, BARS):
        inten = PLUCK_INT[bar]
        if inten < 0.3:
            continue
        root = CHORDS[bar]
        tones = CHORD_TONES[root]
        for step in range(8):
            if inten < 0.6 and step in (3, 6):
                continue
            if step in (0, 3) and bar < 4:
                continue
            midi = tones[arp_index[step] % len(tones)] + (12 if step in (3, 7) and inten > 0.8 else 0)
            vel = (0.55 if step % 2 == 0 else 0.38) * (0.6 + 0.6 * inten)
            add_event(
                ev,
                T(bar, step * 0.5) + rng.uniform(-0.004, 0.004),
                santur(mtof(midi), 1.0, dur=2.2),
                0.16 * vel * (0.7 + 0.6 * inten) + 0.04,
                0.42 if step % 2 == 0 else -0.38,
            )

    # --- Daf / tombak gentle 4/4 groove
    for bar in range(0, BARS):
        inten = PLUCK_INT[bar]
        if inten < 0.25:
            continue
        hits = [
            (0.0, 1.0, "daf"),
            (1.5, 0.38, "tombak"),
            (2.0, 0.7, "daf"),
            (2.75, 0.32, "tombak"),
            (3.5, 0.36, "tombak"),
        ]
        if inten > 0.8:
            hits += [(0.75, 0.26, "tombak"), (3.0, 0.3, "tombak")]
        for beat, vel, kind in hits:
            amp = 0.3 * inten * vel
            sig = daf(amp, pitch=76, jingle=0.6) if kind == "daf" else tombak(amp, pitch=115)
            add_event(ev, T(bar, beat), sig, 1.0, 0.1 if kind == "daf" else -0.18)

    # --- Light santur/ney fills at section borders
    for bar, notes in ((11, (74, 72, 70, 69)), (17, (69, 67, 65)), (21, (70, 72, 74)), (25, (69, 67, 65, 63))):
        for i, m in enumerate(notes):
            add_event(ev, T(bar, 2.0 + i * 0.5), santur(mtof(m), 1.0, dur=2.6), 0.22, -0.3 + 0.2 * i)
        add_event(ev, T(bar, 2.0), ney(mtof(notes[0]), 2.0 * BEAT, 1.0), 0.1, 0.28)

    return render_stem(ev, reverb=0.3, ir=ir, tail=6.0)


def build_lift():
    ev = []
    ir = make_ir()

    # --- Warm high string pads, 2 bars per chord
    for bar in range(8, BARS, 2):
        inten = max(LIFT_INT[bar], LIFT_INT[min(bar + 1, BARS - 1)])
        if inten <= 0.05:
            continue
        root = CHORDS[bar]
        tones = CHORD_TONES[root]
        dur = 2 * BAR + 2.6
        for i, m in enumerate((tones[2], tones[4], tones[5], tones[6])):
            add_event(
                ev,
                bar * BAR - 0.5,
                strings(mtof(m), dur, 1.0, attack=1.6, release=2.4, cutoff=2400 + 250 * i, voices=3),
                0.075 * inten,
                (-0.4, 0.35, -0.15, 0.2)[i],
            )
        if inten > 0.7:
            add_event(ev, bar * BAR - 0.5, strings(mtof(tones[1] + 12), dur, 1.0, attack=1.8, release=2.2, cutoff=1800, voices=2), 0.05 * inten, 0.0)

    # --- High santur sparkles + bowls in lift sections
    sparkle_bars = list(range(11, 18)) + list(range(25, 32))
    for bar in sparkle_bars:
        inten = LIFT_INT[bar]
        if inten < 0.15:
            continue
        root = CHORDS[bar]
        tones = CHORD_TONES[root]
        pattern = [5, 6, 7, 6, 4, 5, 6, 7, 5, 6, 7, 4, 5, 6, 7, 6]
        steps = 16 if inten > 0.6 else 8
        for step in range(steps):
            if inten < 0.5 and step % 2 == 1:
                continue
            midi = tones[pattern[step % len(pattern)] % len(tones)] + 12
            vel = (0.62 if step % 4 == 0 else 0.36) * (0.5 + 0.6 * inten)
            add_event(
                ev,
                T(bar, step * (1.0 if steps == 8 else 0.5)) + rng.uniform(-0.005, 0.005),
                santur(mtof(midi), 1.0, dur=2.8),
                0.2 * vel,
                (0.45 if step % 2 == 0 else -0.42) * rng.uniform(0.7, 1.0),
            )

    # --- Bowl chimes at big moments
    for bar, midi, amp in ((12, 74, 0.12), (14, 81, 0.09), (18, 74, 0.08), (26, 69, 0.11), (28, 74, 0.12), (30, 81, 0.1)):
        add_event(ev, T(bar, 0.0), bowl(mtof(midi), 4.5, 1.0, decay=1.8), amp, rng.uniform(-0.3, 0.3))

    # --- Ney countermelody: transition/cosmic and sunrise
    ney_lines = [
        (13, 2, [81, 79, 77, 81], 0.11),
        (15, 2, [79, 77, 74, 77], 0.1),
        (26, 2, [74, 77, 79, 81], 0.12),
        (28, 2, [81, 84, 81, 79], 0.13),
        (30, 2, [79, 77, 74, 74], 0.12),
    ]
    for start_bar, nb, notes, amp in ney_lines:
        step = (nb * 4.0) / len(notes)
        for i, m in enumerate(notes):
            add_event(
                ev,
                T(start_bar, i * step),
                ney(mtof(m), step * BEAT * 1.05, 1.0, vib_depth=0.0075),
                amp,
                0.3 if i % 2 == 0 else -0.28,
            )

    # --- Daf roll building into sunrise and the finale
    for bar in (26, 27, 28, 29, 30, 31):
        inten = 0.35 + 0.11 * (bar - 26)
        for i in range(8):
            amp = 0.16 * inten * (1.0 if i in (0, 4) else 0.55)
            add_event(ev, T(bar, i * 0.5), daf(amp, pitch=80 + 2 * (i % 2), jingle=0.55), 1.0, 0.15 if i % 2 == 0 else -0.12)
        for i in range(4):
            add_event(ev, T(bar, 3.0 + i * 0.25), tombak(0.1 * inten, pitch=125), 1.0, -0.2)

    # --- Sunrise birds (quiet, only in the final bars)
    for _ in range(14):
        bar = rng.uniform(28.2, 31.6)
        add_event(ev, bar * BAR, bird(amp=1.0, chirps=int(rng.integers(2, 4))), rng.uniform(0.035, 0.07), rng.uniform(-0.8, 0.8))

    return render_stem(ev, reverb=0.44, ir=ir, tail=6.5)


def render_stem(events, reverb=0.3, ir=None, tail=6.0):
    """Render events into a seamless loop using wrap-folded reverb tails."""
    M = N_LOOP + n_of(tail)
    dry = np.zeros((2, M))
    for ev in events:
        if ev[0] == "loop":
            _, t0, sig, amp = ev
            if sig.ndim == 1:
                sig = np.stack([sig, sig])
            n = min(sig.shape[1], M)
            dry[:, :n] += sig[:, :n] * amp
            continue
        t, sig, amp, pan = ev
        start = int(round(t * SR)) % N_LOOP
        st = pan_to_stereo(sig, pan) * amp
        n = st.shape[1]
        if start + n <= M:
            dry[:, start:start + n] += st
        else:
            # event crosses the loop end; extend beyond M is clipped after fold
            first = M - start
            dry[:, start:] += st[:, :first]
            rest = st[:, first:]
            k = 0
            while rest.shape[1] > 0 and k < 3:
                seg = rest[:, :min(N_LOOP, rest.shape[1])]
                dry[:, :seg.shape[1]] += seg
                rest = rest[:, seg.shape[1]:]
                k += 1
    mix = convolve_reverb(dry, ir, reverb) if ir is not None else dry
    out = mix[:, :N_LOOP].copy()
    tail_part = mix[:, N_LOOP:]
    if tail_part.shape[1] > 0:
        out[:, :tail_part.shape[1]] += tail_part
    return out


# --------------------------------------------------------------------------
# SFX
# --------------------------------------------------------------------------

def sfx_master(x, peak=0.88, fin=0.003, fout=0.06):
    x = np.asarray(x, dtype=np.float64)
    x = x - np.mean(x, axis=1, keepdims=True)
    x = np.stack([fade_edges(ch, fin, fout) for ch in x])
    m = np.max(np.abs(x))
    if m > 0:
        x = x * (peak / m)
    return x


def new_buf(dur):
    return np.zeros((2, n_of(dur)))


def put(buf, t, sig, amp=1.0, pan=0.0):
    start = int(round(t * SR))
    if start >= buf.shape[1]:
        return
    st = pan_to_stereo(sig, pan) * amp
    n = min(st.shape[1], buf.shape[1] - start)
    buf[:, start:start + n] += st[:, :n]


def sfx_open(ir):
    buf = new_buf(2.2)
    put(buf, 0.02, santur(mtof(62), 1.0, 2.6), 0.55, -0.15)   # D4
    put(buf, 0.15, santur(mtof(65), 1.0, 2.6), 0.5, 0.1)      # F4
    put(buf, 0.28, santur(mtof(69), 1.0, 2.8), 0.52, -0.05)   # A4
    put(buf, 0.42, santur(mtof(74), 1.0, 3.0), 0.58, 0.15)    # D5
    put(buf, 0.0, setar(mtof(50), 1.0, 3.0, bright=0.6), 0.5, 0.0)
    put(buf, 0.42, bowl(mtof(74), 2.6, 1.0, decay=1.2), 0.2, 0.0)
    put(buf, 0.0, noise_sweep(1.4, 500, 1600, env="swell"), 0.12, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.34), 0.9)


def sfx_book(ir):
    buf = new_buf(1.9)
    # leather cover thump
    n = n_of(0.4)
    t = np.arange(n) / SR
    thump = np.sin(2 * np.pi * np.cumsum(70 + 45 * np.exp(-t / 0.03)) / SR) * np.exp(-t / 0.09) * (1 - np.exp(-t / 0.003))
    put(buf, 0.0, thump, 0.7, 0.0)
    put(buf, 0.02, setar(mtof(50), 1.0, 2.8, bright=0.45, metal=0.25), 0.5, -0.1)
    put(buf, 0.05, setar(mtof(57), 1.0, 2.4, bright=0.4, metal=0.2), 0.32, 0.12)
    put(buf, 0.06, noise_sweep(0.8, 320, 1100, env="bell"), 0.26, 0.0)  # cover opens
    put(buf, 0.32, noise_sweep(0.55, 1400, 2800, env="bell", oct_band=0.8), 0.16, -0.2)
    put(buf, 0.34, daf(pitch=70, jingle=0.25, dur=0.35), 0.14, 0.15)
    return sfx_master(convolve_reverb(buf, ir, 0.26), 0.9)


def sfx_page(ir):
    buf = new_buf(1.15)
    n = n_of(0.72)
    t = np.arange(n) / SR
    sw = noise_sweep(0.72, 1100, 3600, env="bell", oct_band=0.8)
    flutter = 0.75 + 0.25 * np.sin(2 * np.pi * (17.0 * t + 3.0 * t * t))
    put(buf, 0.0, sw * flutter, 0.6, -0.15)
    put(buf, 0.13, noise_sweep(0.55, 2600, 900, env="bell", oct_band=0.8), 0.32, 0.2)
    put(buf, 0.2, noise_sweep(0.3, 4000, 7000, env="bell", oct_band=0.7), 0.12, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.12), 0.88)


def sfx_fortune(ir):
    buf = new_buf(3.4)
    run = [62, 65, 69, 72, 74, 77, 81]
    for i, m in enumerate(run):
        put(buf, 0.02 + i * 0.085, santur(mtof(m), 1.0, 3.2), 0.42 + 0.03 * i, -0.25 + 0.07 * i)
        if i in (0, 3, 6):
            put(buf, 0.02 + i * 0.085, setar(mtof(m - 12), 1.0, 3.0, bright=0.55), 0.24, 0.1)
    put(buf, 0.02, bowl(mtof(74), 3.4, 1.0, decay=1.8), 0.26, 0.0)
    put(buf, 0.45, ney(mtof(69), 2.2, 1.0, vib_depth=0.007), 0.16, 0.15)
    put(buf, 0.62, ney(mtof(74), 2.0, 1.0, vib_depth=0.007), 0.13, -0.15)
    put(buf, 0.0, noise_sweep(1.8, 700, 2400, env="swell"), 0.08, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.38), 0.9)


def sfx_fortune2(ir):
    buf = new_buf(3.2)
    run = [74, 72, 69, 67, 65, 63, 62, 65, 69, 74]
    for i, m in enumerate(run):
        put(buf, 0.02 + i * 0.075, santur(mtof(m), 1.0, 3.0), 0.4 + 0.025 * i, 0.25 - 0.05 * i)
    put(buf, 0.02, bowl(mtof(69), 3.2, 1.0, decay=1.6), 0.22, 0.0)
    for m in (50, 57, 62):
        put(buf, 0.78, setar(mtof(m), 1.0, 2.8, bright=0.6), 0.24, 0.0)
    put(buf, 0.55, ney(mtof(69), 2.3, 1.0, vib_depth=0.0075, glide_to=mtof(74)), 0.15, -0.1)
    return sfx_master(convolve_reverb(buf, ir, 0.36), 0.9)


def sfx_pomegranate(ir):
    buf = new_buf(2.6)
    # split / crack
    for t0, amp in ((0.02, 0.75), (0.085, 0.5), (0.13, 0.32)):
        n = n_of(0.16)
        t = np.arange(n) / SR
        crack = bandnoise(n, 900, 8500, order=1) * np.exp(-t / 0.022)
        thump = np.sin(2 * np.pi * np.cumsum(95 + 60 * np.exp(-t / 0.02)) / SR) * np.exp(-t / 0.055)
        put(buf, t0, crack + 0.7 * thump, amp * 0.55, rng.uniform(-0.2, 0.2))
    # seeds scattering
    for _ in range(34):
        t0 = rng.uniform(0.08, 0.62) ** 1.0 + 0.045
        n = n_of(rng.uniform(0.018, 0.045))
        t = np.arange(n) / SR
        f0 = rng.uniform(1500, 3800)
        seed = np.sin(2 * np.pi * f0 * t * (1 + 0.5 * t / 0.02)) * np.exp(-t / 0.008) * 0.5
        seed += bandnoise(n, 3000, 9000, order=1) * np.exp(-t / 0.006) * 0.5
        put(buf, t0, seed, rng.uniform(0.08, 0.26) * (1.0 - t0 * 0.8), rng.uniform(-0.6, 0.6))
    # warm Persian colour under the fruit
    put(buf, 0.02, setar(mtof(50), 1.0, 3.0, bright=0.5), 0.42, -0.1)
    put(buf, 0.05, setar(mtof(57), 1.0, 2.6, bright=0.5), 0.3, 0.12)
    put(buf, 0.1, santur(mtof(74), 1.0, 2.8), 0.28, 0.0)
    put(buf, 0.14, santur(mtof(81), 1.0, 2.8), 0.2, 0.2)
    put(buf, 0.18, bowl(mtof(81), 2.4, 1.0, decay=1.2), 0.16, -0.15)
    put(buf, 0.0, noise_sweep(1.2, 400, 1500, env="swell"), 0.07, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.3), 0.9)


def sfx_transition(ir):
    buf = new_buf(3.2)
    put(buf, 0.0, noise_sweep(2.2, 240, 5200, env="swell", oct_band=1.0), 0.36, 0.0)
    put(buf, 0.1, noise_sweep(1.6, 1200, 6200, env="bell"), 0.14, 0.25)
    # setar tremolo rising
    notes = [62, 65, 69, 74, 77, 81]
    for i in range(24):
        m = notes[min(len(notes) - 1, i // 4)]
        put(buf, 0.05 + i * 0.085, setar(mtof(m), 1.0, 1.6, bright=0.75), 0.16 + 0.008 * i, -0.25 + 0.02 * i)
    # ney glissando
    put(buf, 0.55, ney(mtof(62), 1.9, 1.0, vib_depth=0.008, glide_to=mtof(81)), 0.26, 0.1)
    # daf roll
    for i in range(14):
        put(buf, 0.15 + i * 0.13, daf(0.1 + 0.01 * i, pitch=78 + (i % 3) * 3, jingle=0.65), 1.0, 0.2 if i % 2 else -0.2)
    put(buf, 1.35, bowl(mtof(74), 2.2, 1.0, decay=1.3), 0.2, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.42), 0.9)


def sfx_cosmos(ir):
    buf = new_buf(4.6)
    # deep space pad (D2, A2, D3, F3, A3)
    for i, m in enumerate((38, 45, 50, 53, 57)):
        put(buf, 0.0, strings(mtof(m), 4.4, 1.0, attack=1.4, release=2.2, cutoff=900 + 160 * i, voices=3), 0.3, (-0.35, 0.3, 0.0, 0.15, -0.1)[i])
    # twinkling high bowls
    for _ in range(14):
        t0 = rng.uniform(0.15, 3.3)
        m = int(rng.choice([74, 77, 81, 84, 86, 89]))
        put(buf, t0, bowl(mtof(m), 2.2, 1.0, decay=0.7, partials=(1.0, 2.4, 3.7, 5.8)), rng.uniform(0.08, 0.2), rng.uniform(-0.8, 0.8))
    put(buf, 0.0, noise_sweep(3.8, 1800, 6200, env="swell"), 0.12, 0.0)
    put(buf, 0.2, ney(mtof(69), 3.4, 1.0, vib_depth=0.009, scoop=0.04), 0.12, 0.2)
    put(buf, 0.6, bowl(mtof(62), 3.8, 1.0, decay=2.2), 0.22, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.46), 0.88)


def sfx_sunrise(ir):
    buf = new_buf(5.6)
    # warm rising pad
    for i, m in enumerate((50, 57, 62, 65, 69, 74)):
        put(buf, 0.0, strings(mtof(m), 5.4, 1.0, attack=1.8, release=2.6, cutoff=1400 + 220 * i, voices=3), 0.26 - 0.02 * i, (-0.3, 0.3, -0.1, 0.2, 0.0, 0.15)[i])
    # ney dawn line
    line = [(0.15, 69, 0.75), (0.9, 72, 0.7), (1.6, 74, 0.9), (2.5, 77, 0.8), (3.3, 81, 1.8)]
    for t0, m, d in line:
        put(buf, t0, ney(mtof(m), d + 0.25, 1.0, vib_depth=0.0075, scoop=0.018), 0.26, 0.12 if int(t0 * 10) % 2 else -0.12)
    # santur arpeggio blossom
    for i, m in enumerate((62, 65, 69, 74, 77, 81, 86)):
        put(buf, 1.8 + i * 0.11, santur(mtof(m), 1.0, 3.4), 0.26, -0.3 + 0.1 * i)
    # sunrise birds
    for _ in range(10):
        t0 = rng.uniform(0.7, 4.4)
        put(buf, t0, bird(amp=1.0, chirps=int(rng.integers(2, 5)), low=2400, high=3600), rng.uniform(0.1, 0.2), rng.uniform(-0.8, 0.8))
    # soft daf pulse
    for i in range(8):
        put(buf, 0.8 + i * 0.55, daf(0.12, pitch=74, jingle=0.35, dur=0.5), 1.0, 0.05)
    put(buf, 2.9, bowl(mtof(74), 3.0, 1.0, decay=1.7), 0.26, 0.0)
    put(buf, 3.2, bowl(mtof(81), 2.6, 1.0, decay=1.4), 0.16, 0.2)
    return sfx_master(convolve_reverb(buf, ir, 0.42), 0.9)


def sfx_close(ir):
    buf = new_buf(1.7)
    put(buf, 0.0, setar(mtof(69), 1.0, 2.6, bright=0.6), 0.5, -0.12)
    put(buf, 0.11, setar(mtof(65), 1.0, 2.4, bright=0.55), 0.42, 0.1)
    put(buf, 0.22, setar(mtof(62), 1.0, 2.8, bright=0.5), 0.48, 0.0)
    put(buf, 0.3, santur(mtof(50), 1.0, 2.4), 0.24, 0.05)
    put(buf, 0.0, noise_sweep(0.9, 1600, 400, env="bell"), 0.12, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.28), 0.88)


def sfx_ui(ir):
    buf = new_buf(0.5)
    put(buf, 0.0, santur(mtof(69), 1.0, 0.5), 0.7, 0.0)
    put(buf, 0.0, bandnoise(n_of(0.05), 1800, 6000, order=1) * np.exp(-np.arange(n_of(0.05)) / SR / 0.008), 0.2, 0.0)
    return sfx_master(convolve_reverb(buf, ir, 0.15), 0.8, 0.002, 0.03)


# --------------------------------------------------------------------------
# Encoding + main
# --------------------------------------------------------------------------

def write_wav(path, stereo):
    x = np.clip(stereo, -1.0, 1.0).T.astype(np.float32)
    import wave

    with wave.open(str(path), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(3)  # 24-bit
        w.setframerate(SR)
        # convert float32 [-1, 1] to 24-bit little endian
        ints = np.clip(np.round(x * (2 ** 23 - 1)), -(2 ** 23), 2 ** 23 - 1).astype(np.int32)
        b = np.frombuffer(ints.astype("<i4").tobytes(), dtype=np.uint8).reshape(-1, 4)[:, :3]
        w.writeframes(b.tobytes())


def encode(wav_path, name, kind):
    ogg = OUT / f"{name}.ogg"
    mp3 = OUT / f"{name}.mp3"
    if kind == "score":
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path), "-c:a", "libvorbis", "-q:a", "4", str(ogg)], check=True)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path), "-c:a", "libmp3lame", "-b:a", "112k", str(mp3)], check=True)
    else:
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path), "-c:a", "libvorbis", "-q:a", "5", str(ogg)], check=True)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(wav_path), "-c:a", "libmp3lame", "-b:a", "128k", str(mp3)], check=True)


def db(x):
    return 10.0 * np.log10(max(float(x), 1e-12))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", choices=["score", "sfx", "all"], default="all")
    args = ap.parse_args()

    tmp = ROOT / "tools" / "_tmp_audio"
    tmp.mkdir(exist_ok=True)
    ir = make_ir()

    if args.only in ("score", "all"):
        print("Rendering score stems…", flush=True)
        stems = {"bed": build_bed(), "pluck": build_pluck(), "lift": build_lift()}
        mix = stems["bed"] + 0.95 * stems["pluck"] + stems["lift"]
        peak = float(np.max(np.abs(mix)))
        factor = 0.58 / peak if peak > 0 else 1.0
        for name, x in stems.items():
            x = x * factor
            rms = float(np.sqrt(np.mean(x ** 2)))
            print(f"  score-{name}: peak {20*np.log10(np.max(np.abs(x))+1e-12):.1f} dBFS, rms {db(rms):.1f} dBFS")
            wav = tmp / f"score-{name}.wav"
            write_wav(wav, x)
            encode(wav, f"score-{name}", "score")
        print(f"  mix peak before normalize: {peak:.3f}, factor: {factor:.3f}")

    if args.only in ("sfx", "all"):
        print("Rendering SFX…", flush=True)
        fx = {
            "sfx-open": sfx_open(ir),
            "sfx-book": sfx_book(ir),
            "sfx-page": sfx_page(ir),
            "sfx-fortune": sfx_fortune(ir),
            "sfx-fortune2": sfx_fortune2(ir),
            "sfx-pomegranate": sfx_pomegranate(ir),
            "sfx-transition": sfx_transition(ir),
            "sfx-cosmos": sfx_cosmos(ir),
            "sfx-sunrise": sfx_sunrise(ir),
            "sfx-close": sfx_close(ir),
            "sfx-ui": sfx_ui(ir),
        }
        for name, x in fx.items():
            rms = float(np.sqrt(np.mean(x ** 2)))
            print(f"  {name}: {x.shape[1]/SR:.2f}s peak {20*np.log10(np.max(np.abs(x))+1e-12):.1f} dBFS rms {db(rms):.1f} dBFS")
            wav = tmp / f"{name}.wav"
            write_wav(wav, x)
            encode(wav, name, "sfx")

    print("Done. Files written to", OUT)


if __name__ == "__main__":
    sys.exit(main())
