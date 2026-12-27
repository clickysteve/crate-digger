/** Plays kept cuts, many at once, through the deck's own output. */
import type { SampleStore } from '@slopfactory/core/storage';
import type { Deck } from './player.ts';

interface Voice {
  node: AudioBufferSourceNode;
  gain: GainNode;
}

export class Pads {
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  private voices = new Map<string, Voice>();
  loop = false;
  onchange: () => void = () => {};

  constructor(private deck: Deck, private samples: SampleStore) {}

  /** Decoded audio of a kept cut, or null when the browser has lost it. */
  load(sample: string): Promise<AudioBuffer | null> {
    let b = this.buffers.get(sample);
    if (!b) {
      b = (async () => {
        const s = await this.samples.get(sample);
        return s ? this.deck.out.ctx.decodeAudioData(s.bytes.slice(0)) : null;
      })().catch(() => null);
      this.buffers.set(sample, b);
    }
    return b;
  }

  /** Forget everything but these. */
  keep(samples: string[]): void {
    for (const k of this.buffers.keys()) if (!samples.includes(k)) this.buffers.delete(k);
  }

  on(id: string): boolean {
    return this.voices.has(id);
  }

  /** Hit a pad. When looping, a second hit stops it. False when its audio is gone. */
  async hit(id: string, sample: string): Promise<boolean> {
    const was = this.on(id);
    this.release(id);
    if (was && this.loop) {
      this.onchange();
      return true;
    }
    const [buffer] = await Promise.all([this.load(sample), this.deck.wake()]);
    if (!buffer) return false;
    this.release(id);
    const { ctx, gain: out } = this.deck.out;
    const gain = ctx.createGain();
    gain.connect(out);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.loop = this.loop;
    node.connect(gain);
    node.onended = () => {
      if (this.voices.get(id)?.node !== node) return;
      this.voices.delete(id);
      this.onchange();
    };
    this.voices.set(id, { node, gain });
    node.start();
    this.onchange();
    return true;
  }

  /** Off, but over a few milliseconds, so it does not click. */
  private release(id: string): void {
    const v = this.voices.get(id);
    if (!v) return;
    this.voices.delete(id);
    const t = v.gain.context.currentTime;
    v.gain.gain.setTargetAtTime(0, t, 0.004);
    v.node.stop(t + 0.03);
  }

  stop(): void {
    if (!this.voices.size) return;
    for (const id of [...this.voices.keys()]) this.release(id);
    this.onchange();
  }
}
