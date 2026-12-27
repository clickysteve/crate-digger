# CRATE DIGGER

**Dig through real archives for sounds you would never have searched for.** From the Slop Factory.

Press **Dig**. A recording comes up from somewhere in the Internet Archive, Wikimedia Commons,
Freesound, Zenodo, NASA or the BBC: a 1904 wax cylinder, a shortwave log, a hydro plant shutting down. The
needle drops on the part that sounds most interesting, and loops it. Keep it, cut a piece out of it, or dig again.

![An Edison cylinder on the deck, over the archive's spectrogram of it](docs/screenshot.png)

The left half is the record's own picture with the recording wound round it, and your cut marked
where it lies. The right half is the back of the sleeve, printed in a colour taken from that picture.

## The workflow

| | |
|---|---|
| **Dig** | Something at random from one of 53 crates. It never repeats a record, avoids two in a row from one crate, and reaches for the seldom heard. Press again to skip one that is slow to load. |
| **Dig in** | Nine kinds, from Wax & shellac to Old films, if you want to steer. |
| **Filters** | Source, length, year, rights, and *Heard 50 times or fewer*. *Listen for* a beat (in a range of tempos), single hits or held textures: records are fetched and listened to until one has it, so this kind of dig takes longer. |
| **More like this** | Listens to your selection, says what it hears, then listens to up to 32 other recordings and lists the ones that sound nearest, each opened at the part that matched. Under those are threads by tag instead: recorded nearby, by the same hand, on the same subject. Pick one and the next dozen digs follow it. |
| **Search** | Every archive at once, each reporting for itself. *Throw a dart* picks a word for you. |
| **Open** | Paste the link of a recording at any of the archives (here, or in Search), or open a sound file of your own, from the button or by dropping it on the page. Your files are never uploaded. *Keep record* stores a copy in this browser. Freesound links need your own API token. |
| **Save** | The whole recording, as the archive has it: the MP3, and the lossless copy when there is one. |
| **The record** | Click the grooves to drop the needle, drag along them to cut, click inside the cut to hear it from there, click the label to see the whole picture. |
| **The good bits** | Up to a dozen passages found for you: rhythms (with a BPM), isolated hits, held textures, changes of character. |
| **Cut** | Drag on the record or the straight waveform, then trim, fade, normalise, reverse, and pitch by tape speed or with the length kept. Click inside the cut to hear it from there, or outside it to run the recording on, at the same level. Playback of the cut is what the export will be. |
| **Tempo** | Any selection with a steady beat shows its BPM, found from the stems that are on, and it goes at the front of the file name. Single bars of a busy break can fool it, so check the number shown. |
| **Split stems** | Takes the recording apart into drums, bass, vocals and the rest: four waveforms, one cut across them. Switch lanes off, solo one, or save any of them alone. Passages are found again in whatever is left on. |
| **Download WAV** | 16-bit, named with its tempo and source, with the credit, licence and origin written into the file's own tags. *Copy attribution* puts the same line on the clipboard. |
| **Pads** | The cuts in the open crate on a sampler's grid, sixteen to a bank, one-shot or looped. Play them from the keyboard, or by touch. |
| **My crates** | Keep records and cuts in named crates. Export one as a ZIP of WAVs with `CREDITS.txt` and `crate.json`. |

Keys: `D` dig, `M` more like this, `←` `→` flip, `Space` play or stop, `C` cut, `L` loop, `X` split or join stems, `O` open a link, `1`-`9` passages, `K` keep
record, `S` keep cut, `W` download. On the Pads page, `1`-`4`, `Q`-`R`, `A`-`F` and `Z`-`V` are pads.

Crates live in your browser and nowhere else. Clearing site data deletes them; export what matters.

## Can I use it?

Every record carries a stamp. It is a reading of the licence the archive publishes, not legal advice.

| Stamp | Meaning |
|---|---|
| **Reuse OK** | CC0, sound public-domain claims, CC BY, CC BY-SA. The conditions are listed; credit is written for you. |
| **Non-commercial** | CC BY-NC and relatives, and everything from the BBC. |
| **Check first** | The claim is doubtful. You are asked once before saving. |
| **Audition only** | No licence, or NoDerivatives (a sample is a derivative). It plays, but export is locked. |

Two crates of films come from the Prelinger Archives, a collection that marks what it holds, so its
public-domain mark is taken as given. Music and people in a film can still have rights of their own.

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

## More like this

The listening is done in your browser by [YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet),
Google's model of 521 everyday kinds of sound. The first use fetches about 8 MB from this site.
Nothing you play is sent anywhere.

- The names it gives choose what to search the archives for. The order comes from comparing the sounds.
- "Very close" means close to its ear, which knows a frog from a train but not one key from another.
- Very short or unusual sounds are often misnamed. A selection of a second or more works best.
- The BBC does not allow computer analysis, so its sounds are neither matched nor suggested.

`public/models/yamnet.onnx` is Google's published model (Apache-2.0) converted by
`scripts/yamnet-to-onnx.mjs`, with its weights unchanged. Google's own web package was not used
because it reports usage to Google.

## The archives

Your browser talks to each directly. There is no server, account or key in this project.

| | Access | Worth knowing |
|---|---|---|
| **Internet Archive** | Open search, metadata and download APIs | Its random sort is cached, so digging picks random pages of varied sort orders, including least downloaded first. Films are listed as sound because their soundtracks are kept as MP3s; silent ones are skipped. |
| **Wikimedia Commons** | Open MediaWiki API | Search is sometimes too busy; digging then falls back to category listings. With a year chosen it digs in the categories that file audio by year. |
| **Freesound** | Through [Openverse](https://openverse.org/), without an account | About **ten searches a day**. Paste your own free [Freesound API key](https://freesound.org/apiv2/apply) under *Sources* for proper access; it stays in this browser. Audio is the high-quality preview: originals need a login. |
| **Zenodo** | Open API | Recordings published with research, under whatever licence the author chose, mostly CC BY. Many are very long WAVs, which are read in part. |
| **CC0 sample libraries** | Files on GitHub | Single notes from the [Versilian Community Sample Library](https://github.com/sgossner/VCSL) and [VSCO 2 CE](https://github.com/sgossner/VSCO-2-CE), one instrument to a record. The list is made by `scripts/index-samples.mjs`, at one fixed commit of each. |
| **NASA** | Open Images API | Mostly podcasts, which are filtered out. Its CDN holds some files in a form browsers may not read; those are passed over, and show up as CORS errors in the console. |
| **BBC Sound Effects** | The open search behind [its website](https://sound-effects.bbcrewind.co.uk/) | [Its licence](https://sound-effects.bbcrewind.co.uk/licensing) covers personal, education and research use, with credit, and nothing commercial. It is only dug when the rights filter lets non-commercial through. Computer analysis needs the BBC's permission, so its sounds are never searched for good bits or split into stems. The search is not a documented API and could change. |

Of a recording longer than six minutes, only about three are fetched, from wherever the needle
drops (less from a slow server). *Drop the needle* goes somewhere else. This needs MP3, or WAV.

Looked at and left out: **Library of Congress** (its API sits behind a bot check), **iNaturalist**,
**Observation.org**, **xeno-canto** and **Jamendo** (audio not readable from other sites), **ccMixter**
(nor its search), **DigitalNZ** and **OSF** (nor theirs), and **Europeana** and the
**Smithsonian** (every user would need a key). **Radio Aporee** is here already, through the Internet Archive.

### The pictures

| | What the record shows |
|---|---|
| **Internet Archive** | The cover, label or photograph kept with the item. Failing that, for the Radio Aporee sound map, the nearest photograph on Commons to where it was recorded; otherwise the archive's spectrogram. |
| **Wikimedia Commons** | The picture from the Wikipedia article that uses the sound, or one from its Commons category. |
| **BBC Sound Effects** | The picture from the Wikipedia article on the animal, or on the nearest subject to the title. It can be a loose match. |
| **NASA** | A photograph from the same library, found by the recording's title. It can be a loose match. |
| **Freesound** | Its spectrogram of the sound. |

If there is none, a sleeve is drawn from the recording's id. The corner of the picture says which of
these it is and links to its page. **Pictures have their own licences**: the stamp is about the
recording only, and pictures are never put into exports. Small ones are printed in dots.

### Adding an archive

Write a file in `src/sources/` that implements `Source` (`src/model/types.ts`): `search`, `dig`,
`resolve` and a list of crates, and optionally `art` and `thumb` for pictures,
`leads` and `follow` for *More like this*. Add it to `registry.ts`. Nothing else changes.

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

The stem and listening models run on [ONNX Runtime Web](https://onnxruntime.ai) (MIT).

MIT. The recordings belong to whoever made them.
