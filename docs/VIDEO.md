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

In version 2 the opening line is one take, except "Go ahead, rob it.": Whisper heard "Robert" there, so that sentence comes
from a second reading by the same voice, set into the pause between the sentences.

## Versions

- **v1** (2026-12-21, 2:10): the first video, on the site until 2026-12-23.
- **v2** (2026-12-23, 2:25, [on YouTube](https://youtu.be/Pty7i3OD2rg)), on the site now: opens with the robbery of a vault on the live site; the landing page in scene 3 is the new one.
  The other scenes, their text and their voice are those of v1. On 2026-12-23 the panel's first screen and `/proof` were compared
  with the live site by image, the rest of the panel by its code changes: what the video shows is still true. Newer additions to the site (an optional "max per
  payment" field in the rule form, more tabs on `/proof`) are not in the video.
  The vault of the opening scene: `CA3G5SXI5Z64Q5IIMFSXQJ5NJODFT4XDQT37HNRFPBHRHV53NCX7V32M`; the refused transaction:
  [`4884f6cb…028c20`](https://stellar.expert/explorer/testnet/tx/4884f6cba219ebb5b1be8b147e150004780a0daf7e7755a4bb144fe0a4028c20)
  (error 15, `RecipientNotAllowed`).

## Recording

`video/capture/` records the live site as 3840 × 2160 images, so a zoom up to about 2× stays sharp. No cursor is drawn;
a ring marks each press.

- `rob.mjs`: the opening scene. One real "Try to rob this vault" run on the live site, with a **new vault** made in the
  browser: main button, setup, random address, 1,000 XLM, "Rob the vault", the refusal. The two waits are time-lapses
  (28 s and 9 s of testnet; the video says "waits shortened"); the turn of the vault door and the moment of the refusal are
  stepped by hand, 60 images a second. Hashes, texts and element positions go to `src/rob-run.json`.
- `hero.mjs`: 60 fps, frame by frame. The page's clock and CSS animations are stepped by hand, so no frame is dropped.
- `panel.mjs`: one real run on testnet with a **new vault** made in the browser: create, migrate 1,000 XLM, agent rule,
  one payment, three attacks, revoke, one more payment. The waits are time-lapsed; the video says "waits shortened".
  Hashes, results and element positions go to `src/panel-run.json`.
- `proof.mjs`: `/proof` and the stellar.expert page of step 19 of the reference run, as tall stills.

## Editing

`src/timeline.ts` derives everything from the voice: scene lengths, captions and the moment a result appears. The words
are timed with Whisper (`tts/align.py`). In the opening scene the picture changes to the refusal with
the first sound of "Refused.". Three silent chapter titles sit between the scenes: "Protect ownership", "Constrain
autonomy", "Verify everything". The voice-over text in `src/script.json` is the owner's and is not changed;
`say` only spells out abbreviations and numbers for the voice.

## Music

Our own piece, synthesised from scratch by `audio/music.py` (numpy; no samples, no third-party material), MIT like the
rest of the repository. It is turned down while the voice speaks. The pulse enters with the logo; one low, soft
drum marks the refusal in the opening scene.

## Rebuild the video

```sh
npm run showcase:pay                                   # in the repository root: refreshes the live budget
cd video && npm install --ignore-scripts
node capture/rob.mjs && node capture/hero.mjs 7 && node capture/panel.mjs && node capture/proof.mjs    # Playwright's Chromium, or CHROME=...
# voice (see "Rebuild the voice tools"): takes, then choose and time them; s9=6 forces take 6 of the last line;
# lines without a take in the folder keep the voice they have
$T/venv-qwen/bin/python tts/narrate.py src/script.json $T/vo 1
python tts/align.py src/script.json $T/vo              # environment with faster-whisper
node scripts/timeline-json.ts                          # prints the length
python audio/music.py public/audio/music.wav <length> <start of s3> <time of "Refused.">   # seconds, from timeline-json.ts
scripts/remotion.sh render Demo out/halyard-demo-v2-raw.mp4 --concurrency=7
scripts/finish.sh halyard-demo-v2                      # loudness, out/halyard-demo-v2.mp4 and its contact sheet
node scripts/check-numbers.mjs                         # every figure against docs/proof/, Horizon and the RPC
```

A new panel run or new takes change the hashes and timings. Always start Remotion through `scripts/remotion.sh`: it keeps
every server on 127.0.0.1 (Remotion alone also probes 0.0.0.0, which `CLAUDE.md` forbids, and fails on this WSL).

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
  these payments today (docs/X402.md).
- Opening scene and panel scenes: "Live testnet run · waits shortened". The balance counter in scene 2: "Illustration".
- The last scene says "Testnet only. Not audited."
