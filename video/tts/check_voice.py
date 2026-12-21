"""Checks voice files: length, pitch, brightness, peak, and what Whisper hears.

  python check_voice.py a.wav b.wav ...        (needs numpy, soundfile, faster-whisper)
"""

import re
import subprocess
import sys

import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel


def pitch(x, sr):
    """Median fundamental (Hz) from normalised autocorrelation over voiced 40 ms frames."""
    n, hop = int(sr * 0.04), int(sr * 0.02)
    lo, hi = int(sr / 320), int(sr / 60)
    f0 = []
    gate = 0.25 * np.sqrt(np.mean(x**2))
    for i in range(0, len(x) - 2 * n, hop):
        w = x[i : i + 2 * n] - np.mean(x[i : i + 2 * n])
        if np.sqrt(np.mean(w**2)) < gate:
            continue
        spec = np.fft.rfft(w, 4 * n)
        ac = np.fft.irfft(spec * np.conj(spec))[:hi]
        ac = ac / (ac[0] + 1e-9)
        k = lo + int(np.argmax(ac[lo:hi]))
        if ac[k] > 0.45:
            f0.append(sr / k)
    return np.percentile(f0, [10, 50, 90])


def centroid(x, sr):
    s = np.abs(np.fft.rfft(x)) ** 2
    f = np.fft.rfftfreq(len(x), 1 / sr)
    m = (f > 80) & (f < 8000)
    return float((s[m] * f[m]).sum() / s[m].sum())


def decode16k(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32)


model = WhisperModel("small.en", device="cpu", compute_type="int8")
for path in sys.argv[1:]:
    x, sr = sf.read(path)
    x = x if x.ndim == 1 else x.mean(axis=1)
    p10, p50, p90 = pitch(x, sr)
    text = " ".join(s.text.strip() for s in model.transcribe(decode16k(path), beam_size=5)[0])
    print(f"{path.split('/')[-1]:34} {len(x)/sr:5.2f}s {sr}Hz  F0 {p50:4.0f} ({p10:.0f}-{p90:.0f})  bright {centroid(x, sr):4.0f}  peak {np.abs(x).max():.2f}\n    {re.sub(r'\\s+', ' ', text)}")
