"""Voice-over takes with the chosen voice (Qwen3-TTS, Aiden).

  python narrate.py script.json out_dir takes [ids...]

`text` is the fixed script and what the captions show; `say` only spells out abbreviations and numbers for the voice.
"""
import json, os, pathlib, sys
import numpy as np, soundfile as sf, torch
from qwen_tts import Qwen3TTSModel

script, out, takes, only = sys.argv[1], pathlib.Path(sys.argv[2]), int(sys.argv[3]), set(sys.argv[4:])
out.mkdir(parents=True, exist_ok=True)
model = Qwen3TTSModel.from_pretrained(os.path.join(os.environ["HALYARD_TTS_MODELS"], "qwen"), device_map="cpu", dtype=torch.float32)
torch.manual_seed(int(os.environ.get("SEED", "11")))
for take in range(takes):
    for line in json.load(open(script, encoding="utf-8")):
        if only and line["id"] not in only:
            continue
        n = 1
        while (path := out / f"{line['id']}-t{n}.wav").exists():
            n += 1
        wavs, sr = model.generate_custom_voice(text=line.get("say", line["text"]), language="English", speaker="Aiden")
        sf.write(path, np.asarray(wavs[0]), sr)
        print(path.name, f"{len(wavs[0]) / sr:.2f}s", flush=True)
