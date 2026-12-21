"""Local text to speech for the demo video. One engine per call, no network, no account.

  python tts.py <engine> <voice> <out.wav> [--text TEXT | --lines lines.json --out-dir DIR]

Engines: qwen, supertonic, pocket, kokoro. The models are read from $HALYARD_TTS_MODELS
(see docs/VIDEO.md for where they come from and under which licence).
With --lines (a JSON list of {"id", "text"}) one wav per line is written to --out-dir.
"""

import argparse
import json
import os
import pathlib

import numpy as np
import soundfile as sf

SAMPLE = (
    "Halyard gives your AI agent a budget, not your keys. "
    "Every payment is checked on-chain, and one signature takes it all back."
)
MODELS = pathlib.Path(os.environ.get("HALYARD_TTS_MODELS", "models"))


def qwen(voice):
    import torch
    from qwen_tts import Qwen3TTSModel

    torch.manual_seed(7)
    model = Qwen3TTSModel.from_pretrained(str(MODELS / "qwen"), device_map="cpu", dtype=torch.float32)

    def say(text):
        wavs, sr = model.generate_custom_voice(text=text, language="English", speaker=voice)
        return np.asarray(wavs[0]), sr

    return say


def supertonic(voice):
    from supertonic import TTS

    tts = TTS(model="supertonic-3", model_dir=str(MODELS / "supertonic"), auto_download=False)
    style = tts.get_voice_style(voice_name=voice)

    def say(text):
        wav, _ = tts.synthesize(text, voice_style=style, lang="en")
        return np.asarray(wav).squeeze(), tts.sample_rate

    return say


def pocket(voice):
    import torch
    from pocket_tts import TTSModel

    torch.manual_seed(7)
    model = TTSModel.load_model()
    state = model.get_state_for_audio_prompt(voice)

    def say(text):
        return model.generate_audio(state, text).numpy(), model.sample_rate

    return say


def kokoro(voice):
    from kokoro import KPipeline

    pipe = KPipeline(lang_code=voice[0], repo_id="hexgrad/Kokoro-82M")

    def say(text):
        return np.concatenate([np.asarray(r.audio) for r in pipe(text, voice=voice)]), 24000

    return say


def main():
    p = argparse.ArgumentParser()
    p.add_argument("engine", choices=["qwen", "supertonic", "pocket", "kokoro"])
    p.add_argument("voice")
    p.add_argument("out", nargs="?")
    p.add_argument("--text", default=SAMPLE)
    p.add_argument("--lines")
    p.add_argument("--out-dir")
    a = p.parse_args()
    say = globals()[a.engine](a.voice)
    jobs = (
        [(pathlib.Path(a.out_dir) / f"{l['id']}.wav", l["text"]) for l in json.load(open(a.lines, encoding="utf-8"))]
        if a.lines
        else [(pathlib.Path(a.out), a.text)]
    )
    for path, text in jobs:
        audio, sr = say(text)
        path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(path, audio, sr)
        print(f"{path.name}: {len(audio) / sr:.2f} s, {sr} Hz")


if __name__ == "__main__":
    main()
