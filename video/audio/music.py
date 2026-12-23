"""The video's music: our own piece, synthesised from scratch with numpy (no samples, no third-party material).

  python music.py out.wav [seconds] [logo] [hit]

`logo`: when the logo scene starts (the pulse enters there). `hit`: when the vault refuses (one low, soft drum).

Calm electronic, 92 bpm, D minor (Dm9 / Bbmaj7 / Fmaj7 / C6): warm pad, sub bass, soft plucked arpeggio, a light
pulse. Sections follow the edit: sparse opening, the pulse enters with the logo, thins out at the end.
"""

import sys

import numpy as np
import soundfile as sf

SR = 48000
BPM = 92.0
BEAT = 60 / BPM
BAR = 4 * BEAT
rng = np.random.default_rng(30)


def hz(m):
    return 440.0 * 2 ** ((m - 69) / 12)


CHORDS = [  # bass, pad voicing, arpeggio notes
    (38, [57, 60, 64, 65], [62, 65, 69, 72, 76, 72, 69, 65]),
    (34, [57, 58, 62, 65], [62, 65, 70, 74, 77, 74, 70, 65]),
    (41, [55, 57, 60, 64], [60, 65, 69, 72, 76, 72, 69, 65]),
    (36, [55, 57, 60, 64], [60, 64, 67, 72, 76, 72, 67, 64]),
]


def lowpass(x, cut):
    """Gentle 12 dB/oct low-pass in the frequency domain (offline, zero phase)."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    return np.fft.irfft(np.fft.rfft(x) / (1 + (f / cut) ** 4) ** 0.5, len(x))


def add(buf, start, x, pan=0.0, gain=1.0):
    i = int(start * SR)
    x = x[: max(0, buf.shape[1] - i)]
    a = (pan + 1) * np.pi / 4
    buf[0, i : i + len(x)] += x * gain * np.cos(a) * 1.414
    buf[1, i : i + len(x)] += x * gain * np.sin(a) * 1.414


def pad(notes, dur):
    t = np.arange(int((dur + 2.4) * SR)) / SR
    env = np.clip(t / 1.6, 0, 1) ** 1.5 * np.clip((dur + 2.4 - t) / 2.4, 0, 1) ** 1.5
    out = []
    for side in (-1, 1):
        x = np.zeros_like(t)
        for m in notes:
            for d in (-0.06, 0.05):
                f = hz(m + d * (1 + 0.2 * side))
                ph = rng.uniform(0, 6.28)
                for k in range(1, 7):
                    x += np.sin(2 * np.pi * f * k * t + ph * k) / k**1.9
        out.append(lowpass(x * env, 1500) * (0.9 + 0.1 * np.sin(2 * np.pi * 0.11 * t + side)))
    return out


def pluck(m):
    t = np.arange(int(1.1 * SR)) / SR
    f = hz(m)
    x = np.sin(2 * np.pi * f * t) * np.exp(-t * 5) + 0.35 * np.sin(4 * np.pi * f * t) * np.exp(-t * 9)
    x += 0.12 * np.sin(6 * np.pi * f * t) * np.exp(-t * 16)
    return x * np.clip(t / 0.006, 0, 1)


def kick():
    t = np.arange(int(0.32 * SR)) / SR
    return np.sin(2 * np.pi * (46 * t + 5.5 * (1 - np.exp(-t * 26)))) * np.exp(-t * 11) * np.clip(t / 0.003, 0, 1)


def tick():
    n = int(0.05 * SR)
    x = rng.standard_normal(n) * np.exp(-np.arange(n) / SR * 120)
    return x - lowpass(x, 6500)


def main():
    seconds = float(sys.argv[2]) if len(sys.argv) > 2 else 150.0
    n = int(seconds * SR)
    bars = int(seconds / BAR) + 1
    pads, arp, low, drums = (np.zeros((2, n)) for _ in range(4))
    k, h = kick(), tick()
    logo = float(sys.argv[3]) if len(sys.argv) > 3 else 23.1
    intro, outro = int((logo + 4.9) / BAR), int((seconds - 14) / BAR)
    for b in range(bars):
        t0 = b * BAR
        bass, voicing, notes = CHORDS[(b // 2) % 4]
        if b % 2 == 0:
            l, r = pad(voicing, 2 * BAR)
            add(pads, t0, l, -0.7, 0.05)
            add(pads, t0, r, 0.7, 0.05)
        t = np.arange(int(BAR * SR)) / SR
        sub = np.sin(2 * np.pi * hz(bass) * t) + 0.25 * np.sin(4 * np.pi * hz(bass) * t)
        env = np.clip(t / 0.05, 0, 1) * np.clip((BAR - t) / 0.12, 0, 1)
        add(low, t0, sub * env, 0, 0.13 if b >= intro else 0.07)
        full = intro <= b < outro
        for s in range(8):
            if not full and s % 2:
                continue
            v = 0.075 * (1.0 if s % 4 == 0 else 0.72) * (1 if full else 0.7) * rng.uniform(0.88, 1.0)
            add(arp, t0 + s * BEAT / 2 + rng.uniform(0, 0.004), pluck(notes[s]), 0.45 * np.sin(s * 1.7 + b), v)
        if full:
            for s in range(4):
                add(drums, t0 + s * BEAT, k, 0, 0.26 if s % 2 == 0 else 0.17)
                add(drums, t0 + (s + 0.5) * BEAT, h, 0.25, 0.05)
    if len(sys.argv) > 4:
        t = np.arange(int(1.6 * SR)) / SR
        boom = np.sin(2 * np.pi * (41 * t + 3.2 * (1 - np.exp(-t * 14)))) * np.exp(-t * 3.2) * np.clip(t / 0.004, 0, 1)
        add(drums, float(sys.argv[4]), boom, 0, 0.55)
    # dotted-eighth echo and a soft diffuse tail on the pluck
    wet = np.zeros_like(arp)
    for i in range(1, 6):
        d = int(i * 0.75 * BEAT * SR)
        wet[i % 2, d:] += lowpass(arp.mean(axis=0), 3200)[: n - d] * 0.5**i
    tail_t = np.arange(int(2.6 * SR)) / SR
    for c in range(2):
        ir = rng.standard_normal(len(tail_t)) * np.exp(-tail_t * 2.4)
        src = arp[c] + 0.35 * pads[c]
        size = 1 << int(np.ceil(np.log2(n + len(ir))))
        rev = np.fft.irfft(np.fft.rfft(src, size) * np.fft.rfft(ir, size), size)[:n]
        wet[c] += lowpass(rev, 2800) * 0.012
    # the kick gently ducks pad and bass
    mix = (pads + low) * 1.0 + arp + wet + drums
    tt = np.arange(n) / SR
    mix *= np.clip(tt / 2.0, 0, 1) * np.clip((seconds - tt) / 5.0, 0, 1) ** 1.3
    mix = np.tanh(mix * 1.15)
    sf.write(sys.argv[1], (mix / np.abs(mix).max() * 0.8).T, SR, subtype="PCM_16")


main()
