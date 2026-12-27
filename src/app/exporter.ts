import { createZip, encodeWav16, slug, uniqueNames, type ZipEntry } from '@slopfactory/core/export';
import type { AudioData } from '@slopfactory/core/dsp';
import { RIGHTS_LABEL } from '../model/licence.ts';
import type { CutSettings } from '../audio/fragment.ts';
import { tagWav } from '../audio/wavInfo.ts';
import type { AudioFile, DigRecord } from '../model/types.ts';
import { SourceError } from '../sources/http.ts';
import { fetchAudio } from '../sources/local.ts';
import { creditLine, wavTags } from './credits.ts';
import type { Collection, Library } from './library.ts';

export async function cutToWav(audio: AudioData, r: DigRecord, cut: CutSettings, offset: number): Promise<Uint8Array<ArrayBuffer>> {
  return tagWav(await encodeWav16(audio.channels, audio.sampleRate), wavTags(r, cut, offset));
}

/** Fetch the archive's own file, whole and untouched. */
export async function fetchRecording(file: AudioFile, progress: (fraction: number) => void): Promise<Blob> {
  const failed = (): SourceError => new SourceError('offline', 'The archive did not send the whole file. Try again, or get it from the recording’s own page.');
  const res = await fetchAudio(file.url, { credentials: 'omit' }).catch(() => Promise.reject(failed()));
  if (!res.ok || !res.body) throw new SourceError('unplayable', `The archive would not send this file (${res.status}).`);
  const total = Number(res.headers.get('content-length')) || file.bytes || 0;
  const reader = res.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read().catch(() => Promise.reject(failed()));
    if (done) return new Blob(parts, { type: res.headers.get('content-type') ?? 'application/octet-stream' });
    parts.push(value);
    got += value.length;
    if (total) progress(Math.min(1, got / total));
  }
}

export function download(name: string, bytes: Uint8Array<ArrayBuffer> | Blob, type = ''): void {
  const url = URL.createObjectURL(bytes instanceof Blob ? bytes : new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function creditsText(c: Collection, files: Map<string, string>): string {
  const lines = [`${c.name}`, `Dug with CRATE DIGGER`, ''];
  for (const { record: r, cuts } of c.items) {
    lines.push(creditLine(r), `  Rights: ${RIGHTS_LABEL[r.licence.rights]}${r.licence.conditions.length ? ` (${r.licence.conditions.join('; ')})` : ''}`);
    if (r.licence.note) lines.push(`  Note: ${r.licence.note}`);
    for (const cut of cuts) lines.push(`  File: ${files.get(cut.id) ?? `${cut.name} (audio missing)`}`);
    lines.push('');
  }
  return lines.join('\n');
}

/** A crate as a ZIP: every cut, CREDITS.txt for people and crate.json for programs. */
export async function crateZip(library: Library, c: Collection): Promise<{ name: string; bytes: Uint8Array<ArrayBuffer>; cuts: number; missing: number }> {
  const cuts = c.items.flatMap((i) => i.cuts);
  const names = uniqueNames(cuts.map((x) => x.name));
  const files = new Map<string, string>();
  const entries: ZipEntry[] = [];
  for (const [i, cut] of cuts.entries()) {
    const s = await library.samples.get(cut.sample);
    if (!s) continue;
    files.set(cut.id, names[i]!);
    entries.push({ name: names[i]!, data: new Uint8Array(s.bytes) });
  }
  const text = new TextEncoder();
  entries.push({ name: 'CREDITS.txt', data: text.encode(creditsText(c, files)) });
  const json = { format: 'crate-digger-crate', version: 1, name: c.name, items: c.items.map((i) => ({ ...i, cuts: i.cuts.map((x) => ({ ...x, file: files.get(x.id) ?? null })) })) };
  entries.push({ name: 'crate.json', data: text.encode(JSON.stringify(json, null, 2)) });
  return { name: `${slug(c.name, 40) || 'crate'}.zip`, bytes: new Uint8Array(createZip(entries)), cuts: files.size, missing: cuts.length - files.size };
}
