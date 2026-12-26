# CRATE DIGGER

**Dig through real archives for sounds you would never have searched for.** From the Slop Factory.

Press **Dig**. A recording comes up from somewhere in the Internet Archive, Wikimedia Commons,
Freesound or NASA: a 1904 wax cylinder, a shortwave log, a hydro plant shutting down. The needle
drops on the part that sounds most interesting. Keep it, cut a piece out of it, or dig again.

![An Edison cylinder on the deck, over the archive's spectrogram of it](docs/screenshot.png)

The left half is the record's own picture with the recording wound round it, and your cut pulled out
as a slice. The right half is the back of the sleeve, printed in a colour taken from that picture.

## The workflow

| | |
|---|---|
| **Dig** | Something at random from one of 33 crates. It never repeats a record, avoids two in a row from one crate, and reaches for the seldom heard. Press again to skip one that is slow to load. |
| **Dig in** | Eight kinds, from Wax & shellac to Space & science, if you want to steer. |
| **Search** | Every archive at once, each reporting for itself. *Throw a dart* picks a word for you. |
| **The record** | Click the grooves to drop the needle, drag along them to cut, click the slice to hear it, click the label to see the whole picture. The slice is always wide enough to read, so time inside it is stretched. |
| **The good bits** | Up to a dozen passages found for you: rhythms (with a BPM), isolated hits, held textures, changes of character. |
| **Cut** | Drag on the record or the straight waveform, then trim, fade, normalise, reverse, and pitch by tape speed or with the length kept. Playback is what the export will be. |
| **Split stems** | Takes the recording apart into drums, bass, vocals and the rest: four waveforms, one cut across them. Switch lanes off, solo one, or save any of them alone. Passages are found again in whatever is left on. |
| **Download WAV** | 16-bit, named with BPM and source, with the credit, licence and origin written into the file's own tags. |
| **My crates** | Keep records and cuts in named crates. Export one as a ZIP of WAVs with `CREDITS.txt` and `crate.json`. |

Keys: `D` dig, `←` `→` flip, `Space` play or stop, `C` cut, `L` loop, `X` split or join stems, `1`-`9` passages, `K` keep
record, `S` keep cut, `W` download.

Crates live in your browser and nowhere else. Clearing site data deletes them; export what matters.

## Can I use it?

Every record carries a stamp. It is a reading of the licence the archive publishes, not legal advice.

| Stamp | Meaning |
|---|---|
| **Reuse OK** | CC0, sound public-domain claims, CC BY, CC BY-SA. The conditions are listed; credit is written for you. |
| **Non-commercial** | CC BY-NC and relatives. |
| **Check first** | The claim is doubtful. You are asked once before saving. |
| **Audition only** | No licence, or NoDerivatives (a sample is a derivative). It plays, but export is locked. |

Only *Reuse OK* is dug unless you loosen the filter. "Public domain" on the
Internet Archive or Commons is often one uploader's opinion, or true in one country only, so it is
weighed against the recording's date (US rules for sound recordings) and marked *Check first* when the date does not bear them out. A recording being free
does not make the composition free, and other countries differ.

## Stems

![A recording split into four rings, with the vocals off](docs/stems.png)

*Pictured: “We Break In” by Kickwar, CC BY 4.0, via the Internet Archive.*

The splitting is done in your browser by [Spleeter](https://github.com/deezer/spleeter), Deezer's
4-stem model. The first split downloads about 100 MB (79 MB of model from
[Hugging Face](https://huggingface.co/Best-Practice/spleeter-4stems-onnx), the rest is the runtime)
and the model is kept in the browser. Audio is never uploaded. It uses the graphics card where the
browser allows, and the processor otherwise.

- The four stems add back up to the recording, so with every lane on you hear the original.
- It was trained on modern, produced music. On a wax cylinder or a field recording the lanes are
  more of a guess, which can be interesting in its own right.
- It works on frequencies up to 11 kHz and estimates the rest, so cymbals bleed a little.
- Files cut from stems say so in their name and credit. A stem has the licence of its recording.
- A kept cut remembers its lanes, not their audio. Opening it splits the recording again.

**The model's licence:** Deezer's [paper](https://doi.org/10.21105/joss.02154) says the code and
the pre-trained models are both MIT. The repository's README only says so of the code, and questions
about that are unanswered there. The ONNX conversion is labelled Apache-2.0. Check again before
charging for anything built on this. Demucs, which sounds better, was left out because its author
says its weights are for research only.

## The archives

Your browser talks to each directly. There is no server, account or key in this project.

| | Access | Worth knowing |
|---|---|---|
| **Internet Archive** | Open search, metadata and download APIs | Its random sort is cached, so digging picks random pages of varied sort orders, including least downloaded first. |
| **Wikimedia Commons** | Open MediaWiki API | Search is sometimes too busy; digging then falls back to category listings. |
| **Freesound** | Through [Openverse](https://openverse.org/), without an account | About **ten searches a day**. Paste your own free [Freesound API key](https://freesound.org/apiv2/apply) under *Sources* for proper access; it stays in this browser. Audio is the high-quality preview: originals need a login. |
| **NASA** | Open Images API | Mostly podcasts, which are filtered out. Its CDN holds some files in a form browsers may not read; those are passed over, and show up as CORS errors in the console. |

Of a recording longer than six minutes, only about three are fetched, from wherever the needle
drops (less from a slow server). *Drop the needle* goes somewhere else. This needs MP3.

Looked at and left out: **Library of Congress** (its API sits behind a bot check), **iNaturalist**
and **Jamendo** (audio not readable from other sites), **xeno-canto** and **Europeana** (every user
would need a key).

### The pictures

| | What the record shows |
|---|---|
| **Internet Archive** | The cover, label or photograph kept with the item. Failing that, for the Radio Aporee sound map, the nearest photograph on Commons to where it was recorded; otherwise the archive's spectrogram. |
| **Wikimedia Commons** | The picture from the Wikipedia article that uses the sound, or one from its Commons category. |
| **NASA** | A photograph from the same library, found by the recording's title. It can be a loose match. |
| **Freesound** | Its spectrogram of the sound. |

If there is none, a sleeve is drawn from the recording's id. The corner of the picture says which of
these it is and links to its page. **Pictures have their own licences**: the stamp is about the
recording only, and pictures are never put into exports. Small ones are printed in dots.

### Adding an archive

Write a file in `src/sources/` that implements `Source` (`src/model/types.ts`): `search`, `dig`,
`resolve` and a list of crates, and optionally `art` and `thumb` for pictures. Add it to `registry.ts`. Nothing else changes.

## Run it

Node 20.19 or newer.

```bash
npm install
```

```bash
npm run dev
```

Open <http://localhost:5216>.

```bash
npm test
```

```bash
npm run test:e2e
```

The browser tests use mocked archives. They need Playwright's Chromium
(`npx playwright install chromium`), or set `CHROMIUM` to the path of one you have.
`npm run test:live` asks the real archives. To test splitting with the real model, set `SPLEETER`
to a folder holding its four `.fp16.onnx` files.

## How it is made

TypeScript and Vite, no framework, a static site. Decoding, WAV and ZIP writing, storage and pitch
come from [slopfactory-core](https://github.com/clickysteve/slopfactory-core). Onset detection and
noise-floor analysis are [The Good Bits](https://github.com/clickysteve/the-good-bits)' own files,
copied unchanged into `src/vendor/goodbits` with their hashes, which a test checks.

Type is Avenir Next Condensed where the system has it (Macs do), and otherwise
[Jost](https://indestructibletype.com/Jost.html) (SIL Open Font Licence), which is included.

The stem model runs on [ONNX Runtime Web](https://onnxruntime.ai) (MIT).

MIT. The recordings belong to whoever made them.
