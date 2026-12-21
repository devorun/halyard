# Demo video

How the demo video (`video/`) is made, with which tools and under which licences. Everything is free and runs
locally: no paid plan, no card, no API key, no cloud text to speech. The video shows the product only (no face, no
personal names), on Stellar testnet.

`video/` is a separate npm project on purpose. It is not a workspace of the root `package.json`, so the site build,
the root lockfile and its `overrides` do not change.

## Tools

| Tool | Version | Licence (read at the source on 2026-12-21) | Use |
|---|---|---|---|
| [Remotion](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md) | 4.0.550 | Remotion License: the Free License covers individuals, companies of up to 3 people and non-profits, commercial use included | editing and rendering |
| [Playwright](https://github.com/microsoft/playwright) (`playwright-core`) | 1.66.1 | Apache-2.0 | drives Chromium for the recordings |
| ffmpeg / ffprobe | system package | LGPL / GPL, used as a program | encoding, loudness, measurements |
| [faster-whisper](https://github.com/SYSTRAN/faster-whisper) + `faster-whisper-small.en` | 1.2.1 | MIT | word timings for the captions |
| Inter Variable, JetBrains Mono | Fontsource | SIL OFL 1.1 | the site's fonts |

## Voice candidates

All five read the same sentence: "Halyard gives your AI agent a budget, not your keys. Every payment is checked
on-chain, and one signature takes it all back." Script: `video/tts/tts.py`. The wav files are not committed.

| File | Engine and voice | Licence of the model | What the licence asks for |
|---|---|---|---|
| `01-qwen-aiden.wav` | [Qwen3-TTS 0.6B CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice), Aiden (American) | Apache-2.0 | nothing for generated audio |
| `02-qwen-ryan.wav` | the same model, Ryan | Apache-2.0 | nothing for generated audio |
| `03-supertonic-M1.wav` | [Supertonic 3](https://huggingface.co/Supertone/supertonic-3), preset M1 (American) | OpenRAIL-M (code MIT) | say clearly that the audio is machine generated (Attachment A, point e) |
| `04-pocket-paul.wav` | [Pocket TTS](https://huggingface.co/kyutai/pocket-tts-without-voice-cloning) by Kyutai, paul (British) | CC BY 4.0 (code MIT); the voice is speaker p259 of the [VCTK corpus](https://datashare.ed.ac.uk/handle/10283/3443), CC BY 4.0 | credit Kyutai and the VCTK corpus, and name the licence |
| `05-kokoro-bm_fable.wav` | [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), bm_fable (British) | Apache-2.0 | nothing for generated audio |

Only preset voices that ship with the models are used; we clone no voice. Selection: `video/tts/check_voice.py` checks
with Whisper that every word is read correctly, and measures the pitch, so that deep, heavy voices are left out
(Supertonic M2 to M5, Pocket TTS peter_yearsley and charles).

**Chosen by the owner on 2026-12-21: Aiden** (`01-qwen-aiden.wav`). Qwen reads a line a little differently each time, and one
take said "Halyard" wrong, so every line of the video is checked with Whisper before it is used.

## Recording

`video/capture/` records the live site at 1920 × 1080 CSS pixels, as 3840 × 2160 images at 60 fps, so a zoom up to 2× stays
sharp. The page's clock and CSS animations are stepped by hand, 1/60 s per image: no dropped frames, whatever the machine
does. No cursor is drawn. Network calls are real. `video/src/` is the edit (Remotion).

```sh
npm run showcase:pay                                   # in the repository root: refreshes the live budget
cd video && npm install --ignore-scripts
node capture/hero.mjs 5                                # public/rec/hero/*.jpg (needs Playwright's Chromium, or CHROME=...)
scripts/remotion.sh render RecordingTest out/recording-test.mp4
```

Always start Remotion through `scripts/remotion.sh`: it keeps every server on 127.0.0.1 (Remotion alone also probes
0.0.0.0, which `CLAUDE.md` forbids, and fails on this WSL).

## Rebuild the voice tools

Models and Python environments stay outside the repository, in `~/halyard-video-tools` (about 6 GB, safe to delete):

```sh
T=~/halyard-video-tools; mkdir -p $T && cd $T
bash ~/halyard/video/tts/fetch-models.sh $T/models      # Qwen 2.5 GB, Supertonic 0.4 GB
CPU="--extra-index-url https://download.pytorch.org/whl/cpu --index-strategy unsafe-best-match"
uv venv --python 3.12 venv-light && uv pip install --python venv-light/bin/python $CPU \
  "torch==2.15.0+cpu" pocket-tts==4.0.1 supertonic==1.3.1 "tokenizers<1" "huggingface_hub<2"
uv venv --python 3.12 venv-qwen && uv pip install --python venv-qwen/bin/python $CPU \
  "torch==2.11.0+cpu" "torchaudio==2.11.0+cpu" qwen-tts==0.1.1
export HALYARD_TTS_MODELS=$T/models HF_HOME=$T/hf
venv-qwen/bin/python  ~/halyard/video/tts/tts.py qwen Aiden out.wav
venv-light/bin/python ~/halyard/video/tts/tts.py supertonic M1 out.wav
venv-light/bin/python ~/halyard/video/tts/tts.py pocket paul out.wav    # downloads its 0.2 GB model once
```

Kokoro and faster-whisper need their own environment (`pip install kokoro==0.9.4 faster-whisper==1.2.1 soundfile`).

## Notes shown in the video

- Whatever voice is chosen, the last scene says **"AI-generated voice-over"**.
- If the chosen model asks for a credit (Pocket TTS: "Voice: Pocket TTS by Kyutai, VCTK corpus (CSTR, University of Edinburgh), CC BY 4.0"), the last scene shows
  it, and so does `THIRD_PARTY_NOTICES.md`. The same goes for the music.
- The x402 scene carries the label **"local, patched facilitator · testnet"**: official and hosted facilitators refuse
  these payments today (README, "x402 demo").
- The last scene says "Testnet only. Not audited."
