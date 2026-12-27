/**
 * My crates: bookmarked records and saved cuts. The list lives in localStorage; the audio of each
 * cut lives in IndexedDB (Core's sample store), so a cut survives even if the archive loses it.
 */
import { IndexedDbSampleStore, sampleFromBytes, type SampleStore } from '@slopfactory/core/storage';
import type { CutSettings } from '../audio/fragment.ts';
import type { DigRecord } from '../model/types.ts';
import { localId } from '../sources/local.ts';

export interface Cut {
  id: string;
  /** file name it exports as */
  name: string;
  settings: CutSettings;
  /** where the needle was: seconds into the recording at which settings.start is measured from */
  offset: number;
  /** seconds */
  length: number;
  /** key of the WAV in the sample store */
  sample: string;
}

export interface Item {
  record: DigRecord;
  added: number;
  cuts: Cut[];
}

export interface Collection {
  id: string;
  name: string;
  items: Item[];
}

const KEY = 'crate-digger.library';
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };

const uid = (): string => crypto.randomUUID();

export class Library {
  collections: Collection[] = [];
  /** the crate that KEEP puts things in */
  current = '';
  onchange: () => void = () => {};

  constructor(
    private storage: Store,
    readonly samples: SampleStore = new IndexedDbSampleStore('crate-digger'),
  ) {
    try {
      const d = JSON.parse(storage.getItem(KEY) ?? 'null') as { collections?: Collection[]; current?: string } | null;
      if (d && Array.isArray(d.collections)) {
        this.collections = d.collections.filter((c) => c && typeof c.name === 'string' && Array.isArray(c.items));
        this.current = d.current ?? '';
      }
    } catch {
      /* unreadable: start with an empty crate */
    }
    if (!this.collections.length) this.collections = [{ id: uid(), name: 'Keepers', items: [] }];
    if (!this.collections.some((c) => c.id === this.current)) this.current = this.collections[0]!.id;
  }

  private save(): void {
    this.storage.setItem(KEY, JSON.stringify({ version: 1, collections: this.collections, current: this.current }));
    this.onchange();
  }

  get crate(): Collection {
    return this.collections.find((c) => c.id === this.current)!;
  }

  select(id: string): void {
    if (this.collections.some((c) => c.id === id)) this.current = id;
    this.save();
  }

  create(name: string): Collection {
    const c = { id: uid(), name: name.trim().slice(0, 60) || 'Untitled crate', items: [] };
    this.collections.push(c);
    this.current = c.id;
    this.save();
    return c;
  }

  rename(id: string, name: string): void {
    const c = this.collections.find((x) => x.id === id);
    if (c && name.trim()) c.name = name.trim().slice(0, 60);
    this.save();
  }

  async remove(id: string): Promise<void> {
    const c = this.collections.find((x) => x.id === id);
    if (!c) return;
    this.collections = this.collections.filter((x) => x.id !== id);
    if (!this.collections.length) this.collections = [{ id: uid(), name: 'Keepers', items: [] }];
    if (this.current === id) this.current = this.collections[0]!.id;
    this.save();
    await this.sweep(c.items.flatMap((i) => i.cuts), c.items.map((i) => i.record));
  }

  holds(recordUid: string): boolean {
    return this.collections.some((c) => c.items.some((i) => i.record.uid === recordUid));
  }

  keep(record: DigRecord): Item {
    let item = this.crate.items.find((i) => i.record.uid === record.uid);
    if (item) item.record = record;
    else {
      item = { record, added: Date.now(), cuts: [] };
      this.crate.items.unshift(item);
    }
    this.save();
    return item;
  }

  async keepCut(record: DigRecord, cut: Omit<Cut, 'id' | 'sample'>, wav: Uint8Array<ArrayBuffer>): Promise<Cut> {
    // audio first: a list entry without its audio would be a broken promise
    const s = await sampleFromBytes(wav.buffer, cut.name, 'audio/wav');
    await this.samples.put(s);
    const full: Cut = { ...cut, id: uid(), sample: s.id };
    this.keep(record).cuts.push(full);
    this.save();
    return full;
  }

  async drop(collectionId: string, recordUid: string): Promise<void> {
    const c = this.collections.find((x) => x.id === collectionId);
    const item = c?.items.find((i) => i.record.uid === recordUid);
    if (!c || !item) return;
    c.items = c.items.filter((i) => i !== item);
    this.save();
    await this.sweep(item.cuts, [item.record]);
  }

  async dropCut(collectionId: string, recordUid: string, cutId: string): Promise<void> {
    const item = this.collections.find((x) => x.id === collectionId)?.items.find((i) => i.record.uid === recordUid);
    const cut = item?.cuts.find((c) => c.id === cutId);
    if (!item || !cut) return;
    item.cuts = item.cuts.filter((c) => c !== cut);
    this.save();
    await this.sweep([cut]);
  }

  /** Move a record, with its cuts, to another crate. */
  move(from: string, recordUid: string, to: string): void {
    const a = this.collections.find((c) => c.id === from);
    const b = this.collections.find((c) => c.id === to);
    const item = a?.items.find((i) => i.record.uid === recordUid);
    if (!a || !b || !item || a === b) return;
    a.items = a.items.filter((i) => i !== item);
    const there = b.items.find((i) => i.record.uid === recordUid);
    if (there) there.cuts.push(...item.cuts);
    else b.items.unshift(item);
    this.save();
  }

  /** Delete the audio of dropped cuts, and of dropped records that were your own files, unless something still uses the same bytes. */
  private async sweep(cuts: Cut[], records: DigRecord[] = []): Promise<void> {
    const ids = (cs: Cut[], rs: DigRecord[]): string[] => [...cs.map((x) => x.sample), ...rs.flatMap((r) => localId(r.tracks?.[0]?.url) ?? [])];
    const items = this.collections.flatMap((c) => c.items);
    const used = new Set(ids(items.flatMap((i) => i.cuts), items.map((i) => i.record)));
    for (const id of ids(cuts, records)) if (!used.has(id)) await this.samples.delete(id).catch(() => {});
  }
}
