"""Picks the best take of every line, times every word, writes public/audio/vo/<id>.wav and src/voice.json.
Lines without a take in <takes dir> keep their voice and their times.

  python align.py src/script.json <takes dir> [id=take ...]

Captions show the owner's text. Whisper gives the times of the spoken words; words that Whisper writes differently
("Ed25519", "ML-DSA") get the time between their neighbours.
"""

import difflib
import json
import pathlib
import re
import subprocess
import sys

import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel

script, takes = json.load(open(sys.argv[1], encoding="utf-8")), pathlib.Path(sys.argv[2])
forced = dict(a.split("=") for a in sys.argv[3:])
model = WhisperModel("small.en", device="cpu", compute_type="int8")
norm = lambda w: re.sub(r"[^a-z0-9]", "", w.lower())
flat = lambda s: norm(s)


def heard(path):
    raw = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", str(path), "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], capture_output=True, check=True).stdout
    segments, _ = model.transcribe(np.frombuffer(raw, np.float32), beam_size=5, word_timestamps=True, initial_prompt="Halyard, Stellar, Ed25519, NIST, ML-DSA, Protocol 30, x402, APIs, XLM.")
    return [w for s in segments for w in s.words]


def words_of(text):
    """The words as the captions show them; a lone dash stays with the word before it."""
    out = []
    for w in text.split():
        if norm(w):
            out.append(w)
        elif out:
            out[-1] += " " + w
    return out


old = {o["id"]: o for o in json.load(open("src/voice.json", encoding="utf-8"))} if pathlib.Path("src/voice.json").exists() else {}
out, vo = [], pathlib.Path("public/audio/vo")
vo.mkdir(parents=True, exist_ok=True)
for line in script:
    best = None
    for p in sorted(takes.glob(f"{line['id']}-t*.wav")):
        w = heard(p)
        text = "".join(x.word for x in w).strip()
        score = difflib.SequenceMatcher(None, flat(text), flat(line["text"])).ratio()
        print(f"{p.name:10} {score:.3f} {sf.info(str(p)).duration:5.2f}s  {text}", flush=True)
        chosen = p.stem.endswith("-t" + forced[line["id"]]) if line["id"] in forced else best is None or score > best[0] + 1e-6
        if chosen:
            best = (score, p, w)
    if best is None:
        if line["id"] in old:
            out.append(old[line["id"]])
        continue
    _, path, w = best
    x, sr = sf.read(path)
    spoken, target = [norm(a.word) for a in w], words_of(line["text"])
    times = [None] * len(target)
    for tag, i1, i2, j1, j2 in difflib.SequenceMatcher(None, [norm(t) for t in target], spoken, autojunk=False).get_opcodes():
        if tag == "equal":
            for k in range(i2 - i1):
                times[i1 + k] = (w[j1 + k].start, w[j1 + k].end)
        elif tag == "replace":
            a, b, n = w[j1].start, w[j2 - 1].end, i2 - i1
            for k in range(n):
                times[i1 + k] = (a + (b - a) * k / n, a + (b - a) * (k + 1) / n)
    dur = len(x) / sr
    for i, t in enumerate(times):
        if t is None:
            a = times[i - 1][1] if i else 0.0
            b = next((u[0] for u in times[i + 1 :] if u), dur)
            times[i] = (a, b)
    sf.write(vo / f"{line['id']}.wav", x, sr)
    out.append({"id": line["id"], "take": path.stem, "duration": round(dur, 3), "words": [{"w": t, "s": round(float(a), 3), "e": round(float(b), 3)} for t, (a, b) in zip(target, times)]})
json.dump(out, open("src/voice.json", "w", encoding="utf-8"), indent=1, ensure_ascii=False)
print("total", round(sum(o["duration"] for o in out), 1), "s")
